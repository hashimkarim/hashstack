//! `hashstack ui`: a local control panel over the command line (src/ui.ts).
//!
//! The page never changes anything itself. Every action runs the same command
//! a person would type, in a child process, one at a time, and only after its
//! dry run (POST /api/preview) succeeded for the same body in this session.
//!
//! Exposure is limited to this user's browser: the server binds 127.0.0.1,
//! rejects any other Host header (DNS rebinding), requires a per-launch token
//! on every API call, sends no CORS headers, and the page loads nothing from
//! the network except agent logos, as images, from one CDN.

use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use url::Url;

use crate::actions::{action_of, is_ref};
use crate::fs::{self, named, R};
use crate::json::{self, quote, Json, Obj};
use crate::path::WIN;
use crate::shipped::Root;
use crate::{bail, js, obj, out, pat};

const PAGE: [(&str, &str, &str); 3] = [
    ("/", "index.html", "text/html; charset=utf-8"),
    ("/app.css", "app.css", "text/css; charset=utf-8"),
    ("/app.js", "app.js", "text/javascript; charset=utf-8"),
];
const SECURITY_HEADERS: &str = "content-security-policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\nx-content-type-options: nosniff\r\nreferrer-policy: no-referrer\r\ncache-control: no-store\r\n";
const JSON: &str = "application/json";
const TEXT: &str = "text/plain; charset=utf-8";
/// The longest request head, and the longest body: room for 500 intents.
const HEAD_LIMIT: usize = 16 * 1024;
const BODY_LIMIT: usize = 131_072;
/// How long a connection may say nothing.
const IDLE: Duration = Duration::from_secs(60);

// ---------------------------------------------------------------- the command line, as a child

/// `out` is stdout and stderr as they came; `stdout` is stdout alone.
struct Ran { out: String, stdout: String, ok: bool, code: i32 }

/// Reads a child's stream as text, a character split across two reads kept whole.
fn pump(mut from: impl Read + Send + 'static, is_stdout: bool, to: mpsc::Sender<(bool, String)>) {
    thread::spawn(move || {
        let (mut held, mut buf) = (Vec::new(), [0u8; 16384]);
        while let Ok(n) = from.read(&mut buf) {
            if n == 0 { break }
            held.extend_from_slice(&buf[..n]);
            let whole = match std::str::from_utf8(&held) { Err(e) if e.error_len().is_none() => e.valid_up_to(), _ => held.len() };
            let rest = held.split_off(whole);
            if !held.is_empty() && to.send((is_stdout, fs::text_of(held))).is_err() { return }
            held = rest;
        }
        if !held.is_empty() { let _ = to.send((is_stdout, fs::text_of(held))); }
    });
}

fn run_cli(args: &[String], input: Option<String>, on_out: &mut dyn FnMut(&str)) -> Ran {
    let mut r = Ran { out: String::new(), stdout: String::new(), ok: false, code: 1 };
    let Ok(exe) = std::env::current_exe() else { return r };
    // An argument list, no shell. `input` is the command's stdin (a batch of changes); without it, stdin is empty.
    let Ok(mut child) = Command::new(exe).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() else { return r };
    if let Some(mut stdin) = child.stdin.take() { thread::spawn(move || stdin.write_all(input.unwrap_or_default().as_bytes())); }
    let (to, from) = mpsc::channel();
    if let Some(s) = child.stdout.take() { pump(s, true, to.clone()) }
    if let Some(s) = child.stderr.take() { pump(s, false, to) }
    for (is_stdout, text) in from {
        on_out(&text);
        if is_stdout { r.stdout.push_str(&text) }
        r.out.push_str(&text);
    }
    r.code = child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
    r.ok = r.code == 0;
    r
}

// ---------------------------------------------------------------- requests and answers

struct Request { method: String, host: Option<String>, token: Option<String>, content_type: String, url: Option<Url>, body: Body }
/// Where the body starts and how long it says it is.
struct Body { start: Vec<u8>, length: usize, chunked: bool }

/// A connection's request line and headers, or None when it closed or sent something else.
fn read_head(s: &mut TcpStream) -> Option<Request> {
    let (mut data, mut buf) = (Vec::new(), [0u8; 8192]);
    let end = loop {
        if let Some(i) = data.windows(4).position(|w| w == b"\r\n\r\n") { break i + 4 }
        if data.len() > HEAD_LIMIT { return None }
        match s.read(&mut buf) { Ok(n) if n > 0 => data.extend_from_slice(&buf[..n]), _ => return None }
    };
    let start = data.split_off(end);
    let mut headers = [httparse::EMPTY_HEADER; 100];
    let mut req = httparse::Request::new(&mut headers);
    req.parse(&data).ok()?;
    let header = |name: &str| req.headers.iter().find(|h| h.name.eq_ignore_ascii_case(name)).map(|h| String::from_utf8_lossy(h.value).into_owned());
    Some(Request {
        method: req.method?.into(), host: header("host"), token: header("x-hashstack-token"), content_type: header("content-type").unwrap_or_default(),
        url: Url::parse("http://127.0.0.1").ok().and_then(|b| b.join(req.path?).ok()),
        body: Body { start, length: header("content-length").and_then(|l| l.trim().parse().ok()).unwrap_or(0), chunked: header("transfer-encoding").is_some_and(|t| t.eq_ignore_ascii_case("chunked")) },
    })
}

/// The whole body, or None when it is too long or cut short.
fn read_body(s: &mut TcpStream, b: &Body) -> Option<String> {
    let mut data = b.start.clone();
    let mut more = |data: &mut Vec<u8>| { let mut buf = [0u8; 8192]; match s.read(&mut buf) { Ok(n) if n > 0 => { data.extend_from_slice(&buf[..n]); Some(()) } _ => None } };
    // Text is measured in characters, at most four bytes each.
    let most = BODY_LIMIT * 4;
    let body = if b.chunked {
        let (mut body, mut at) = (Vec::new(), 0);
        loop {
            let line = loop { match data[at..].windows(2).position(|w| w == b"\r\n") { Some(i) => break at + i, None => more(&mut data)? } };
            let size = std::str::from_utf8(&data[at..line]).ok().and_then(|l| usize::from_str_radix(l.split(';').next()?.trim(), 16).ok())?;
            if size == 0 { break body }
            if body.len().checked_add(size)? > most { return None }
            let (from, to) = (line + 2, line + 2 + size);
            while data.len() < to + 2 { more(&mut data)? }
            body.extend_from_slice(&data[from..to]);
            at = to + 2;
        }
    } else {
        if b.length > most { return None }
        while data.len() < b.length { more(&mut data)? }
        data.truncate(b.length);
        data
    };
    Some(fs::text_of(body)).filter(|t| js::len(t) <= BODY_LIMIT)
}

/// An answer sent whole. One sent as it comes is `Server::act`.
struct Answer { status: u16, body: String, kind: &'static str }
fn say(status: u16, body: &str) -> Answer { Answer { status, body: body.into(), kind: TEXT } }
fn data(body: String) -> Answer { Answer { status: 200, body, kind: JSON } }
fn reason(status: u16) -> &'static str {
    match status { 200 => "OK", 400 => "Bad Request", 403 => "Forbidden", 404 => "Not Found", 409 => "Conflict", 415 => "Unsupported Media Type", 421 => "Misdirected Request", _ => "Internal Server Error" }
}
fn head(status: u16, kind: &str, rest: &str) -> String { format!("HTTP/1.1 {status} {}\r\n{SECURITY_HEADERS}content-type: {kind}\r\nconnection: close\r\n{rest}\r\n", reason(status)) }

/// Says goodbye: what the client still sends is read and dropped, so closing doesn't cut our answer off.
fn close(mut s: TcpStream) {
    let _ = s.shutdown(Shutdown::Write);
    let _ = s.set_read_timeout(Some(Duration::from_millis(500)));
    let (mut buf, mut left) = ([0u8; 8192], 4 * 1024 * 1024usize);
    while let Ok(n) = s.read(&mut buf) { if n == 0 || left < n { break } left -= n; }
}

/// JSON with every object's keys sorted, so one body hashes the same however its keys were ordered.
fn canonical(v: &Json) -> String {
    match v {
        Json::Arr(l) => format!("[{}]", l.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Json::Obj(o) => {
            let mut keys: Vec<String> = o.keys().cloned().collect();
            js::sort(&mut keys);
            format!("{{{}}}", keys.iter().map(|k| format!("{}:{}", quote(k), o.get(k).map_or(String::new(), canonical))).collect::<Vec<_>>().join(","))
        }
        _ => v.compact(),
    }
}

fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0 }

// ---------------------------------------------------------------- the server

/// `previewed`: the bodies whose preview succeeded in this session, by hash,
/// never the body itself, which may hold a pasted value; each unlocks one run.
#[derive(Default)]
struct Slot { busy: bool, previewed: HashSet<String> }
struct Server { token: String, host: String, slot: Mutex<Slot>, request_log: Option<String> }
/// Frees the slot however the action ends.
struct Busy<'a>(&'a Server);
impl Drop for Busy<'_> { fn drop(&mut self) { self.0.slot().busy = false } }

impl Server {
    fn slot(&self) -> std::sync::MutexGuard<'_, Slot> { self.slot.lock().unwrap_or_else(|e| e.into_inner()) }

    fn serve(&self, mut s: TcpStream) {
        let _ = s.set_read_timeout(Some(IDLE));
        let _ = s.set_nodelay(true);
        let Some(req) = read_head(&mut s) else { return };
        if let Some(a) = self.answer(&mut s, &req) {
            let _ = s.write_all(format!("{}{}", head(a.status, a.kind, &format!("content-length: {}\r\n", a.body.len())), a.body).as_bytes());
        }
        close(s);
    }

    /// None: it was answered already, as it came.
    fn answer(&self, s: &mut TcpStream, req: &Request) -> Option<Answer> {
        if req.host.as_ref() != Some(&self.host) { return Some(say(421, "wrong host\n")) }
        let Some(url) = &req.url else { return Some(say(400, "bad request\n")) };
        let (path, get) = (url.path(), req.method == "GET");
        if let Some((_, file, kind)) = PAGE.iter().find(|(p, ..)| get && *p == path) {
            // The page built into this program: it and the server are one version.
            return Some(Root(None).read(&format!("src/ui/{file}")).map_or_else(|_| say(404, "not found\n"), |body| Answer { status: 200, body, kind }));
        }
        if !path.starts_with("/api/") { return Some(say(404, "not found\n")) }
        if !req.token.as_ref().is_some_and(|t| same(t, &self.token)) { return Some(say(403, "missing or wrong token\n")) }
        if get { return Some(read_route(path, url)) }
        if req.method == "POST" && (path == "/api/action" || path == "/api/preview") { return self.act(s, req, path) }
        Some(say(404, "not found\n"))
    }

    fn act(&self, s: &mut TcpStream, req: &Request, path: &str) -> Option<Answer> {
        let bad = |why: &str| Some(say(400, &format!("{why}\n")));
        if !req.content_type.starts_with("application/json") { return Some(say(415, "expected JSON\n")) }
        // Never why it didn't parse: that would quote the body, which may hold a pasted value.
        let Some(Json::Obj(body)) = read_body(s, &req.body).and_then(|t| json::parse(&t)) else { return bad("bad request") };
        if let Some(log) = &self.request_log { let _ = fs::append(log, &format!("{}\n", Json::from(obj! { "path" => path, "body" => &body }).compact())); }
        // Nothing runs until the body's shape passes; what its names mean is the command line's dry run to check.
        let Some(action) = body.str("action").and_then(action_of) else { return bad("unknown action") };
        let (args, preview) = match (action.args(&body), action.preview(&body)) { (Ok(a), Ok(p)) => (a, p), (Err(why), _) | (_, Err(why)) => return bad(&why) };
        let hash = js::sha256(canonical(&Json::from(&body)).as_bytes());
        const BUSY: &str = "another action is running\n";
        if path == "/api/preview" {
            // Read-only. Not while an action writes.
            if self.slot().busy { return Some(say(409, BUSY)) }
            let r = run_cli(&preview, action.input(&body), &mut |_| {});
            if r.ok { self.slot().previewed.insert(hash); }
            // The command line's refusal is the answer here; its errors name only a path, never the content.
            return Some(if r.ok { data(r.stdout) } else { say(400, &r.out) });
        }
        {
            let mut slot = self.slot();
            // Every write shows its steps first: an action runs only once its preview has, for this same body.
            if !slot.previewed.contains(&hash) { return Some(say(409, "preview this action first\n")) }
            // One at a time: the skills lockfile and rule files are not safe to write concurrently.
            if slot.busy { return Some(say(409, BUSY)) }
            slot.previewed.remove(&hash);
            slot.busy = true;
        }
        let busy = Busy(self);
        // A reader that went away doesn't stop the action.
        let _ = s.write_all(head(200, "application/x-ndjson", "transfer-encoding: chunked\r\n").as_bytes());
        let mut line = |v: Obj| { let text = format!("{}\n", Json::from(v).compact()); let _ = s.write_all(format!("{:x}\r\n{text}\r\n", text.len()).as_bytes()); };
        line(obj! { "command" => format!("hashstack {}", action.shown(&body).unwrap_or_else(|| args.join(" "))) });
        let r = run_cli(&args, action.input(&body), &mut |text| line(obj! { "out" => text }));
        // Free before the last line: a client that reads it may ask for the next action at once.
        drop(busy);
        line(obj! { "exit" => r.code });
        let _ = s.write_all(b"0\r\n\r\n");
        None
    }
}

/// The command line's answer as it is, or a fixed sentence: what it prints on failure can quote a file it couldn't read.
fn ask(args: &[&str], status: u16, why: &str) -> Answer {
    let r = run_cli(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>(), None, &mut |_| {});
    if r.ok { data(r.stdout) } else { say(status, why) }
}

/// Everything the page reads: each is one read-only command, its values checked first.
fn read_route(path: &str, url: &Url) -> Answer {
    let q = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());
    match path {
        "/api/state" => ask(&["status", "--json"], 500, "couldn't read hashstack's state\n"),
        "/api/plugins" => ask(&["plugin", "list", "--json"], 500, "couldn't list plugins\n"),
        "/api/backups" => ask(&["backup", "list", "--json"], 500, "couldn't list backups\n"),
        "/api/agents" => ask(&["agents", "--json"], 500, "couldn't list agents\n"),
        // Asks a remote whether hashstack itself is newer: the page asks only on a press (D22).
        "/api/update-check" => ask(&["update", "--check", "--json"], 500, "couldn't check for updates\n"),
        "/api/health" => ask(&["health", "--json"], 500, "couldn't check health\n"),
        "/api/upstream" | "/api/compare" => offered_route(path, q),
        "/api/skills" => {
            // Only these four reach the command line, as its own flags; it does every match and sort (D37).
            let mut args = vec!["skills".to_string(), "--json".into()];
            for f in ["search", "sort", "state", "scope"] { if let Some(v) = q(f).filter(|v| !v.is_empty()) { args.extend([format!("--{f}"), v]) } }
            let r = run_cli(&args, None, &mut |_| {});
            if !r.ok { return if args.len() > 2 { say(400, "unknown filter value\n") } else { say(500, "couldn't list skills\n") } }
            json::parse(&r.stdout).map_or_else(|| say(400, "bad request\n"), |list| data(Json::from(obj! { "skills" => list }).compact()))
        }
        "/api/deploy" => match q("name").filter(|n| pat::deploy_name(n)) {
            Some(n) => ask(&["deploy", "show", &n, "--json"], 404, "no such deploy target\n"),
            None => say(400, "unknown deploy target\n"),
        },
        // SKILL.md travels as a JSON string, never as HTML.
        "/api/skill" => {
            let which = match (q("id"), q("ref")) { (Some(id), None) if pat::disabled_id(&id) => Some(id), (None, Some(r)) if r.contains(':') && is_ref(&r) => Some(r), _ => None };
            which.map_or_else(|| say(400, "unknown skill\n"), |w| ask(&["skills", "show", &w, "--json"], 404, "no such skill\n"))
        }
        "/api/rules" => match q("which").filter(|w| w == "core" || w == "personal") {
            Some(w) => ask(&["rules", "show", &w, "--json"], 500, "couldn't read the rules\n"),
            None => say(400, "unknown rules\n"),
        },
        "/api/profile" => match q("name").filter(|n| pat::profile_name(n)) {
            Some(n) => ask(&["profile", "show", &n, "--json"], 404, "couldn't read that profile\n"),
            None => say(400, "unknown profile\n"),
        },
        _ => say(404, "not found\n"),
    }
}

/// A source's listing and a category's comparison take ids only, checked against `status --json` first.
fn offered_route(path: &str, q: impl Fn(&str) -> Option<String>) -> Answer {
    let r = run_cli(&["status".into(), "--json".into()], None, &mut |_| {});
    let Some(state) = json::parse(&r.out).filter(|_| r.ok) else { return say(400, "bad request\n") };
    let list = |v: Option<&Json>| v.and_then(Json::as_arr).unwrap_or_default().to_vec();
    let id = |v: &Json| v.get("id").and_then(Json::as_str).unwrap_or("").to_string();
    let categories = list(state.get("stack").and_then(|s| s.get("categories")));
    if path == "/api/upstream" {
        let sources = categories.iter().flat_map(|c| list(c.get("sources"))).chain(list(state.get("connectors")).into_iter().filter_map(|c| c.get("source").cloned()));
        let sources: Vec<Json> = sources.collect();
        let found = q("source").filter(|s| sources.iter().any(|x| id(x) == *s && x.get("repo").and_then(Json::as_str).is_some_and(|r| !r.is_empty())));
        return found.map_or_else(|| say(400, "unknown source\n"), |s| ask(&["sources", &s, "--all", "--json"], 500, "couldn't list that source\n"));
    }
    let presets: Vec<String> = q("presets").unwrap_or_default().split(',').filter(|p| !p.is_empty()).map(String::from).collect();
    let wanted = q("category").unwrap_or_default();
    let known = categories.iter().find(|c| id(c) == wanted).filter(|c| c.get("comingSoon").and_then(Json::as_bool) != Some(true)).is_some_and(|c| { let have = list(c.get("presets")); presets.iter().all(|p| have.iter().any(|x| id(x) == *p)) });
    if !known { return say(400, "unknown category or preset\n") }
    let args: Vec<&str> = ["compare", &wanted].into_iter().chain(presets.iter().map(String::as_str)).chain(["--json"]).collect();
    ask(&args, 500, "couldn't compare those presets\n")
}

fn base64url(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    bytes.chunks(3).flat_map(|c| { let n = c.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - c.len())); (0..=c.len()).map(move |i| ABC[(n >> (18 - 6 * i) & 63) as usize] as char) }).collect()
}

/// Serves until the process ends; `exit_with_stdin`: until stdin closes too.
pub fn start(port: u16, open: bool, exit_with_stdin: bool, request_log: Option<&str>) -> R<()> {
    let mut random = [0u8; 24];
    if getrandom::fill(&mut random).is_err() { bail!("the system gave no random bytes for the panel's token") }
    let token = base64url(&random);
    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| {
        let (code, words) = if e.kind() == std::io::ErrorKind::AddrInUse { ("EADDRINUSE", "address already in use") } else { named(&e) };
        format!("listen {code}: {words} 127.0.0.1:{port}")
    })?;
    let port = listener.local_addr().map_or(port, |a| a.port());
    // The token rides in the fragment, which browsers never send to the server or in a Referer.
    let url = format!("http://127.0.0.1:{port}/#t={token}");
    out!("hashstack ui: {url}\nCtrl+C to stop.");
    if open { open_in_browser(&url) }
    // The pipe closes however the owner dies (quit, kill, crash), so the server can't outlive it.
    if exit_with_stdin { thread::spawn(|| { let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink()); std::process::exit(0) }); }
    let server = Arc::new(Server { token, host: format!("127.0.0.1:{port}"), slot: Mutex::default(), request_log: request_log.map(String::from) });
    for s in listener.incoming().flatten() {
        let server = server.clone();
        thread::spawn(move || server.serve(s));
    }
    Ok(())
}

fn open_in_browser(url: &str) {
    // Windows has no opener binary; rundll32 hands the URL to the default browser without a shell.
    let (cmd, first) = if cfg!(target_os = "macos") { ("open", None) } else if WIN { ("rundll32", Some("url.dll,FileProtocolHandler")) } else { ("xdg-open", None) };
    let mut c = Command::new(cmd);
    c.args(first).arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut c, 0);
    let _ = c.spawn();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_read_as_nodes_base64url() {
        assert_eq!([base64url(b"\xff\xfe\xfd"), base64url(b"ab"), base64url(b"a")], ["__79", "YWI", "YQ"]);
    }
    #[test]
    fn one_body_hashes_the_same_however_its_keys_are_ordered() {
        let a = json::parse(r#"{"b":[{"y":1,"x":null}],"a":"z"}"#).unwrap();
        assert_eq!(canonical(&a), r#"{"a":"z","b":[{"x":null,"y":1}]}"#);
    }
}
