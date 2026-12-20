//! The writer lock: one hashstack process at a time changes skills, config or
//! profiles, whichever program it is (src/lock.ts takes the same file). A lock
//! left by a process that died is reported, never taken over silently; one
//! that names no holder yet is busy, since its holder may be writing it.

use std::sync::atomic::{AtomicBool, Ordering};

use crate::fs::{self, R};
use crate::json;
use crate::store::{config_dir, try_json};
use crate::{bail, join, js, obj};

pub fn lock_path(home: &str) -> String { join!(config_dir(home), "writer.lock") }

static TAKEN: AtomicBool = AtomicBool::new(false);
/// Whether this process took the writer lock at some point: it may have changed skills, config or profiles (live.rs stamps then).
pub fn taken() -> bool { TAKEN.load(Ordering::Relaxed) }

#[cfg(unix)]
pub fn alive(pid: f64) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    let ok = unsafe { libc::kill(pid as i32, 0) } == 0;
    ok || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}
#[cfg(windows)]
pub fn alive(pid: f64) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    // SAFETY: the handle is checked before use and closed once.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid as u32);
        if h.is_null() { return GetLastError() == ERROR_ACCESS_DENIED }
        let mut code = 0;
        let ok = GetExitCodeProcess(h, &mut code) != 0 && code == STILL_ACTIVE as u32;
        CloseHandle(h);
        ok
    }
}

/// Holds the lock until it is dropped.
pub struct Held(String);
impl Drop for Held {
    fn drop(&mut self) {
        if try_json(&self.0).is_some_and(|h| h.get("pid").is_some_and(|p| p.is(std::process::id().into()))) { let _ = fs::unlink(&self.0); }
    }
}

/// Takes the lock for `command`; refuses if another process holds it.
pub fn acquire(home: &str, command: &str) -> R<Held> {
    let path = lock_path(home);
    fs::mkdirs(&config_dir(home))?;
    let me = obj! { "pid" => std::process::id() as usize, "command" => command, "startedAt" => js::now() };
    if let Err(e) = fs::create_new(&path, &format!("{}\n", json::Json::from(me).compact())) {
        if e.code != "EEXIST" { return Err(e) }
        // The holder writes its pid just after creating the file, so a lock without one is most likely being written now.
        let Some(h) = try_json(&path) else { bail!("busy: another hashstack is starting to write ({path} names no holder yet). If no hashstack is running, delete {path} and retry.") };
        let word = |key: &str, none: &str| h.get(key).filter(|v| **v != json::Json::Null).map_or(none.into(), |v| v.as_str().map_or_else(|| v.compact(), String::from));
        let who = format!("{} (pid {}, since {})", word("command", "unknown command"), word("pid", "?"), word("startedAt", "?"));
        if h.get("pid").and_then(json::Json::as_num).is_some_and(alive) { bail!("busy: another hashstack is writing: {who}") }
        bail!("a hashstack writer lock was left behind by {who}, which is no longer running. If no hashstack is running, delete {path} and retry.")
    }
    TAKEN.store(true, Ordering::Relaxed);
    Ok(Held(path))
}
