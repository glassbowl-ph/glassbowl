//! Fetching from drand's relays (`relays.py`): each answer is capped in size and has a deadline
//! for the whole request, so a relay that drips bytes or never stops can't hang the check.

use std::sync::Arc;
use std::time::Duration;

use glassbowl_core::drand::CHAIN_HASH;

/// drand's relays for quicknet, asked in turn: round i of a check starts at `RELAYS[i % 4]`
/// (`crate::beacons`).
pub const RELAYS: [&str; 4] = [
    "api.drand.sh",
    "api2.drand.sh",
    "api3.drand.sh",
    "drand.cloudflare.com",
];
/// The deadline for one request, from connecting to the last byte.
pub const RELAY_TIMEOUT: Duration = Duration::from_secs(5);
/// A beacon is about 300 bytes.
pub const MAX_BODY: u64 = 64 * 1024;

/// Why a relay didn't answer: the next one is asked.
#[derive(Debug)]
pub enum FetchError {
    /// It couldn't be reached, timed out, or answered with an HTTP error.
    Http(String),
    /// It answered with more than [`MAX_BODY`] bytes.
    TooLarge,
}

/// Fetches a URL and returns its body: the real relays, or a test's stand-in.
pub type Transport<'a> = dyn Fn(&str) -> Result<Vec<u8>, FetchError> + Sync + 'a;

/// `https://{relay}/{chain}/public/{round}`.
pub fn relay_url(relay: &str, round: u64) -> String {
    format!("https://{relay}/{CHAIN_HASH}/public/{round}")
}

/// A transport over HTTPS (rustls), with `timeout` for each whole request.
// rustls deprecates ring's provider for lacking post-quantum key exchange. That doesn't matter
// here: a beacon is public and believed only if drand's BLS signature verifies, so TLS guards
// nothing secret, and ring builds for every release target without a C toolchain.
#[expect(
    deprecated,
    reason = "ring has no post-quantum key exchange; beacons are public"
)]
pub fn https(timeout: Duration) -> impl Fn(&str) -> Result<Vec<u8>, FetchError> + Sync {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .user_agent("glassbowl-verify")
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .unversioned_rustls_crypto_provider(Arc::new(
                    rustls::crypto::ring::default_provider(),
                ))
                .build(),
        )
        .build()
        .into();
    move |url| fetch(&agent, url)
}

fn fetch(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, FetchError> {
    let mut response = agent
        .get(url)
        .call()
        .map_err(|e| FetchError::Http(e.to_string()))?;
    response
        .body_mut()
        .with_config()
        .limit(MAX_BODY)
        .read_to_vec()
        .map_err(|e| match e {
            ureq::Error::BodyExceedsLimit(_) => FetchError::TooLarge,
            other => FetchError::Http(other.to_string()),
        })
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::thread;
    use std::time::Instant;

    use super::*;

    /// One HTTP request on 127.0.0.1, answered by `answer`; returns the URL and the request's
    /// header lines.
    fn serve(
        answer: impl FnOnce(&mut std::net::TcpStream) + Send + 'static,
    ) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/public/1", listener.local_addr().unwrap());
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut headers = Vec::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                headers.push(line.trim_end().to_owned());
            }
            answer(&mut stream);
            headers
        });
        (url, handle)
    }

    fn ok_with(body: Vec<u8>) -> impl FnOnce(&mut std::net::TcpStream) + Send {
        move |stream| {
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        }
    }

    #[test]
    fn a_whole_answer_up_to_the_cap_is_read_and_says_who_asked() {
        let (url, server) = serve(ok_with(vec![b'x'; MAX_BODY as usize]));
        let body = https(RELAY_TIMEOUT)(&url).unwrap();
        assert_eq!(body.len(), MAX_BODY as usize);
        let headers = server.join().unwrap();
        assert!(
            headers
                .iter()
                .any(|h| h.eq_ignore_ascii_case("user-agent: glassbowl-verify")),
            "{headers:?}"
        );
    }

    #[test]
    fn an_answer_over_the_cap_is_refused() {
        let (url, _server) = serve(ok_with(vec![b'x'; MAX_BODY as usize + 1]));
        assert!(matches!(
            https(RELAY_TIMEOUT)(&url),
            Err(FetchError::TooLarge)
        ));
    }

    #[test]
    fn an_http_error_is_an_error() {
        let (url, _server) = serve(|stream| {
            let _ = stream.write_all(b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        });
        assert!(matches!(
            https(RELAY_TIMEOUT)(&url),
            Err(FetchError::Http(_))
        ));
    }

    #[test]
    fn a_relay_that_drips_bytes_is_given_up_on_at_the_deadline() {
        let (url, _server) = serve(|stream| {
            let _ = stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n");
            for _ in 0..40 {
                if stream.write_all(b"x").is_err() {
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            }
        });
        let start = Instant::now();
        assert!(https(Duration::from_millis(500))(&url).is_err());
        assert!(
            start.elapsed() < Duration::from_secs(2),
            "{:?}",
            start.elapsed()
        );
    }

    #[test]
    fn urls_name_the_chain_and_round() {
        assert_eq!(
            relay_url("api.drand.sh", 1000),
            format!("https://api.drand.sh/{CHAIN_HASH}/public/1000")
        );
    }
}
