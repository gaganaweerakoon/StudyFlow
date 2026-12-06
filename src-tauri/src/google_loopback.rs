use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicU8, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use url::Url;

pub(crate) const SIGN_IN_TIMEOUT: &str = "Google sign-in timed out.";

const WAITING: u8 = 0;
const CANCELLED: u8 = 1;
const FINISHED_WAITING: u8 = 2;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CallbackOutcome {
    Code(String),
    Denied,
    Cancelled,
}

#[derive(Default)]
pub(crate) struct BrowserSignIn {
    active: Mutex<Option<(String, Arc<BrowserSignal>)>>,
}

#[derive(Default)]
pub(crate) struct BrowserSignal(AtomicU8);

impl BrowserSignal {
    fn cancel(&self) -> bool {
        self.0
            .compare_exchange(WAITING, CANCELLED, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    }

    fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire) == CANCELLED
    }

    // This fences cancellation against the validated callback: once a code is
    // accepted, the UI can no longer report it as cancelled during token exchange.
    fn finish_waiting(&self) -> bool {
        self.0
            .compare_exchange(WAITING, FINISHED_WAITING, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    }
}

pub(crate) struct BrowserAttempt<'a> {
    owner: &'a BrowserSignIn,
    pub(crate) signal: Arc<BrowserSignal>,
}

impl BrowserSignIn {
    pub(crate) fn begin(&self, id: String) -> Result<BrowserAttempt<'_>, &'static str> {
        let mut active = self.active.lock().map_err(|_| "Could not start Google sign-in.")?;
        if active.is_some() {
            return Err("Google sign-in is already open. Finish it or wait for it to close before trying again.");
        }
        let signal = Arc::new(BrowserSignal::default());
        *active = Some((id, signal.clone()));
        Ok(BrowserAttempt { owner: self, signal })
    }

    pub(crate) fn cancel(&self, id: &str) -> bool {
        self.active.lock().ok().and_then(|active| {
            active.as_ref().filter(|(active_id, _)| active_id == id).map(|(_, signal)| signal.cancel())
        }).unwrap_or(false)
    }
}

impl Drop for BrowserAttempt<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.owner.active.lock() {
            *active = None;
        }
    }
}

pub(crate) fn read_callback(
    listener: TcpListener,
    port_state: &str,
    response_body: &str,
    signal: Option<&BrowserSignal>,
    timeout: Duration,
) -> Result<CallbackOutcome, String> {
    let until = Instant::now() + timeout;
    while Instant::now() < until {
        if signal.is_some_and(BrowserSignal::is_cancelled) {
            return Ok(CallbackOutcome::Cancelled);
        }
        let (mut stream, _) = match listener.accept() {
            Ok(connection) => connection,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(25));
                continue;
            }
            Err(_) => return Err("Google sign-in was interrupted.".into()),
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
        let mut line = String::new();
        if BufReader::new(&stream)
            .take(8192)
            .read_line(&mut line)
            .is_err()
        {
            continue;
        }
        let mut parts = line.split_whitespace();
        if parts.next() != Some("GET") {
            continue;
        }
        let Some(target) = parts
            .next()
            .filter(|target| target.starts_with("/callback?"))
        else {
            continue;
        };
        let Ok(url) = Url::parse(&format!("http://127.0.0.1{target}")) else {
            continue;
        };
        let values: HashMap<_, _> = url.query_pairs().collect();
        if values.get("state").map(|value| value.as_ref()) != Some(port_state) {
            continue;
        }
        if signal.is_some_and(|attempt| !attempt.finish_waiting()) {
            return Ok(CallbackOutcome::Cancelled);
        }
        // Never echo provider descriptions or codes in the browser or app UI.
        let outcome = if values.contains_key("error") {
            CallbackOutcome::Denied
        } else {
            match values.get("code") {
                Some(code) if !code.is_empty() => CallbackOutcome::Code(code.to_string()),
                _ => CallbackOutcome::Cancelled,
            }
        };
        let response_body = match outcome {
            CallbackOutcome::Code(_) => response_body,
            CallbackOutcome::Denied => "Google did not allow this connection. Return to StudyFlow for next steps.",
            CallbackOutcome::Cancelled => "Sign-in was not completed. Return to StudyFlow to try again.",
        };
        let _ = write!(
            stream,
            "HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nContent-Length: {}\r\n\r\n{}",
            response_body.len(),
            response_body
        );
        return Ok(outcome);
    }
    if signal.is_some_and(|attempt| !attempt.finish_waiting()) {
        return Ok(CallbackOutcome::Cancelled);
    }
    Err(SIGN_IN_TIMEOUT.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{SocketAddr, TcpStream};

    fn listener() -> TcpListener {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        listener
    }

    fn request(addr: SocketAddr, path: &str) -> String {
        let mut stream = TcpStream::connect(addr).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
        let mut body = String::new();
        // On Windows, dropping a request with unread HTTP headers can reset the
        // connection after the response bytes have already been received.
        let _ = stream.read_to_string(&mut body);
        body
    }

    #[test]
    fn oauth_hosted_block_can_cancel_without_any_callback_then_retry() {
        let owner = BrowserSignIn::default();
        let first = owner.begin("first".into()).unwrap();
        assert!(owner.begin("parallel".into()).is_err());
        assert!(!owner.cancel("stale"));
        let waiting = listener();
        let signal = first.signal.clone();
        let blocked = std::thread::spawn(move || read_callback(
            waiting, "correct-state", "Success", Some(signal.as_ref()), Duration::from_secs(5),
        ));
        assert!(owner.cancel("first"));
        assert_eq!(blocked.join().unwrap().unwrap(), CallbackOutcome::Cancelled);
        drop(first);
        let retry = owner.begin("retry".into()).unwrap();
        assert!(!owner.cancel("first"));
        let waiting = listener();
        let addr = waiting.local_addr().unwrap();
        let sender = std::thread::spawn(move || request(addr, "/callback?state=correct-state&code=retry-code"));
        assert_eq!(
            read_callback(waiting, "correct-state", "Success", Some(&retry.signal), Duration::from_secs(2)).unwrap(),
            CallbackOutcome::Code("retry-code".into())
        );
        assert!(sender.join().unwrap().contains("Success"));
        assert!(!owner.cancel("retry"));
    }

    #[test]
    fn oauth_denied_callback_checks_state_and_never_treats_errors_as_success() {
        let bound = listener();
        let addr = bound.local_addr().unwrap();
        let sender = std::thread::spawn(move || {
            let _ = request(addr, "/callback?state=wrong&code=untrusted");
            request(addr, "/callback?state=correct-state&error=access_denied&code=ignored&error_description=do-not-echo")
        });
        assert_eq!(
            read_callback(bound, "correct-state", "Success", None, Duration::from_secs(2)).unwrap(),
            CallbackOutcome::Denied
        );
        let browser = sender.join().unwrap();
        assert!(browser.contains("Google did not allow this connection."));
        assert!(!browser.contains("Success"));
        assert!(!browser.contains("do-not-echo"));
    }

    #[test]
    fn oauth_no_callback_times_out_and_releases_attempt() {
        let owner = BrowserSignIn::default();
        let attempt = owner.begin("first".into()).unwrap();
        assert_eq!(
            read_callback(listener(), "correct-state", "Success", Some(&attempt.signal), Duration::from_millis(30)).unwrap_err(),
            SIGN_IN_TIMEOUT
        );
        assert!(!owner.cancel("first"));
        drop(attempt);
        assert!(owner.begin("retry".into()).is_ok());
    }
}
