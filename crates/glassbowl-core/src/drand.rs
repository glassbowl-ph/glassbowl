//! drand quicknet verification against the pinned key. Port of the verifying half of `drand.py`;
//! fetching rounds from relays stays with each host.
//!
//! quicknet uses the `bls-unchained-g1-rfc9380` scheme: signatures on G1, the public key on G2,
//! and each round signed independently (no chain to walk). A beacon is genuine when
//! `e(signature, g2) == e(H(SHA-256(u64be(round))), publicKey)` and its randomness is
//! `SHA-256(signature)`. The public key is pinned here and never taken from a relay, so a relay
//! can withhold a beacon but can't forge one.

use std::fmt;
use std::sync::OnceLock;

use ark_bls12_381::{Bls12_381, G1Affine, G1Projective, G2Affine, g1};
use ark_ec::hashing::HashToCurve;
use ark_ec::hashing::curve_maps::wb::WBMap;
use ark_ec::hashing::map_to_curve_hasher::MapToCurveBasedHasher;
use ark_ec::pairing::Pairing;
use ark_ec::{AffineRepr, CurveGroup};
use ark_ff::Zero;
use ark_ff::field_hashers::DefaultFieldHasher;
use ark_serialize::CanonicalDeserialize;
use sha2::{Digest, Sha256};

use crate::hex;
use crate::seed::HASH_SIZE;

pub const CHAIN_HASH: &str = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
pub const PUBLIC_KEY: &str = concat!(
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c",
    "8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb",
    "5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a",
);
pub const GENESIS_TIME: u64 = 1_692_803_367;
pub const PERIOD_SECONDS: u64 = 3;
pub const DST: &[u8] = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";
/// Bytes in a compressed G1 signature.
pub const SIGNATURE_LENGTH: usize = 48;

/// A genuine beacon round.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Beacon {
    pub round: u64,
    pub randomness: [u8; HASH_SIZE],
    pub signature: Vec<u8>,
}

/// Why a beacon isn't genuine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BeaconError {
    /// The randomness isn't `SHA-256(signature)`.
    RandomnessMismatch { round: u64 },
    /// The signature doesn't verify against the pinned key for this round.
    InvalidSignature { round: u64 },
}

impl fmt::Display for BeaconError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::RandomnessMismatch { round } => {
                write!(f, "round {round}: randomness is not SHA-256(signature)")
            }
            Self::InvalidSignature { round } => {
                write!(f, "round {round}: signature does not verify")
            }
        }
    }
}

impl std::error::Error for BeaconError {}

/// Why a relay's answer was passed over: the next relay may serve the round.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RelayAnswerError {
    /// Not JSON, or without a round, signature and randomness the reference can read.
    Malformed,
    /// A well-formed beacon, for another round than the one asked for.
    WrongRound { asked: u64, got: u64 },
    /// Well formed, but not drand's.
    NotGenuine(BeaconError),
}

impl fmt::Display for RelayAnswerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed => f.write_str("malformed beacon response"),
            Self::WrongRound { asked, got } => {
                write!(f, "asked for round {asked}, got round {got}")
            }
            Self::NotGenuine(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for RelayAnswerError {}

/// Unix time at which `round` is published (`round` ≥ 1).
pub fn round_time(round: u64) -> u64 {
    GENESIS_TIME.saturating_add(round.saturating_sub(1).saturating_mul(PERIOD_SECONDS))
}

/// A relay's JSON answer for `asked`, if it's drand's genuine beacon for that round. Port of
/// `parse_beacon` (`drand.py`): the round is a JSON integer that fits the u64 the signed message
/// holds (not `"1000"`, `1000.5` or `true`), and hex is read as Python's `bytes.fromhex` reads it.
pub fn parse_relay_answer(body: &[u8], asked: u64) -> Result<Beacon, RelayAnswerError> {
    use serde_json::Value;
    // Python's json.loads takes UTF-8 bytes with or without a byte-order mark.
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    let data: Value = serde_json::from_slice(body).map_err(|_| RelayAnswerError::Malformed)?;
    let field = |name| data.get(name).ok_or(RelayAnswerError::Malformed);
    let hex_field = |name| {
        field(name)?
            .as_str()
            .and_then(hex::decode_loose)
            .ok_or(RelayAnswerError::Malformed)
    };
    let round = field("round")?;
    let signature = hex_field("signature")?;
    let randomness = hex_field("randomness")?;
    let round = match round {
        Value::Number(n) => n.as_u64().filter(|r| *r >= 1),
        _ => None,
    }
    .ok_or(RelayAnswerError::Malformed)?;
    if round != asked {
        return Err(RelayAnswerError::WrongRound { asked, got: round });
    }
    // Randomness of another length can't be SHA-256 of anything: not genuine, as in Python.
    let randomness: [u8; HASH_SIZE] = randomness
        .try_into()
        .map_err(|_| RelayAnswerError::NotGenuine(BeaconError::RandomnessMismatch { round }))?;
    verify_beacon(round, &signature, &randomness).map_err(RelayAnswerError::NotGenuine)
}

fn public_key() -> &'static G2Affine {
    static KEY: OnceLock<G2Affine> = OnceLock::new();
    KEY.get_or_init(|| {
        let bytes = hex::decode(PUBLIC_KEY).expect("the pinned key is hex");
        G2Affine::deserialize_compressed(&bytes[..]).expect("the pinned key is a G2 point")
    })
}

/// Check a round's BLS signature against the pinned quicknet public key. Round 0 doesn't exist;
/// a u64 already holds every other round the signed message can name.
pub fn signature_is_valid(round: u64, signature: &[u8]) -> bool {
    // The length is checked first: the decoder reads 48 bytes and ignores the rest, and since the
    // randomness is SHA-256 of the whole signature, trailing bytes would let a relay pick it.
    if round == 0 || signature.len() != SIGNATURE_LENGTH {
        return false;
    }
    // Compressed, with the curve and subgroup checks: off-curve and off-subgroup points fail.
    let Ok(signature) = G1Affine::deserialize_compressed(signature) else {
        return false;
    };
    let hasher = MapToCurveBasedHasher::<
        G1Projective,
        DefaultFieldHasher<Sha256, 128>,
        WBMap<g1::Config>,
    >::new(DST)
    .expect("the DST is valid");
    let Ok(hashed) = hasher.hash(&Sha256::digest(round.to_be_bytes())) else {
        return false;
    };
    // e(signature, g2) == e(H(m), pk)  ⇔  e(signature, g2) · e(-H(m), pk) == 1
    let neg_hashed = (-hashed.into_group()).into_affine();
    Bls12_381::multi_pairing(
        [signature, neg_hashed],
        [G2Affine::generator(), *public_key()],
    )
    .is_zero()
}

/// The beacon if it's genuine. The randomness is checked first, as the reference does.
pub fn verify_beacon(
    round: u64,
    signature: &[u8],
    randomness: &[u8; HASH_SIZE],
) -> Result<Beacon, BeaconError> {
    if Sha256::digest(signature).as_slice() != randomness {
        return Err(BeaconError::RandomnessMismatch { round });
    }
    if !signature_is_valid(round, signature) {
        return Err(BeaconError::InvalidSignature { round });
    }
    Ok(Beacon {
        round,
        randomness: *randomness,
        signature: signature.to_vec(),
    })
}
