//! Batches whose own round or batch number was changed (#112): not in the frozen Python CLI
//! output, which predates the check, so they're tested here.

use std::path::Path;

use glassbowl_verify::relays::FetchError;
use glassbowl_verify::{MISMATCH, Streams, run};

fn run_offline(bundle: &str) -> (u8, String) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../vectors/bundles")
        .join(bundle);
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let mut stdin: &[u8] = b"";
    let mut streams = Streams {
        stdin: &mut stdin,
        out: &mut out,
        err: &mut err,
    };
    let offline = |_: &str| -> Result<Vec<u8>, FetchError> { panic!("drand asked") };
    let args = [path.to_string_lossy().into_owned(), "--offline".to_owned()];
    let code = run(&args, &mut streams, &offline);
    (code, String::from_utf8(out).unwrap())
}

#[test]
fn a_relabelled_batch_is_named_with_both_numbers() {
    for (bundle, words) in [
        (
            "batch-relabelled.json",
            "Round 2 · Batch 1: the record lists it as Round 999 · Batch 1.",
        ),
        (
            "batch-numbers-swapped.json",
            "Round 1 · Batch 1: the record lists it as Round 2 · Batch 1.",
        ),
    ] {
        let (code, out) = run_offline(bundle);
        assert_eq!(code, MISMATCH, "{bundle}: {out}");
        assert!(out.contains(words), "{bundle}: {out}");
    }
}
