//! hashstack desktop (Tauri): a window around `hashstack ui`, on the system
//! web view.
//!
//! The page and its server are the same ones the CLI serves; this only gives
//! them a window. The server runs under the system Node, is started with
//! `--no-open`, and exits when the app does, even if the app is killed. The
//! page gets no Tauri capabilities, may only show the local panel, and sends
//! https links to the system browser.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

type Server = Arc<Mutex<Option<Child>>>;

/// HASHSTACK_CLI points at an installed package's dist/cli.js; otherwise use this checkout.
fn cli_path() -> PathBuf {
    std::env::var_os("HASHSTACK_CLI")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../src/cli.ts"))
}

/// The URL `hashstack ui` prints once it is listening, if this line is it.
fn panel_url(line: &str) -> Option<Url> {
    let rest = line.split("hashstack ui: ").nth(1)?;
    let url = Url::parse(rest.split_whitespace().next()?).ok()?;
    (url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.fragment().is_some_and(|f| f.starts_with("t=")))
        .then_some(url)
}

fn start_server(server: &Server) -> Result<Url, String> {
    let cli = cli_path();
    let node = std::env::var("HASHSTACK_NODE").unwrap_or_else(|_| "node".into());
    if !cli.exists() {
        return Err(format!("hashstack CLI not found at {}. Set HASHSTACK_CLI.", cli.display()));
    }
    let mut child = Command::new(&node)
        .arg("--no-warnings")
        .arg(&cli)
        .args(["ui", "--no-open", "--exit-with-stdin"])
        // Held open for the app's life and never written: the OS closes it when
        // this process dies, however it dies, and the server exits with it.
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not run {node}: {e}. Install Node 23.6+ or set HASHSTACK_NODE."))?;

    let (tx, rx) = mpsc::channel::<String>();
    let stdout = child.stdout.take().expect("piped");
    let mut stderr = child.stderr.take().expect("piped");
    let out_tx = tx.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let _ = out_tx.send(line);
        }
    });
    std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        let _ = tx.send(s);
    });
    *server.lock().unwrap() = Some(child);

    let mut seen = String::new();
    loop {
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(line) => {
                if let Some(url) = panel_url(&line) {
                    return Ok(url);
                }
                seen.push_str(&line);
                seen.push('\n');
            }
            Err(mpsc::RecvTimeoutError::Timeout) => return Err(format!("hashstack ui did not start:\n{seen}")),
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err(format!("hashstack ui exited:\n{seen}")),
        }
    }
}

fn stop_server(server: &Server) {
    if let Some(mut child) = server.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Credit links and anything else off the panel go to the system browser.
fn send_out(url: &Url) {
    if url.scheme() == "https" {
        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
    }
}

fn main() {
    let server: Server = Arc::default();
    let setup_server = server.clone();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            match start_server(&setup_server) {
                Ok(url) => {
                    let origin = url.origin();
                    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                        .title("hashstack")
                        .inner_size(1280., 860.)
                        .min_inner_size(380., 400.)
                        .on_navigation(move |target| {
                            let ok = target.origin() == origin;
                            if !ok {
                                send_out(target);
                            }
                            ok
                        })
                        .on_new_window(|target, _| {
                            send_out(&target);
                            NewWindowResponse::Deny
                        })
                        .build()?;
                }
                Err(message) => {
                    stop_server(&setup_server);
                    let handle = app.handle().clone();
                    app.dialog()
                        .message(message)
                        .title("hashstack")
                        .kind(MessageDialogKind::Error)
                        .show(move |_| handle.exit(1));
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not start the window");
    app.run(move |handle, event| match event {
        RunEvent::ExitRequested { .. } | RunEvent::Exit => stop_server(&server),
        RunEvent::WindowEvent { event: tauri::WindowEvent::Destroyed, .. } if handle.webview_windows().is_empty() => {
            stop_server(&server)
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::panel_url;

    #[test]
    fn only_the_loopback_panel_line_is_taken() {
        let url = panel_url("hashstack ui: http://127.0.0.1:41234/#t=abc-DEF_1 (Ctrl+C to stop)").unwrap();
        assert_eq!(url.as_str(), "http://127.0.0.1:41234/#t=abc-DEF_1");
        assert!(panel_url("hashstack ui: http://evil.example:80/#t=x").is_none());
        assert!(panel_url("hashstack ui: http://127.0.0.1:41234/").is_none());
        assert!(panel_url("listening").is_none());
    }
}
