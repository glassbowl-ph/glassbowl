# Shared test vectors

JSON files that every implementation of `glassbowl-draw/v1` must reproduce exactly: the Rust core here (`crates/glassbowl-core`), and any third-party verifier. They are part of the algorithm's specification, [`spec/glassbowl-draw-v1.md`](../spec/glassbowl-draw-v1.md), whose section 11 lists what each file covers and its conventions.

Each file is described by a JSON Schema (draft 2020-12) in [`schema/`](schema), and the test suite checks every file against its schema.

The files are generated with `just vectors`: Python scripts that describe each case, computed by the Rust core through `glassbowl_draw`. Once published, a changed vector means changed behaviour, which needs a new algorithm version.

## Bundles

`bundles/` holds audit bundles (`glassbowl-bundle/v1`, the file the audit page downloads) and `cases.json`, the verdict each must get. They aren't part of the algorithm's contract. They pin what the verifier says: the Rust core's tests, the audit page's Verify button and `glassbowl-verify` all run every case. A failing case also names its verdict code (`code`, listed in [`docs/product/verification.md`](../docs/product/verification.md#verdict-codes)). `real.json` is a real event drawn against drand quicknet, and the others are tampered copies of it, made by `packages/glassbowl-draw/scripts/generate_bundle_cases.py` (`just vectors`). `cases.json` is described by [`schema/bundles/cases.schema.json`](schema/bundles/cases.schema.json).

## License

Apache License 2.0: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). The same applies to the algorithm spec in [`spec/`](../spec/). The rest of the Glassbowl repository is licensed differently: see its [root `LICENSE`](../LICENSE).
