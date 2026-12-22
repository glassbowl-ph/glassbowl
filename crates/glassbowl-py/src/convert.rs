//! Python values into the core's values. Integers are read from their decimal text, never through
//! a float, so a big integer keeps its value (the core reads JSON numbers by their text too).

use std::collections::BTreeMap;

use glassbowl_core::canonical::CanonicalValue;
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyBool, PyFloat, PyInt, PyList, PyMapping, PyString, PyTuple};
use serde_json::{Map, Number, Value};

/// A value already checked by `glassbowl_draw.canonical` (which words the errors callers see), as
/// a `CanonicalValue`. Anything outside the domain is still refused, plainly.
pub fn canonical(value: &Bound<'_, PyAny>) -> PyResult<CanonicalValue> {
    if let Ok(b) = value.cast::<PyBool>() {
        return Ok(CanonicalValue::Bool(b.is_true()));
    }
    if let Ok(s) = value.cast::<PyString>() {
        return Ok(CanonicalValue::Str(s.to_str()?.to_owned()));
    }
    if value.is_instance_of::<PyInt>() {
        let n: i64 = value.extract()?;
        return Ok(CanonicalValue::Int(n));
    }
    if let Ok(list) = value.cast::<PyList>() {
        return list
            .iter()
            .map(|item| canonical(&item))
            .collect::<PyResult<_>>()
            .map(CanonicalValue::List);
    }
    if let Ok(tuple) = value.cast::<PyTuple>() {
        return tuple
            .iter()
            .map(|item| canonical(&item))
            .collect::<PyResult<_>>()
            .map(CanonicalValue::List);
    }
    if let Ok(mapping) = value.cast::<PyMapping>() {
        let mut object = BTreeMap::new();
        for item in mapping.items()?.iter() {
            let (key, item): (Bound<'_, PyAny>, Bound<'_, PyAny>) = item.extract()?;
            let key = key.cast::<PyString>()?.to_str()?.to_owned();
            object.insert(key, canonical(&item)?);
        }
        return Ok(CanonicalValue::Object(object));
    }
    Err(PyValueError::new_err(format!(
        "{} is not allowed",
        value.get_type().name()?
    )))
}

/// An event in its JSON form (as `json.loads` gives it) as a `serde_json::Value`, for the core's
/// own parser to judge. A value JSON can't hold (a set, bytes, a non-finite float) or a string that
/// isn't valid Unicode is refused here; the caller reports it as that event's `INVALID_EVENT`.
pub fn json(value: &Bound<'_, PyAny>) -> Result<Value, String> {
    if value.is_none() {
        return Ok(Value::Null);
    }
    if let Ok(b) = value.cast::<PyBool>() {
        return Ok(Value::Bool(b.is_true()));
    }
    if let Ok(s) = value.cast::<PyString>() {
        return s
            .to_str()
            .map(|s| Value::String(s.to_owned()))
            .map_err(|_| "a string contains an unpaired surrogate".to_owned());
    }
    if value.is_instance_of::<PyInt>() {
        let text = value.str().and_then(|s| s.to_str().map(str::to_owned));
        return text
            .ok()
            .and_then(|t| t.parse::<Number>().ok())
            .map(Value::Number)
            .ok_or_else(|| "an integer couldn't be read".to_owned());
    }
    if let Ok(f) = value.cast::<PyFloat>() {
        return Number::from_f64(f.value())
            .map(Value::Number)
            .ok_or_else(|| format!("{} is not a JSON number", f.value()));
    }
    if let Ok(list) = value.cast::<PyList>() {
        return list
            .iter()
            .map(|item| json(&item))
            .collect::<Result<_, _>>()
            .map(Value::Array);
    }
    if let Ok(tuple) = value.cast::<PyTuple>() {
        return tuple
            .iter()
            .map(|item| json(&item))
            .collect::<Result<_, _>>()
            .map(Value::Array);
    }
    if let Ok(mapping) = value.cast::<PyMapping>() {
        let items = mapping.items().map_err(|e| e.to_string())?;
        let mut object = Map::new();
        for item in items.iter() {
            let (key, item): (Bound<'_, PyAny>, Bound<'_, PyAny>) =
                item.extract().map_err(|e: PyErr| e.to_string())?;
            let Ok(key) = key.cast::<PyString>() else {
                return Err("an object key is not a string".to_owned());
            };
            let key = key
                .to_str()
                .map_err(|_| "a key contains an unpaired surrogate".to_owned())?;
            object.insert(key.to_owned(), json(&item)?);
        }
        return Ok(Value::Object(object));
    }
    let name = value
        .get_type()
        .name()
        .map_or_else(|_| "?".to_owned(), |n| n.to_string());
    Err(format!("{name} is not a JSON value"))
}
