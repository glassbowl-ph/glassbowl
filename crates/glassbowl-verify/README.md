# glassbowl-verify

Check a Glassbowl raffle's draws on your own machine, from the event's audit bundle and drand alone. It gives the same verdict as the **Verify** button on the event's audit page, and runs the same checks:

1. **The audit log:** its hash chain is intact, up to the record the bundle claims.
2. **The entry list:** it's the one locked in before the first draw (each entry's fingerprint, and the list's root).
3. **The draw events:** they're the ones in the audit log.
4. **The replay:** running them again gives every published commitment, status, winner and redraw, and each batch was locked in before its random number existed.
5. **The random numbers:** each is drand's own, fetched from drand's relays and checked against drand's public key. The bundle's signed copies are checked too, and instead of the relays when none answers.

It's a single program with nothing to install alongside it, built from the Glassbowl Rust core (`crates/glassbowl-core`).

## Download

Download the archive for your computer from the [latest release](https://github.com/glassbowl-ph/glassbowl/releases/latest), check it against the release's `sha256.sum`, and unpack it:

| Computer | Archive |
|---|---|
| Linux, x86_64 | `glassbowl-verify-x86_64-unknown-linux-gnu.tar.xz` |
| Linux, ARM64 | `glassbowl-verify-aarch64-unknown-linux-gnu.tar.xz` |
| macOS, Apple silicon | `glassbowl-verify-aarch64-apple-darwin.tar.xz` |
| macOS, Intel | `glassbowl-verify-x86_64-apple-darwin.tar.xz` |
| Windows, x86_64 | `glassbowl-verify-x86_64-pc-windows-msvc.zip` |

```sh
sha256sum --check --ignore-missing sha256.sum     # macOS: shasum -a 256 --check --ignore-missing sha256.sum
tar -xf glassbowl-verify-*.tar.xz
cd glassbowl-verify-*/                            # it unpacks into a folder named after the archive
```

The programs aren't signed. On macOS, if it's blocked as from an unidentified developer, run `xattr -d com.apple.quarantine glassbowl-verify` once; on Windows, choose **More info → Run anyway**. The Linux builds need glibc 2.35 or later.

To build it yourself instead, with Rust installed: `cargo install --locked --git https://github.com/glassbowl-ph/glassbowl glassbowl-verify`.

## Use

Download the bundle from the event's audit page, then:

```sh
glassbowl-verify bundle.json
glassbowl-verify bundle.json --event 6b0d5f7e-…   # it must be this event's
glassbowl-verify bundle.json --offline             # don't ask drand; check the bundle's signatures
glassbowl-verify bundle.json --json                # the verdict as JSON
```

The exit code is `0` when the draws check out, `1` when something doesn't match (it says what, and where) or the file isn't a bundle, and `2` when the check couldn't finish: the arguments or the file couldn't be read.

A bundle alone can't show that the log wasn't rewritten as a whole, or cut short, after the event: both would still check out. So the verdict prints the last record's fingerprint. Compare it with one shown at the event: on the presenter window, the audit page or an earlier bundle.

## How it relates to the Python version

It's the native build of the Python `glassbowl-verify` in [`packages/glassbowl-verify`](../../packages/glassbowl-verify/README.md), which stays installable until #109. Both take the same arguments and print the same words and exit codes: `tests/python-cli.json` records what the Python one prints for a set of runs, and `tests/parity.rs` holds this one to it byte for byte (`just check-cli-parity`). Known differences, all at the edges:

- JSON that Python reads but the Rust core refuses (`NaN`, lone surrogates, nesting deeper than 128 levels) isn't a bundle here: exit `1`.
- An integer longer than 4,300 digits, which Python refuses to read, is read here; in a field no check reads, the bundle passes here and isn't a bundle there.
- A `format` that's a JSON object prints its keys sorted; an `upto` beyond a 64-bit integer prints as 0.
- Unassigned Unicode characters are escaped as this build's Unicode version has them (Python 3.12 uses Unicode 15.0).
- On Windows it writes `\n` line endings and UTF-8 where Python writes `\r\n` and the console's encoding; parser and OS error details are worded differently.

## License

Apache License 2.0: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). The rest of the Glassbowl repository is licensed differently: see its [root `LICENSE`](../../LICENSE).
