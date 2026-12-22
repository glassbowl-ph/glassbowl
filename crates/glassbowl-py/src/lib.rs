//! `glassbowl_draw._engine`: the glassbowl-draw/v1 Rust core for the Python package.
//!
//! One job: translate Python values to and from the core. The checks whose words callers see, and
//! the exception classes, stay in `glassbowl_draw`'s Python modules, which call these functions
//! with values they have already checked; anything that still doesn't fit is a plain `ValueError`.
//! The slow parts (hashing a list, replaying a log) run with the GIL released.

mod convert;
mod replay;

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::num::NonZeroU64;

use glassbowl_core::sampling::U64Source;
use glassbowl_core::{canonical, drand, merkle, sampling, seed};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::PyBytes;

type Hash = [u8; seed::HASH_SIZE];

fn hash(bytes: &[u8], what: &str) -> PyResult<Hash> {
    bytes
        .try_into()
        .map_err(|_| PyValueError::new_err(format!("{what} must be 32 bytes, got {}", bytes.len())))
}

/// RFC 8785 canonical JSON of a value in the canonical domain.
#[pyfunction]
fn canonical_json<'py>(
    py: Python<'py>,
    value: &Bound<'py, PyAny>,
) -> PyResult<Bound<'py, PyBytes>> {
    let value = convert::canonical(value)?;
    let bytes = canonical::canonical_json(&value).map_err(|e| PyValueError::new_err(e.0))?;
    Ok(PyBytes::new(py, &bytes))
}

#[pyfunction]
fn entry_leaf<'py>(
    py: Python<'py>,
    public_id: &str,
    private_columns: BTreeMap<String, String>,
) -> Bound<'py, PyBytes> {
    PyBytes::new(py, &merkle::entry_leaf(public_id, &private_columns))
}

#[pyfunction]
fn private_columns_hash(private_columns: BTreeMap<String, String>) -> String {
    merkle::private_columns_hash(&private_columns)
}

#[pyfunction]
fn entry_leaf_from_hash<'py>(
    py: Python<'py>,
    public_id: &str,
    private_hash: &str,
) -> PyResult<Bound<'py, PyBytes>> {
    let leaf = merkle::entry_leaf_from_hash(public_id, private_hash)
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, &leaf))
}

#[pyfunction]
fn leaf_hash<'py>(py: Python<'py>, leaf: &[u8]) -> Bound<'py, PyBytes> {
    PyBytes::new(py, &merkle::leaf_hash(leaf))
}

#[pyfunction]
fn node_hash<'py>(py: Python<'py>, left: &[u8], right: &[u8]) -> PyResult<Bound<'py, PyBytes>> {
    let node = merkle::node_hash(&hash(left, "a node")?, &hash(right, "a node")?);
    Ok(PyBytes::new(py, &node))
}

/// The root over leaf hashes, in order. Raises `ValueError` for none.
#[pyfunction]
fn merkle_root_from_hashes<'py>(
    py: Python<'py>,
    hashes: Vec<Vec<u8>>,
) -> PyResult<Bound<'py, PyBytes>> {
    let hashes = hashes
        .iter()
        .map(|h| hash(h, "a leaf hash"))
        .collect::<PyResult<Vec<_>>>()?;
    let root = py
        .detach(|| merkle::merkle_root_from_hashes(hashes))
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, &root))
}

#[pyfunction]
fn merkle_root<'py>(py: Python<'py>, leaves: Vec<Vec<u8>>) -> PyResult<Bound<'py, PyBytes>> {
    let root = py
        .detach(|| merkle::merkle_root(&leaves))
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, &root))
}

#[pyfunction]
fn derive_seed<'py>(
    py: Python<'py>,
    beacon_randomness: &[u8],
    commitment_hash: &[u8],
) -> PyResult<Bound<'py, PyBytes>> {
    let seed = seed::derive_seed(
        &hash(beacon_randomness, "beacon_randomness")?,
        &hash(commitment_hash, "commitment_hash")?,
    );
    Ok(PyBytes::new(py, &seed))
}

/// The HMAC-SHA256 counter stream for one seed.
#[pyclass(module = "glassbowl_draw._engine")]
struct RandomStream(sampling::RandomStream);

#[pymethods]
impl RandomStream {
    #[new]
    fn new(seed: &[u8]) -> Self {
        Self(sampling::RandomStream::new(seed))
    }

    fn next_block<'py>(&mut self, py: Python<'py>) -> Bound<'py, PyBytes> {
        PyBytes::new(py, &self.0.next_block())
    }

    fn next_u64(&mut self) -> u64 {
        self.0.next_u64()
    }
}

/// Any Python object with `next_u64()`, as the core's source. The core's trait can't fail, so the
/// first error is kept and every later call returns 0 (always accepted, so `uniform` stops).
struct PySource<'a, 'py> {
    source: &'a Bound<'py, PyAny>,
    error: RefCell<Option<PyErr>>,
}

impl U64Source for PySource<'_, '_> {
    fn next_u64(&mut self) -> u64 {
        if self.error.borrow().is_some() {
            return 0;
        }
        match self
            .source
            .call_method0("next_u64")
            .and_then(|x| x.extract())
        {
            Ok(x) => x,
            Err(e) => {
                self.error.replace(Some(e));
                0
            }
        }
    }
}

/// A uniformly distributed integer in `[0, n)` from `source`, by rejection sampling.
#[pyfunction]
fn uniform(source: &Bound<'_, PyAny>, n: u64) -> PyResult<u64> {
    let n = NonZeroU64::new(n).ok_or_else(|| PyValueError::new_err("n must be at least 1"))?;
    if let Ok(stream) = source.cast::<RandomStream>() {
        return Ok(sampling::uniform(&mut stream.borrow_mut().0, n));
    }
    let mut source = PySource {
        source,
        error: RefCell::new(None),
    };
    let x = sampling::uniform(&mut source, n);
    match source.error.into_inner() {
        Some(e) => Err(e),
        None => Ok(x),
    }
}

#[pyfunction]
fn first_positions(seed: &[u8], pool_size: usize, count: usize) -> PyResult<Vec<usize>> {
    sampling::first_positions(seed, pool_size, count)
        .map_err(|e| PyValueError::new_err(e.to_string()))
}

/// Whether `signature` is drand quicknet's BLS signature for `round`.
#[pyfunction]
fn signature_is_valid(py: Python<'_>, round: u64, signature: &[u8]) -> bool {
    py.detach(|| drand::signature_is_valid(round, signature))
}

#[pymodule]
fn _engine(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(canonical_json, m)?)?;
    m.add_function(wrap_pyfunction!(entry_leaf, m)?)?;
    m.add_function(wrap_pyfunction!(private_columns_hash, m)?)?;
    m.add_function(wrap_pyfunction!(entry_leaf_from_hash, m)?)?;
    m.add_function(wrap_pyfunction!(leaf_hash, m)?)?;
    m.add_function(wrap_pyfunction!(node_hash, m)?)?;
    m.add_function(wrap_pyfunction!(merkle_root, m)?)?;
    m.add_function(wrap_pyfunction!(merkle_root_from_hashes, m)?)?;
    m.add_function(wrap_pyfunction!(derive_seed, m)?)?;
    m.add_class::<RandomStream>()?;
    m.add_function(wrap_pyfunction!(uniform, m)?)?;
    m.add_function(wrap_pyfunction!(first_positions, m)?)?;
    m.add_function(wrap_pyfunction!(signature_is_valid, m)?)?;
    m.add_class::<replay::ReplayState>()?;
    Ok(())
}
