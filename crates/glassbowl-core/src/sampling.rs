//! Turning a seed into an ordering of the pool, without bias. Port of `sampling.py`.
//!
//! 1. Stream: block `i` is `HMAC-SHA256(key=seed, msg=u64be(i))` for i = 0, 1, 2…; each block is
//!    read as four big-endian u64 values.
//! 2. `uniform(n)`: take the next u64 `x`; reject it and take another while
//!    `x >= 2^64 - (2^64 mod n)`; return `x mod n`. Rejection removes modulo bias.
//! 3. Order: a partial Fisher-Yates shuffle over the pool in leaf order. For position p = 0, 1, …:
//!    `j = p + uniform(len - p)`, swap p and j, emit the entry at p. Only the positions asked for
//!    are drawn, so drawing k winners consumes only what k positions need.

use std::num::NonZeroU64;

use hmac::{Hmac, Mac};
use sha2::Sha256;

const U64S_PER_BLOCK: usize = 4;

/// Anything that yields unsigned 64-bit integers on demand.
pub trait U64Source {
    fn next_u64(&mut self) -> u64;
}

/// The HMAC-SHA256 counter stream for one seed.
#[derive(Clone)]
pub struct RandomStream {
    mac: Hmac<Sha256>,
    block_index: u64,
    buffer: [u64; U64S_PER_BLOCK],
    buffered: usize,
}

impl RandomStream {
    pub fn new(seed: &[u8]) -> Self {
        Self {
            mac: Hmac::<Sha256>::new_from_slice(seed).expect("HMAC takes a key of any length"),
            block_index: 0,
            buffer: [0; U64S_PER_BLOCK],
            buffered: 0,
        }
    }

    /// The next 32-byte block. Consumes the block whole, without touching buffered u64s.
    pub fn next_block(&mut self) -> [u8; 32] {
        let mut mac = self.mac.clone();
        mac.update(&self.block_index.to_be_bytes());
        self.block_index += 1;
        mac.finalize().into_bytes().into()
    }
}

impl U64Source for RandomStream {
    fn next_u64(&mut self) -> u64 {
        if self.buffered == 0 {
            let block = self.next_block();
            for (slot, bytes) in self.buffer.iter_mut().zip(block.as_chunks::<8>().0) {
                *slot = u64::from_be_bytes(*bytes);
            }
            self.buffered = U64S_PER_BLOCK;
        }
        let value = self.buffer[U64S_PER_BLOCK - self.buffered];
        self.buffered -= 1;
        value
    }
}

/// A uniformly distributed integer in `[0, n)`, by rejection sampling.
pub fn uniform(source: &mut impl U64Source, n: NonZeroU64) -> u64 {
    let n = n.get();
    let range = 1u128 << 64;
    let limit = range - range % u128::from(n);
    loop {
        let x = source.next_u64();
        if u128::from(x) < limit {
            return x % n;
        }
    }
}

/// `count` was larger than the pool.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CountTooLargeError {
    pub count: usize,
    pub pool_size: usize,
}

impl std::fmt::Display for CountTooLargeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "count must be between 0 and {}, got {}",
            self.pool_size, self.count
        )
    }
}

impl std::error::Error for CountTooLargeError {}

/// Leaf indices of the first `count` drawn positions of a pool of `pool_size` entries.
pub fn first_positions(
    seed: &[u8],
    pool_size: usize,
    count: usize,
) -> Result<Vec<usize>, CountTooLargeError> {
    if count > pool_size {
        return Err(CountTooLargeError { count, pool_size });
    }
    let mut source = RandomStream::new(seed);
    let mut order: Vec<usize> = (0..pool_size).collect();
    let mut drawn = Vec::with_capacity(count);
    for position in 0..count {
        let remaining =
            NonZeroU64::new((pool_size - position) as u64).expect("position < pool_size");
        let chosen = position + uniform(&mut source, remaining) as usize;
        order.swap(position, chosen);
        drawn.push(order[position]);
    }
    Ok(drawn)
}
