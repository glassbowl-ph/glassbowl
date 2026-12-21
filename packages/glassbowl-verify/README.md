# glassbowl-verify

Check a Glassbowl raffle's draws on your own machine, from the event's audit bundle and drand alone. It gives the same verdict as the **Verify** button on the event's audit page, and runs the same checks:

1. **The audit log:** its hash chain is intact, up to the record the bundle claims.
2. **The entry list:** it's the one locked in before the first draw (each entry's fingerprint, and the list's root).
3. **The draw events:** they're the ones in the audit log.
4. **The replay:** running them again with `glassbowl-draw` gives every published commitment, status, winner and redraw, and each batch was locked in before its random number existed.
5. **The random numbers:** each is drand's own, fetched from drand's relays and checked against drand's public key. The bundle's signed copies are checked too, and instead of the relays when none answers.

## Install

Download the program for your computer from the [latest release](https://github.com/glassbowl-ph/glassbowl/releases/latest): a single file built from the Glassbowl Rust core, with nothing else to install. It takes the same arguments and prints the same verdicts as this package; see [`crates/glassbowl-verify`](../../crates/glassbowl-verify/README.md).

This Python package stays installable until it's retired (#109):

```sh
pipx install "git+https://github.com/glassbowl-ph/glassbowl.git#subdirectory=packages/glassbowl-verify"
```

It needs Python 3.12 or later, and `git` on your `PATH`: the draw engine, `glassbowl-draw`, is installed from this repository, at the commit the package pins.

## Use

Download the bundle from the event's audit page, then:

```sh
glassbowl-verify bundle.json
glassbowl-verify bundle.json --event 6b0d5f7e-…   # it must be this event's
glassbowl-verify bundle.json --offline             # don't ask drand; check the bundle's signatures
glassbowl-verify bundle.json --json                # the verdict as JSON
```

The exit code is `0` when the draws check out, `1` when something doesn't match (it says what, and where) or the file isn't a bundle, and `2` when the check couldn't finish: the file can't be read, or a random number couldn't be checked for a reason that says nothing about the draws.

A bundle alone can't show that the log wasn't rewritten as a whole, or cut short, after the event: both would still check out. So the verdict prints the last record's fingerprint. Compare it with one shown at the event: on the presenter window, the audit page or an earlier bundle.

## Tests

The cases in `vectors/bundles/` are real and tampered bundles, each with the verdict it must get. This tool, the audit page's verifier and the Rust core run them (`tests/test_verify.py`, `web/src/audit/cases.test.ts`, `crates/glassbowl-core/tests/bundles.rs`). `scripts/generate_cli_parity.py` records what this CLI prints for the native one to match (`just cli-parity`). `vectors/schema/bundles/cases.schema.json` describes `cases.json`. Regenerate them with `just vectors`.

## License

Apache License 2.0: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). The rest of the Glassbowl repository is licensed differently: see its [root `LICENSE`](../../LICENSE).
