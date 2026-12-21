//! The native CLI against the Python one (#108): every run in `python-cli.json`, written by
//! `packages/glassbowl-verify/scripts/generate_cli_parity.py` from the Python CLI itself, must
//! give the same standard output and exit code byte for byte, and the same standard error (up to
//! `stderr_prefix` where the rest is a parser's or the OS's own message).

use std::collections::BTreeMap;
use std::path::PathBuf;

use glassbowl_verify::relays::{FetchError, RELAYS};
use glassbowl_verify::{Streams, run};
use serde_json::Value;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn str_of(value: &Value) -> &str {
    value
        .as_str()
        .unwrap_or_else(|| panic!("expected a string, got {value}"))
}

fn stdin_bytes(stdin: &Value) -> Vec<u8> {
    let mut data = match (stdin.get("file"), stdin.get("text")) {
        (Some(file), _) => std::fs::read(root().join(str_of(file))).unwrap(),
        (None, Some(text)) => str_of(text).as_bytes().to_vec(),
        (None, None) => Vec::new(),
    };
    if let Some(replace) = stdin.get("replace") {
        let (old, new) = (str_of(&replace[0]), str_of(&replace[1]));
        let text = String::from_utf8(data).unwrap();
        assert_eq!(text.matches(old).count(), 1, "{old}");
        data = text.replace(old, new).into_bytes();
    }
    if stdin.get("bom").and_then(Value::as_bool) == Some(true) {
        data.splice(0..0, *b"\xef\xbb\xbf");
    }
    data
}

/// drand's genuine beacons: the ones in the real bundle, by round.
fn genuine() -> BTreeMap<u64, Value> {
    let real: Value =
        serde_json::from_slice(&std::fs::read(root().join("vectors/bundles/real.json")).unwrap())
            .unwrap();
    real["batches"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|b| !b["beacon"].is_null())
        .map(|b| (b["beacon"]["round"].as_u64().unwrap(), b["beacon"].clone()))
        .collect()
}

/// drand's relays answering as the mode says (the generator's simulation, which is
/// `tests/test_verify.py`'s). Each URL must be a real relay's, for quicknet.
fn relays(mode: &str) -> impl Fn(&str) -> Result<Vec<u8>, FetchError> + Sync {
    let genuine = genuine();
    let mode = mode.to_owned();
    move |url: &str| {
        let relay = RELAYS
            .iter()
            .position(|r| url.starts_with(&format!("https://{r}/")))
            .expect("a relay's URL");
        let round: u64 = url.rsplit('/').next().unwrap().parse().unwrap();
        assert!(url.contains(glassbowl_core::drand::CHAIN_HASH), "{url}");
        let first = *genuine.keys().next().unwrap();
        let unreachable = || FetchError::Http("unreachable".into());
        let mut beacon = genuine.get(&round).ok_or_else(unreachable)?.clone();
        match mode.as_str() {
            "down" => return Err(unreachable()),
            "first-only" if round != first => return Err(unreachable()),
            "not-first" if round == first => return Err(unreachable()),
            "truncated" if relay == 0 => return Ok(beacon.to_string().as_bytes()[..40].to_vec()),
            "forged" => {
                let signature = str_of(&beacon["signature"]).to_owned();
                let last = if signature.ends_with('0') { "1" } else { "0" };
                beacon["signature"] = format!("{}{last}", &signature[..signature.len() - 1]).into();
            }
            "wrong-round" => {
                beacon = genuine
                    .iter()
                    .find(|(r, _)| **r != round)
                    .unwrap()
                    .1
                    .clone()
            }
            _ => {}
        }
        Ok(beacon.to_string().into_bytes())
    }
}

#[test]
fn every_run_matches_the_python_cli() {
    // Arguments name files relative to the repository root, as the generator ran them.
    std::env::set_current_dir(root()).unwrap();
    let document: Value = serde_json::from_slice(
        &std::fs::read("crates/glassbowl-verify/tests/python-cli.json").unwrap(),
    )
    .unwrap();
    let runs = document["runs"].as_array().unwrap();
    assert!(runs.len() >= 100);
    let mut failures = Vec::new();
    for entry in runs {
        let name = str_of(&entry["name"]);
        let args: Vec<String> = entry["args"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| str_of(a).to_owned())
            .collect();
        let input = entry.get("stdin").map(stdin_bytes).unwrap_or_default();
        let transport = relays(entry.get("drand").and_then(Value::as_str).unwrap_or("up"));
        let (mut out, mut err, mut stdin) = (Vec::new(), Vec::new(), &input[..]);
        let code = run(
            &args,
            &mut Streams {
                stdin: &mut stdin,
                out: &mut out,
                err: &mut err,
            },
            &transport,
        );
        let (out, err) = (
            String::from_utf8(out).unwrap(),
            String::from_utf8(err).unwrap(),
        );
        if out != str_of(&entry["stdout"]) {
            failures.push(format!(
                "{name}: stdout\n--- python\n{}\n--- rust\n{out}",
                str_of(&entry["stdout"])
            ));
        }
        if u64::from(code) != entry["exit"].as_u64().unwrap() {
            failures.push(format!("{name}: exit {code}, python {}", entry["exit"]));
        }
        let err_ok = match (entry.get("stderr"), entry.get("stderr_prefix")) {
            (Some(exact), _) => err == str_of(exact),
            (None, Some(prefix)) => err.starts_with(str_of(prefix)) && err.ends_with('\n'),
            (None, None) => false,
        };
        if !err_ok {
            failures.push(format!(
                "{name}: stderr {err:?}, python {:?}",
                entry.get("stderr").or(entry.get("stderr_prefix"))
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} runs differ:\n\n{}",
        failures.len(),
        runs.len(),
        failures.join("\n\n")
    );
}

/// The built binary itself, once, as someone downloading it runs it.
#[test]
fn the_binary_runs_as_a_program() {
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_glassbowl-verify"))
        .args(["--offline", "vectors/bundles/real.json"])
        .current_dir(root())
        .output()
        .unwrap();
    assert_eq!(
        output.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        String::from_utf8(output.stdout)
            .unwrap()
            .starts_with("✓ Checked: 4 batches")
    );
}
