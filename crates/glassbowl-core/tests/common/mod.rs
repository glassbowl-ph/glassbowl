//! Loading `vectors/`. The files are checked against their JSON Schemas by the Python suite
//! (`packages/glassbowl-draw/tests/test_vector_schemas.py`), so not again here.

#![allow(dead_code)] // each test binary uses part of this

use std::path::PathBuf;

pub fn vectors_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors")
}

pub fn load(name: &str) -> serde_json::Value {
    let path = vectors_dir().join(format!("{name}.json"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

pub fn unhex(text: &str) -> Vec<u8> {
    glassbowl_core::hex::decode(text).unwrap_or_else(|| panic!("not lowercase hex: {text}"))
}

pub fn str_of(value: &serde_json::Value) -> &str {
    value
        .as_str()
        .unwrap_or_else(|| panic!("expected a string, got {value}"))
}

pub fn array_of(value: &serde_json::Value) -> &Vec<serde_json::Value> {
    value
        .as_array()
        .unwrap_or_else(|| panic!("expected an array, got {value}"))
}
