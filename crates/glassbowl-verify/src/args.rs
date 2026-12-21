//! The command line, read the way the Python CLI's argparse reads it (`cli.py` `_parser`), so the
//! same arguments give the same result, the same errors and exit code 2.

/// What the command line asks for.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Args {
    /// The bundle file, or `-` for standard input.
    pub bundle: String,
    pub event: Option<String>,
    pub offline: bool,
    pub json: bool,
}

/// Why the arguments don't make a run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ArgsError {
    /// `-h` or `--help`: print [`HELP`] to standard output and exit 0.
    Help,
    /// Print [`USAGE`] and `glassbowl-verify: error: {message}` to standard error and exit 2.
    Usage(String),
}

pub const USAGE: &str = "usage: glassbowl-verify [-h] [--event ID] [--offline] [--json] bundle\n";

/// argparse's help at 80 columns, as the Python CLI prints it.
pub const HELP: &str = "\
usage: glassbowl-verify [-h] [--event ID] [--offline] [--json] bundle

Check a Glassbowl raffle's draws from its audit bundle (the file the audit
page's Download button saves) and drand alone.

positional arguments:
  bundle      the bundle file, or - to read it from standard input

options:
  -h, --help  show this help message and exit
  --event ID  the event ID it must be for (as in the audit page's address)
  --offline   don't ask drand; check the bundle's copies of drand's signatures
              instead
  --json      print the verdict as JSON
";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Flag {
    Help,
    Event,
    Offline,
    Json,
}

const LONG: [(&str, Flag); 4] = [
    ("--help", Flag::Help),
    ("--event", Flag::Event),
    ("--offline", Flag::Offline),
    ("--json", Flag::Json),
];

impl Flag {
    /// How argparse names the option in an error.
    fn name(self) -> &'static str {
        match self {
            Self::Help => "-h/--help",
            Self::Event => "--event",
            Self::Offline => "--offline",
            Self::Json => "--json",
        }
    }
}

/// A long option by its full name or a prefix of it (argparse's `allow_abbrev`); no two of the
/// four share a first letter, so a prefix is never ambiguous.
fn long(name: &str) -> Option<Flag> {
    if name.len() < 3 {
        return None;
    }
    LONG.iter()
        .find(|(full, _)| full.starts_with(name))
        .map(|&(_, flag)| flag)
}

/// argparse's test for a negative number, which it takes as a value, not an option.
fn is_negative_number(arg: &str) -> bool {
    let Some(rest) = arg.strip_prefix('-') else {
        return false;
    };
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    match rest.split_once('.') {
        None => !rest.is_empty() && digits(rest),
        Some((whole, fraction)) => digits(whole) && !fraction.is_empty() && digits(fraction),
    }
}

/// What argparse makes of one argument before `--`.
enum Kind {
    Positional,
    Option(Flag, Option<String>),
    Unknown,
}

fn kind(arg: &str) -> Kind {
    if !arg.starts_with('-') || arg == "-" {
        return Kind::Positional;
    }
    if let Some(rest) = arg.strip_prefix("--") {
        let (name, explicit) = match rest.split_once('=') {
            Some((name, value)) => (format!("--{name}"), Some(value.to_owned())),
            None => (arg.to_owned(), None),
        };
        if let Some(flag) = long(&name) {
            return Kind::Option(flag, explicit);
        }
    } else if arg.starts_with("-h") {
        // `-h` with anything after it still asks for help first.
        return Kind::Option(Flag::Help, None);
    }
    if is_negative_number(arg) || arg.contains(' ') {
        Kind::Positional
    } else {
        Kind::Unknown
    }
}

/// Read the arguments after the program name.
pub fn parse(argv: &[String]) -> Result<Args, ArgsError> {
    let mut args = Args::default();
    let mut bundle: Option<String> = None;
    let mut extras: Vec<&str> = Vec::new();
    let mut after_separator = false;
    // The first positional is the bundle; argparse counts any more as unrecognized, in order.
    fn positional<'a>(arg: &'a str, extras: &mut Vec<&'a str>, bundle: &mut Option<String>) {
        if bundle.is_none() {
            *bundle = Some(arg.to_owned());
        } else {
            extras.push(arg);
        }
    }
    let mut i = 0;
    while i < argv.len() {
        let arg = argv[i].as_str();
        i += 1;
        if after_separator {
            positional(arg, &mut extras, &mut bundle);
            continue;
        }
        if arg == "--" {
            after_separator = true;
            continue;
        }
        match kind(arg) {
            Kind::Positional => positional(arg, &mut extras, &mut bundle),
            Kind::Unknown => extras.push(arg),
            Kind::Option(flag, Some(value)) if flag != Flag::Event => {
                return Err(ArgsError::Usage(format!(
                    "argument {}: ignored explicit argument '{value}'",
                    flag.name()
                )));
            }
            Kind::Option(Flag::Help, _) => return Err(ArgsError::Help),
            Kind::Option(Flag::Offline, _) => args.offline = true,
            Kind::Option(Flag::Json, _) => args.json = true,
            Kind::Option(Flag::Event, Some(value)) => args.event = Some(value),
            Kind::Option(Flag::Event, None) => {
                let value = argv
                    .get(i)
                    .filter(|next| next.as_str() != "--" && matches!(kind(next), Kind::Positional));
                let Some(value) = value else {
                    return Err(ArgsError::Usage(
                        "argument --event: expected one argument".into(),
                    ));
                };
                args.event = Some(value.clone());
                i += 1;
            }
        }
    }
    let Some(bundle) = bundle else {
        return Err(ArgsError::Usage(
            "the following arguments are required: bundle".into(),
        ));
    };
    if !extras.is_empty() {
        return Err(ArgsError::Usage(format!(
            "unrecognized arguments: {}",
            extras.join(" ")
        )));
    }
    args.bundle = bundle;
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(line: &str) -> Result<Args, ArgsError> {
        parse(
            &line
                .split_whitespace()
                .map(str::to_owned)
                .collect::<Vec<_>>(),
        )
    }

    fn ok(line: &str) -> Args {
        run(line).unwrap_or_else(|e| panic!("{line}: {e:?}"))
    }

    fn usage(line: &str) -> String {
        match run(line) {
            Err(ArgsError::Usage(message)) => message,
            other => panic!("{line}: {other:?}"),
        }
    }

    #[test]
    fn reads_flags_values_and_prefixes() {
        assert_eq!(
            ok("--off x.json"),
            Args {
                bundle: "x.json".into(),
                offline: true,
                ..Args::default()
            }
        );
        assert_eq!(ok("--event=X --e=Y x").event.as_deref(), Some("Y"));
        assert_eq!(ok("--event= x").event.as_deref(), Some(""));
        assert_eq!(ok("x --event -").event.as_deref(), Some("-"));
        assert_eq!(ok("--event -5 x").event.as_deref(), Some("-5"));
        assert!(ok("--js x").json);
        assert_eq!(ok("-- --json").bundle, "--json");
        assert_eq!(ok("x --").bundle, "x");
        assert_eq!(ok("-5").bundle, "-5");
        assert_eq!(ok("-").bundle, "-");
    }

    #[test]
    fn help_wins_wherever_it_comes() {
        for line in ["-h", "--he", "--bogus -h", "-hx", "x -h --bogus", "-h -x"] {
            assert_eq!(run(line), Err(ArgsError::Help), "{line}");
        }
    }

    #[test]
    fn errors_say_what_argparse_says() {
        assert_eq!(usage(""), "the following arguments are required: bundle");
        assert_eq!(
            usage("--bogus"),
            "the following arguments are required: bundle"
        );
        assert_eq!(usage("--event"), "argument --event: expected one argument");
        assert_eq!(
            usage("--event --json x"),
            "argument --event: expected one argument"
        );
        assert_eq!(
            usage("x y --event"),
            "argument --event: expected one argument"
        );
        assert_eq!(usage("a b"), "unrecognized arguments: b");
        assert_eq!(usage("a b --bogus"), "unrecognized arguments: b --bogus");
        assert_eq!(usage("--bogus a b"), "unrecognized arguments: --bogus b");
        assert_eq!(usage("-event x"), "unrecognized arguments: -event");
        assert_eq!(usage("---x x"), "unrecognized arguments: ---x");
        assert_eq!(usage("-x x"), "unrecognized arguments: -x");
        assert_eq!(usage("-- -- x"), "unrecognized arguments: x");
        assert_eq!(
            usage("--json=1"),
            "argument --json: ignored explicit argument '1'"
        );
        assert_eq!(
            usage("--offline=1 x"),
            "argument --offline: ignored explicit argument '1'"
        );
    }
}
