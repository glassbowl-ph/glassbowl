use std::process::ExitCode;

use glassbowl_verify::relays::{RELAY_TIMEOUT, https};
use glassbowl_verify::{Streams, run};

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    let mut streams = Streams {
        stdin: &mut std::io::stdin().lock(),
        out: &mut std::io::stdout().lock(),
        err: &mut std::io::stderr().lock(),
    };
    ExitCode::from(run(&argv, &mut streams, &https(RELAY_TIMEOUT)))
}
