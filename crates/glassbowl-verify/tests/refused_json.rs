//! JSON the Rust core refuses but Python's `json` reads (#105, `docs/product/verification.md`): the CLI
//! says the file isn't a bundle and exits 1, as the Python CLI does for JSON it can't parse.

use glassbowl_verify::relays::FetchError;
use glassbowl_verify::{MISMATCH, Streams, run};

fn run_on_stdin(input: &[u8]) -> (u8, String, String) {
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let mut stdin = input;
    let mut streams = Streams {
        stdin: &mut stdin,
        out: &mut out,
        err: &mut err,
    };
    let offline = |_: &str| -> Result<Vec<u8>, FetchError> { panic!("drand asked") };
    let code = run(
        &["-".to_owned(), "--offline".to_owned()],
        &mut streams,
        &offline,
    );
    (
        code,
        String::from_utf8(out).unwrap(),
        String::from_utf8(err).unwrap(),
    )
}

#[test]
fn json_the_core_refuses_isnt_a_bundle() {
    let deep = format!("{}{}", "[".repeat(200), "]".repeat(200));
    for input in [
        &br#"{"format": "glassbowl-bundle/v1", "x": NaN}"#[..],
        br#"{"format": "\ud800"}"#,
        deep.as_bytes(),
        b"\xff\xfe",
        b"",
    ] {
        let (code, out, err) = run_on_stdin(input);
        assert_eq!(code, MISMATCH, "{}", String::from_utf8_lossy(input));
        assert_eq!(out, "");
        assert!(err.starts_with("- isn't a bundle: "), "{err}");
        assert!(err.ends_with('\n') && err.lines().count() == 1, "{err}");
    }
}
