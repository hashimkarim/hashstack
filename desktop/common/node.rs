//! Finding Node the way a terminal would, from an app a desktop launcher
//! started. Launchers hand apps a minimal PATH without nvm, fnm or Homebrew,
//! so after the app's own PATH this asks the user's login shell for its PATH.
//! That PATH is also passed to the server, so the CLI's `npx` resolves too.
//! Shared by both desktop apps (each includes it with `#[path]`).
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The oldest Node the CLI declares (package.json `engines`).
pub const MIN: (u32, u32) = (22, 20);

#[derive(Clone, Debug)]
pub struct Node {
    pub bin: PathBuf,
    /// The PATH to give the server, when it differs from the app's own.
    pub path: Option<OsString>,
}

/// A command for a console program that opens no console window. Windows
/// gives a windowed app's console children a window of their own otherwise.
pub fn command(bin: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// An executable named `name` in a PATH-style list, the way a shell picks it.
pub fn which(name: &str, path: &OsString) -> Option<PathBuf> {
    let names: Vec<String> = if cfg!(windows) { vec![format!("{name}.exe"), format!("{name}.cmd")] } else { vec![name.into()] };
    std::env::split_paths(path).flat_map(|dir| names.iter().map(move |n| dir.join(n))).find(|p| is_executable(p))
}

#[cfg(unix)]
fn is_executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable(p: &Path) -> bool {
    p.is_file()
}

/// The PATH an interactive login shell ends up with (where nvm and friends
/// add themselves), or None if the shell can't be asked within a few seconds.
#[cfg(unix)]
fn login_shell_path() -> Option<OsString> {
    use std::time::{Duration, Instant};
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into());
    let mut child = Command::new(shell)
        .args(["-ilc", r#"printf '\n__HS_PATH__%s__HS_PATH__\n' "$PATH""#])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    while child.try_wait().ok()?.is_none() {
        if start.elapsed() > Duration::from_secs(5) {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let out = child.wait_with_output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let path = text.split("__HS_PATH__").nth(1)?;
    (!path.is_empty()).then(|| path.into())
}

#[cfg(not(unix))]
fn login_shell_path() -> Option<OsString> {
    None
}

/// `v24.1.0` → (24, 1).
pub fn parse_version(s: &str) -> Option<(u32, u32)> {
    let mut it = s.trim().trim_start_matches('v').split('.');
    Some((it.next()?.parse().ok()?, it.next()?.parse().ok()?))
}

fn version(bin: &Path, path: Option<&OsString>) -> Option<String> {
    let mut cmd = command(bin);
    cmd.arg("--version").stdin(Stdio::null()).stderr(Stdio::null());
    if let Some(p) = path {
        cmd.env("PATH", p);
    }
    let out = cmd.output().ok()?;
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn new_enough(v: &Option<String>) -> bool {
    v.as_deref().and_then(parse_version).is_some_and(|v| v >= MIN)
}

/// HASHSTACK_NODE if set; else the first new-enough `node` on the app's PATH,
/// then on the login shell's. A distro's older Node on the app's PATH must not
/// hide the newer one nvm or Homebrew puts on the shell's.
pub fn find() -> Result<Node, String> {
    let need = format!("hashstack needs Node.js {}.{} or newer", MIN.0, MIN.1);
    if let Some(bin) = std::env::var_os("HASHSTACK_NODE").map(PathBuf::from) {
        let v = version(&bin, None);
        return if new_enough(&v) {
            Ok(Node { bin, path: None })
        } else {
            Err(format!("{need}; HASHSTACK_NODE ({}) is {}.", bin.display(), v.filter(|v| !v.is_empty()).unwrap_or("not a working Node".into())))
        };
    }
    let mut tried: Vec<String> = Vec::new();
    let own = std::env::var_os("PATH").unwrap_or_default();
    if let Some(bin) = which("node", &own) {
        let v = version(&bin, None);
        if new_enough(&v) {
            return Ok(Node { bin, path: None });
        }
        tried.push(format!("{} is {}", bin.display(), v.unwrap_or_default()));
    }
    if let Some(shell) = login_shell_path()
        && let Some(bin) = which("node", &shell)
    {
        let v = version(&bin, Some(&shell));
        if new_enough(&v) {
            return Ok(Node { bin, path: Some(shell) });
        }
        tried.push(format!("{} is {}", bin.display(), v.unwrap_or_default()));
    }
    tried.dedup();
    Err(if tried.is_empty() {
        format!("{need}, and none was found on your PATH or your login shell's PATH. Install it from nodejs.org, or set HASHSTACK_NODE to its path.")
    } else {
        format!("{need}; {}. Install a newer one, or set HASHSTACK_NODE to its path.", tried.join(", and "))
    })
}

/// The PATH for a command line that finds Node itself, and only when it needs
/// it: the login shell's when the app's own has no new-enough `node`, as that
/// is where a launcher's PATH falls short (`claude` is missing from it too).
#[allow(dead_code)] // the native app only
pub fn shell_path() -> Option<OsString> {
    if std::env::var_os("HASHSTACK_NODE").is_some() {
        return None;
    }
    let own = std::env::var_os("PATH").unwrap_or_default();
    if which("node", &own).is_some_and(|bin| new_enough(&version(&bin, None))) {
        return None;
    }
    login_shell_path()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_numbers() {
        assert_eq!(parse_version("v22.20.0\n"), Some((22, 20)));
        assert!(parse_version("v23.0.0").unwrap() >= MIN);
        assert!(parse_version("v22.9.9").unwrap() < MIN, "22.9 is older than 22.20, not newer");
        assert!(parse_version("v100.0.0").unwrap() >= MIN);
        assert_eq!(parse_version("garbage"), None);
    }

    #[test]
    fn which_finds_only_executables_in_order() {
        let a = std::env::temp_dir().join(format!("hs-which-a-{}", std::process::id()));
        let b = std::env::temp_dir().join(format!("hs-which-b-{}", std::process::id()));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("node"), "").unwrap(); // not executable: skipped
        std::fs::write(b.join("node"), "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(b.join("node"), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = std::env::join_paths([&a, &b]).unwrap();
        #[cfg(unix)]
        assert_eq!(which("node", &path), Some(b.join("node")));
        assert_eq!(which("nope", &path), None);
        let _ = std::fs::remove_dir_all(a);
        let _ = std::fs::remove_dir_all(b);
    }
}
