//! `glassbowl-verify bundle.json`: the audit page's verdict, on your own machine. The native
//! build of the Python CLI in `packages/glassbowl-verify`, with the same arguments, words and exit
//! codes (frozen in `tests/python-cli.json`). Judging is the Rust core's (`glassbowl_core::verify`);
//! this crate reads the file, fetches drand's beacons and words the verdict.

pub mod args;
pub mod beacons;
pub mod relays;
pub mod report;
pub mod safe;
pub mod words;

use std::io::{Read, Write};

use glassbowl_core::verify::{GenuineBeacons, prepare};

use crate::args::{ArgsError, HELP, USAGE};
use crate::relays::Transport;
use crate::safe::safe;

/// The draws check out.
pub const OK: u8 = 0;
/// Something doesn't match, or the file isn't a bundle.
pub const MISMATCH: u8 = 1;
/// The check couldn't finish: the arguments or the file couldn't be read.
pub const INCONCLUSIVE: u8 = 2;

/// Where the CLI reads and writes.
pub struct Streams<'a> {
    pub stdin: &'a mut dyn Read,
    pub out: &'a mut dyn Write,
    pub err: &'a mut dyn Write,
}

/// Run the CLI on `argv` (the arguments after the program name) and return its exit code.
/// `transport` fetches from drand's relays.
pub fn run(argv: &[String], streams: &mut Streams, transport: &Transport<'_>) -> u8 {
    match run_checked(argv, streams, transport) {
        Ok(code) => code,
        // Standard output or error went away (a closed pipe): nothing more can be said.
        Err(_) => INCONCLUSIVE,
    }
}

fn run_checked(argv: &[String], s: &mut Streams, transport: &Transport<'_>) -> std::io::Result<u8> {
    let args = match args::parse(argv) {
        Ok(args) => args,
        Err(ArgsError::Help) => {
            s.out.write_all(HELP.as_bytes())?;
            return Ok(OK);
        }
        Err(ArgsError::Usage(message)) => {
            write!(s.err, "{USAGE}")?;
            writeln!(s.err, "glassbowl-verify: error: {message}")?;
            return Ok(INCONCLUSIVE);
        }
    };
    let read = if args.bundle == "-" {
        let mut data = Vec::new();
        s.stdin.read_to_end(&mut data).map(|_| data)
    } else {
        std::fs::read(&args.bundle)
    };
    let data = match read {
        Ok(data) => data,
        Err(error) => {
            writeln!(s.err, "Can't read {}: {error}", args.bundle)?;
            return Ok(INCONCLUSIVE);
        }
    };
    // A bundle is UTF-8, possibly saved with a byte-order mark. JSON the core can't read (bad
    // UTF-8, NaN, lone surrogates, deep nesting) isn't a bundle, as for the Python CLI.
    let text = data.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&data);
    if let Err(error) = serde_json::from_slice::<serde_json::Value>(text) {
        writeln!(
            s.err,
            "{} isn't a bundle: {}",
            args.bundle,
            safe(&error.to_string())
        )?;
        return Ok(MISMATCH);
    }
    let verdict = match prepare(&data, args.event.as_deref(), &mut |_| {}) {
        Err(verdict) => *verdict,
        Ok(prepared) => {
            let beacons = if args.offline {
                GenuineBeacons::new()
            } else {
                beacons::fetch_beacons(&prepared.beacon_rounds(), transport)
            };
            prepared.finish(&beacons, &mut |_| {})
        }
    };
    let shown = if args.json {
        report::json(&verdict)
    } else {
        report::text(&verdict)
    };
    writeln!(s.out, "{shown}")?;
    Ok(if verdict.ok() { OK } else { MISMATCH })
}
