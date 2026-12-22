//! Files the way `node:fs` reads and writes them: paths and text as strings
//! (bytes that aren't UTF-8 become the replacement character), folders
//! listed in byte order, and errors in Node's words, which hashstack shows.

use std::fs;
use std::io::{self, Read};
use std::path::Path;

use crate::path::{dirname, WIN};

/// Why something couldn't be done, in words; `code` is the system's (`EXDEV`), when it came from there.
#[derive(Clone, Debug, PartialEq)]
pub struct Error { pub code: &'static str, pub msg: String }
pub type R<T> = Result<T, Error>;
impl From<String> for Error { fn from(msg: String) -> Self { Error { code: "", msg } } }
impl From<&str> for Error { fn from(msg: &str) -> Self { msg.to_string().into() } }
impl std::fmt::Display for Error { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str(&self.msg) } }
/// `throw new Error(…)`.
#[macro_export]
macro_rules! bail { ($($t:tt)*) => { return Err(format!($($t)*).into()) } }

/// Ends the command with `e` from inside a read whose callers have no error to give (the inventory's rows): it unwinds to `caught`, releasing locks on the way.
pub fn throw(e: Error) -> ! { std::panic::resume_unwind(Box::new(e)) }
/// Runs `f`, with what it throws as its error.
pub fn caught<T>(f: impl FnOnce() -> R<T>) -> R<T> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or_else(|p| match p.downcast::<Error>() { Ok(e) => Err(*e), Err(p) => std::panic::resume_unwind(p) })
}

/// A system error's code and libuv's words for it.
pub fn named(e: &io::Error) -> (&'static str, &'static str) {
    use io::ErrorKind as K;
    #[cfg(unix)]
    match e.raw_os_error() {
        Some(libc::ELOOP) => return ("ELOOP", "too many symbolic links encountered"),
        Some(libc::EPERM) => return ("EPERM", "operation not permitted"),
        Some(libc::ENAMETOOLONG) => return ("ENAMETOOLONG", "name too long"),
        Some(libc::EMFILE) => return ("EMFILE", "too many open files"),
        Some(libc::EIO) => return ("EIO", "i/o error"),
        Some(libc::E2BIG) => return ("E2BIG", "argument list too long"),
        Some(libc::ENOEXEC) => return ("ENOEXEC", "exec format error"),
        _ => {}
    }
    match e.kind() {
        K::NotFound => ("ENOENT", "no such file or directory"),
        K::PermissionDenied if WIN => ("EPERM", "operation not permitted"),
        K::PermissionDenied => ("EACCES", "permission denied"),
        K::AlreadyExists => ("EEXIST", "file already exists"),
        K::NotADirectory => ("ENOTDIR", "not a directory"),
        K::IsADirectory => ("EISDIR", "illegal operation on a directory"),
        K::DirectoryNotEmpty => ("ENOTEMPTY", "directory not empty"),
        K::CrossesDevices => ("EXDEV", "cross-device link not permitted"),
        K::StorageFull => ("ENOSPC", "no space left on device"),
        K::ReadOnlyFilesystem => ("EROFS", "read-only file system"),
        K::ResourceBusy => ("EBUSY", "resource busy or locked"),
        K::InvalidInput => ("EINVAL", "invalid argument"),
        K::ExecutableFileBusy => ("ETXTBSY", "text file is busy"),
        _ => ("UNKNOWN", "unknown error"),
    }
}

fn err(e: &io::Error, call: &str, p: &str) -> Error {
    let (code, words) = named(e);
    let at = if p.is_empty() { String::new() } else { format!(" '{p}'") };
    Error { code, msg: format!("{code}: {words}, {call}{at}") }
}
trait Says<T> { fn says(self, call: &str, p: &str) -> R<T>; }
impl<T> Says<T> for io::Result<T> { fn says(self, call: &str, p: &str) -> R<T> { self.map_err(|e| err(&e, call, p)) } }

pub fn text_of(bytes: Vec<u8>) -> String { String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()) }

pub fn exists(p: &str) -> bool { fs::metadata(p).is_ok() }
/// Whether there is an entry at all, a link that leads nowhere included.
pub fn lexists(p: &str) -> bool { fs::symlink_metadata(p).is_ok() }
pub fn is_link(p: &str) -> bool { fs::symlink_metadata(p).is_ok_and(|m| m.is_symlink()) }
/// A folder itself, not a link to one.
pub fn is_real_dir(p: &str) -> bool { fs::symlink_metadata(p).is_ok_and(|m| m.is_dir()) }
pub fn is_dir(p: &str) -> bool { fs::metadata(p).is_ok_and(|m| m.is_dir()) }
pub fn is_file(p: &str) -> bool { fs::metadata(p).is_ok_and(|m| m.is_file()) }
pub fn lstat(p: &str) -> R<fs::Metadata> { fs::symlink_metadata(p).says("lstat", p) }

pub fn read_bytes(p: &str) -> R<Vec<u8>> {
    let mut f = fs::File::open(p).says("open", p)?;
    let mut out = Vec::new();
    f.read_to_end(&mut out).says("read", "")?;
    Ok(out)
}
pub fn read(p: &str) -> R<String> { read_bytes(p).map(text_of) }
/// At most `limit` bytes from the start of a file, and its whole size.
pub fn read_head(p: &str, limit: usize) -> R<(Vec<u8>, usize)> {
    let f = fs::File::open(p).says("open", p)?;
    let size = f.metadata().says("fstat", "")?.len() as usize;
    let mut out = Vec::new();
    f.take(limit.min(size) as u64).read_to_end(&mut out).says("read", "")?;
    Ok((out, size))
}
pub fn read_stdin() -> R<String> {
    let mut out = Vec::new();
    io::stdin().read_to_end(&mut out).says("read", "")?;
    Ok(text_of(out))
}

/// The names in a folder, in the order Node lists them.
pub fn read_dir(p: &str) -> R<Vec<String>> {
    let mut out = entries(p)?;
    out.sort();
    Ok(out.into_iter().map(|n| n.to_string_lossy().into_owned()).collect())
}
/// A folder's names in the order the system gives them, as `cpSync` copies them.
fn entries(p: &str) -> R<Vec<std::ffi::OsString>> { Ok(fs::read_dir(p).says("scandir", p)?.filter_map(|e| e.ok().map(|e| e.file_name())).collect()) }
pub fn read_link(p: &str) -> R<String> { fs::read_link(p).says("readlink", p).map(|t| t.to_string_lossy().into_owned()) }
pub fn real(p: &str) -> R<String> {
    let real = fs::canonicalize(p).says("lstat", p)?.to_string_lossy().into_owned();
    // Windows gives the `\\?\` form, which Node takes off.
    Ok(if WIN { real.strip_prefix("\\\\?\\UNC\\").map(|r| format!("\\\\{r}")).unwrap_or_else(|| real.strip_prefix("\\\\?\\").unwrap_or(&real).into()) } else { real })
}

pub fn mkdirs(p: &str) -> R<()> { fs::create_dir_all(p).says("mkdir", p) }
#[cfg(unix)]
pub fn mkdirs_private(p: &str) -> R<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new().recursive(true).mode(0o700).create(p).says("mkdir", p)
}
#[cfg(not(unix))]
pub fn mkdirs_private(p: &str) -> R<()> { mkdirs(p) }

pub fn write(p: &str, text: &str) -> R<()> { fs::write(p, text).says("open", p) }
/// Writes a file that is created with `mode`; one that exists keeps its own.
pub fn write_mode(p: &str, text: &str, mode: u32) -> R<()> {
    let mut o = fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, mode);
    let _ = mode;
    let mut f = o.open(p).says("open", p)?;
    io::Write::write_all(&mut f, text.as_bytes()).says("write", "")
}
/// The same, for bytes.
pub fn write_bytes(p: &str, bytes: &[u8], mode: u32) -> R<()> {
    write_mode(p, "", mode)?;
    fs::write(p, bytes).says("open", p)
}
/// Makes one new folder only this user can read; false when the name is taken.
pub fn mkdir_new(p: &str) -> R<bool> {
    let mut b = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    match b.create(p) { Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(false), r => r.says("mkdir", p).map(|()| true) }
}
/// Creates a file that mustn't exist yet (`wx`).
pub fn create_new(p: &str, text: &str) -> R<()> {
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(p).says("open", p)?;
    io::Write::write_all(&mut f, text.as_bytes()).says("write", "")
}
pub fn append(p: &str, text: &str) -> R<()> {
    let mut f = fs::OpenOptions::new().append(true).create(true).open(p).says("open", p)?;
    io::Write::write_all(&mut f, text.as_bytes()).says("write", "")
}
#[cfg(unix)]
pub fn mode(p: &str) -> Option<u32> { std::os::unix::fs::PermissionsExt::mode(&fs::metadata(p).ok()?.permissions()).into() }
#[cfg(not(unix))]
pub fn mode(_: &str) -> Option<u32> { None }
#[cfg(unix)]
pub fn chmod(p: &str, mode: u32) -> R<()> { fs::set_permissions(p, std::os::unix::fs::PermissionsExt::from_mode(mode)).says("chmod", p) }
#[cfg(not(unix))]
pub fn chmod(_: &str, _: u32) -> R<()> { Ok(()) }

pub fn rename(from: &str, to: &str) -> R<()> {
    fs::rename(from, to).map_err(|e| { let (code, words) = named(&e); Error { code, msg: format!("{code}: {words}, rename '{from}' -> '{to}'") } })
}
pub fn unlink(p: &str) -> R<()> { remove_link(p).says("unlink", p) }
#[cfg(unix)]
fn remove_link(p: &str) -> io::Result<()> { fs::remove_file(p) }
/// A link to a folder is removed as a folder on Windows.
#[cfg(not(unix))]
fn remove_link(p: &str) -> io::Result<()> { fs::remove_file(p).or_else(|_| fs::remove_dir(p)) }

/// `rmSync(p, { recursive: true })`: a file, a link (never what it leads to) or a whole folder.
pub fn rm(p: &str) -> R<()> { if lstat(p)?.is_dir() { fs::remove_dir_all(p).says("rm", p) } else { unlink(p) } }
/// The same, and nothing when it isn't there (`force`).
pub fn rm_force(p: &str) -> R<()> { if lexists(p) { rm(p) } else { Ok(()) } }

#[cfg(unix)]
pub fn symlink(target: &str, p: &str) -> R<()> { link_said(std::os::unix::fs::symlink(target, p), target, p) }
#[cfg(not(unix))]
pub fn symlink(target: &str, p: &str) -> R<()> {
    let to = crate::path::resolve(&[&dirname(p), target]);
    link_said(if is_dir(&to) { std::os::windows::fs::symlink_dir(target, p) } else { std::os::windows::fs::symlink_file(target, p) }, target, p)
}
fn link_said(r: io::Result<()>, target: &str, p: &str) -> R<()> {
    r.map_err(|e| { let (code, words) = named(&e); Error { code, msg: format!("{code}: {words}, symlink '{target}' -> '{p}'") } })
}

/// Copies a file, link or folder over what is there, links as links with their target as written. `times`: keep when each was changed.
pub fn copy(from: &str, to: &str, times: bool) -> R<()> {
    let st = lstat(from)?;
    if st.is_symlink() {
        if lexists(to) { unlink(to)? }
        return symlink(&read_link(from)?, to);
    }
    if st.is_dir() {
        if !is_dir(to) { mkdirs(to)? }
        for name in entries(from)? { let name = name.to_string_lossy(); copy(&crate::join!(from, name), &crate::join!(to, name), times)? }
        return fs::set_permissions(to, st.permissions()).says("chmod", to);
    }
    if !st.is_file() { bail!("cannot copy {from}: it isn't a file, a folder or a link") }
    if lexists(to) { unlink(to)? }
    fs::copy(from, to).says("copyfile", from)?;
    if times && let (Ok(a), Ok(m)) = (st.accessed(), st.modified()) {
        let _ = fs::File::options().write(true).open(to).and_then(|f| f.set_times(fs::FileTimes::new().set_accessed(a).set_modified(m)));
    }
    Ok(())
}

/// Whether this user may run the file.
#[cfg(unix)]
pub fn runnable(p: &str) -> bool {
    let Ok(c) = std::ffi::CString::new(p) else { return false };
    // SAFETY: `c` is a NUL-terminated path that outlives the call.
    Path::new(p).is_file() && unsafe { libc::access(c.as_ptr(), libc::X_OK) } == 0
}
#[cfg(not(unix))]
pub fn runnable(p: &str) -> bool { Path::new(p).is_file() }

pub fn mkdirs_for(p: &str) -> R<()> { mkdirs(&dirname(p)) }
