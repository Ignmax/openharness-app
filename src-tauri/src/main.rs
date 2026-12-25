// OpenHarness Mac app: starts the existing Next.js server (`next start`), shows it in a native window and looks after it.
// A Dock app does not get the PATH of zsh, so node and claude are looked up here, never assumed.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{LazyLock, Mutex};
use std::thread::{self, sleep, JoinHandle};
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewWindowBuilder};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl};

const PORT: u16 = 3000;
// shortcut: the app runs the checkout it was built from (the owner' own Mac); bundle the server for other Macs later.
const PROJECT_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
const SEE_LOG: &str = "See ~/Library/Logs/OpenHarness/server.log.";
const PRIVACY_SETTINGS: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

struct Server {
    child: Option<Child>, // None: a server from Terminal is in use, or nothing runs
    quitting: bool,
}
static SERVER: Mutex<Server> = Mutex::new(Server { child: None, quitting: false });

extern "C" {
    fn kill(pid: i32, signal: i32) -> i32; // libc, always linked; a negative pid means the whole process group
}
const SIGKILL: i32 = 9;
const SIGTERM: i32 = 15;

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

// Known install places first (fast, no shell), then a login shell as the last resort.
fn find_bin(name: &str) -> Option<PathBuf> {
    let h = home();
    let dirs = [h.join(".local/bin"), PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin"), h.join(".volta/bin")];
    if let Some(p) = dirs.iter().map(|d| d.join(name)).find(|p| p.is_file()) {
        return Some(p);
    }
    let out = Command::new("/bin/zsh").args(["-lc", &format!("command -v {name}")]).output().ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!s.is_empty() && Path::new(&s).is_file()).then(|| PathBuf::from(s))
}

fn log_file() -> std::io::Result<fs::File> {
    let dir = home().join("Library/Logs/OpenHarness");
    fs::create_dir_all(&dir)?;
    OpenOptions::new().create(true).append(true).open(dir.join("server.log"))
}

fn log(line: &str) {
    if let Ok(mut f) = log_file() {
        let _ = writeln!(f, "[app] {line}");
    }
}

// The production build on disk. Its id is random, and a server only knows the files that were there when it started, so
// only a server that runs exactly this build can answer with this file.
struct Build {
    path: String,
    manifest: Vec<u8>,
}

fn read_build(project: &Path) -> Option<Build> {
    let id = fs::read_to_string(project.join(".next/BUILD_ID")).ok()?;
    let path = format!("/_next/static/{}/_buildManifest.js", id.trim());
    let manifest = fs::read(project.join(format!(".next/static/{}/_buildManifest.js", id.trim()))).ok()?;
    Some(Build { path, manifest })
}

#[derive(Debug, PartialEq)]
enum Who {
    Nobody,
    ThisBuild,
    OtherOpenHarness, // `pnpm dev`, or a server from before the last build
    OtherProgram,
}

fn get(port: u16, path: &str) -> std::io::Result<Vec<u8>> {
    let mut s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(250))?;
    s.set_read_timeout(Some(Duration::from_secs(2)))?;
    s.set_write_timeout(Some(Duration::from_secs(2)))?;
    s.write_all(format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes())?;
    let mut out = Vec::new();
    let _ = s.take(1_000_000).read_to_end(&mut out); // no or half an answer is judged by what did arrive
    Ok(out)
}

fn who_answers(port: u16, build: &Build) -> Who {
    let Ok(answer) = get(port, &build.path) else { return Who::Nobody };
    if answer.starts_with(b"HTTP/1.1 200") && !build.manifest.is_empty() && answer.ends_with(&build.manifest) {
        return Who::ThisBuild;
    }
    let page = String::from_utf8_lossy(&get(port, "/").unwrap_or_default()).to_lowercase();
    if page.contains("realm=\"openharness\"") { Who::OtherOpenHarness } else { Who::OtherProgram }
}

// Starts the server, or uses the one from Terminal when it runs this same build.
fn start_server() -> Result<Build, String> {
    let project = fs::canonicalize(PROJECT_DIR).map_err(|e| format!("Project folder not found: {e}"))?;
    let build = read_build(&project).ok_or_else(|| format!("No production build yet. In Terminal run: cd {} && corepack pnpm build", project.display()))?;
    match who_answers(PORT, &build) {
        Who::Nobody => {}
        Who::ThisBuild => return Ok(build),
        Who::OtherOpenHarness => return Err(format!("An older or development OpenHarness server uses port {PORT}. Quit OpenHarness, stop that server and open OpenHarness again.")),
        Who::OtherProgram => return Err(format!("Another program uses port {PORT}. Quit OpenHarness, stop that program and open OpenHarness again.")),
    }
    let node = find_bin("node").ok_or("Node.js not found (looked in ~/.local/bin, /opt/homebrew/bin, /usr/local/bin and zsh).")?;
    // PATH for the server and for claude: node's folder, claude's folder, then the system.
    let mut path: Vec<String> = vec![node.parent().unwrap().display().to_string()];
    if let Some(c) = find_bin("claude") {
        path.push(c.parent().unwrap().display().to_string());
    }
    path.extend(["/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(String::from));

    let out = log_file().map_err(|e| e.to_string())?;
    let mut server = SERVER.lock().unwrap();
    if server.quitting {
        return Err("OpenHarness is closing.".into());
    }
    let child = Command::new(&node)
        .arg(project.join("node_modules/next/dist/bin/next"))
        .args(["start", "--hostname", "127.0.0.1", "--port", &PORT.to_string()])
        .current_dir(&project)
        .env("PATH", path.join(":"))
        .env("NEXT_TELEMETRY_DISABLED", "1")
        .env("NODE_ENV", "production")
        .env("OPENHARNESS_APP", "1") // src/instrumentation.ts: stop when stdin closes, so also when this app crashes
        .env_remove("OPENHARNESS_DIST")
        .stdin(Stdio::piped())
        .stdout(out.try_clone().map_err(|e| e.to_string())?)
        .stderr(out)
        .process_group(0) // its own group, so claude and its helpers can be stopped together with it
        .spawn()
        .map_err(|e| format!("Could not start the server: {e}"))?;
    server.child = Some(child);
    Ok(build)
}

fn server_alive() -> bool {
    match SERVER.lock().unwrap().child.as_mut() {
        Some(c) => matches!(c.try_wait(), Ok(None)),
        None => TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], PORT)), Duration::from_secs(2)).is_ok(),
    }
}

fn wait_until_ready(build: &Build) -> Result<(), String> {
    let until = Instant::now() + Duration::from_secs(60);
    while Instant::now() < until {
        if !server_alive() {
            return Err(format!("The server stopped while starting. {SEE_LOG}"));
        }
        if who_answers(PORT, build) == Who::ThisBuild {
            return Ok(());
        }
        sleep(Duration::from_millis(25));
    }
    Err(format!("The server did not answer within 60 seconds. {SEE_LOG}"))
}

// SIGTERM to the server and everything it started, SIGKILL only for what hangs. Also after a crash: claude may be left.
fn stop_group(mut child: Child) {
    let group = -(child.id() as i32);
    unsafe { kill(group, SIGTERM) };
    let until = Instant::now() + Duration::from_secs(4);
    while Instant::now() < until {
        let reaped = !matches!(child.try_wait(), Ok(None));
        if reaped && unsafe { kill(group, 0) } != 0 {
            return;
        }
        sleep(Duration::from_millis(50));
    }
    unsafe { kill(group, SIGKILL) };
    let _ = child.wait();
}

fn is_ours(url: &Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(PORT)
}

// A dev server on this Mac, shown in the Preview frame. WebKit asks here for frames too.
fn is_local_preview(url: &Url) -> bool {
    url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")) && url.port_or_known_default() != Some(PORT)
}

fn app_url() -> Url {
    Url::parse(&format!("http://127.0.0.1:{PORT}/")).unwrap()
}

// Other sites open in the normal browser. The thread waits for `open`, so no dead process stays behind.
fn open_outside(url: &Url) {
    if matches!(url.scheme(), "https" | "http" | "mailto") || url.as_str() == PRIVACY_SETTINGS || url.as_str().starts_with("obsidian://open?") {
        let url = url.to_string();
        thread::spawn(move || Command::new("/usr/bin/open").arg(url).status());
    }
}

// The window name for `/?chat=<id>`: the same chat always gets the same window.
fn chat_label(url: &Url) -> Option<String> {
    let id = url.query_pairs().find(|(k, _)| k == "chat")?.1;
    let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).take(80).collect();
    (is_ours(url) && !safe.is_empty()).then(|| format!("chat-{safe}"))
}

// Every window is made here, so they all have the same rules for links. The page itself may not create windows.
fn open_window(app: &AppHandle, label: &str, url: WebviewUrl) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.unminimize();
        return w.set_focus();
    }
    let mut config = app.config().app.windows[0].clone();
    config.label = label.into();
    config.url = url;
    if label != "main" {
        (config.width, config.height, config.min_width, config.min_height) = (520.0, 760.0, Some(380.0), Some(480.0));
    }
    let handle = app.clone();
    WebviewWindowBuilder::from_config(app, &config)?
        .on_navigation(|url| {
            let inside = is_ours(url) || is_local_preview(url) || matches!(url.scheme(), "tauri" | "about");
            if !inside {
                open_outside(url);
            }
            inside
        })
        .on_page_load(|w, page| {
            if is_ours(page.url()) {
                LOADS.lock().unwrap().insert(w.label().into(), matches!(page.event(), PageLoadEvent::Finished));
            }
        })
        .on_new_window(move |url, _| {
            if let Some(label) = chat_label(&url) {
                let app = handle.clone();
                // Not on this thread: WebKit is waiting for the answer below.
                thread::spawn(move || open_window(&app, &label, WebviewUrl::External(url)));
            } else if !is_ours(&url) {
                open_outside(&url);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

// Per window: our address began to load (false) or finished (true). No entry: it never started.
static LOADS: LazyLock<Mutex<HashMap<String, bool>>> = LazyLock::new(Default::default);
static SHOWN: AtomicU32 = AtomicU32::new(0); // how often the app was shown; an older watch stops
const TRIES: u32 = 8;

#[derive(Debug, PartialEq)]
enum Step {
    Done,
    Wait,
    Again,
    GiveUp,
}

// `waited` seconds since the last navigation. A page that started gets long; one that did not gets a little longer each
// time, so a slow answer is not cut off again and again.
fn next_step(loaded: Option<bool>, tries: u32, waited: u64) -> Step {
    match loaded {
        Some(true) => Step::Done,
        _ if waited < if loaded.is_some() { 20 } else { 2 + u64::from(tries) } => Step::Wait,
        _ if tries >= TRIES => Step::GiveUp,
        _ => Step::Again,
    }
}

// A full load, also after a restart: the session of the page lives in the memory of the server.
fn show_app(app: &AppHandle) {
    let shown = SHOWN.fetch_add(1, Ordering::SeqCst) + 1;
    let windows: Vec<String> = app.webview_windows().into_keys().collect();
    for label in &windows {
        LOADS.lock().unwrap().remove(label);
        go(app, label);
    }
    let app = app.clone();
    thread::spawn(move || insist(app, shown, windows));
}

fn go(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let url = w.url().ok().filter(is_ours).unwrap_or_else(app_url);
        if let Err(e) = w.navigate(url) {
            log(&format!("could not open the page: {e}"));
        }
    }
}

// WebKit can drop a navigation without a word, which leaves an empty window. So: again, until the page says it loaded.
fn insist(app: AppHandle, shown: u32, mut waiting: Vec<String>) {
    let (mut tries, mut waited) = (0, 0);
    while !waiting.is_empty() {
        sleep(Duration::from_secs(1));
        waited += 1;
        if SHOWN.load(Ordering::SeqCst) != shown || SERVER.lock().unwrap().quitting || !server_alive() {
            return;
        }
        waiting.retain(|label| app.get_webview_window(label).is_some() && LOADS.lock().unwrap().get(label) != Some(&true));
        let mut again = false;
        waiting.retain(|label| {
            let loaded = LOADS.lock().unwrap().get(label).copied();
            match next_step(loaded, tries, waited) {
                Step::GiveUp => {
                    show_error_in(&app, label, &format!("The page did not load. {SEE_LOG}"));
                    return false;
                }
                Step::Again => {
                    again = true;
                    log(&format!("the page did not load, trying again ({})", tries + 1));
                    go(&app, label);
                }
                _ => {}
            }
            true
        });
        if again {
            (tries, waited) = (tries + 1, 0);
        }
    }
}

fn show_error(app: &AppHandle, msg: &str) {
    show_error_in(app, "main", msg);
}

// In that window, or in any when it is gone.
fn show_error_in(app: &AppHandle, label: &str, msg: &str) {
    log(msg);
    let windows = app.webview_windows();
    if let Some(w) = windows.get(label).or_else(|| windows.values().next()) {
        let mut url = Url::parse("tauri://localhost/index.html").unwrap();
        url.query_pairs_mut().append_pair("error", msg);
        let _ = w.navigate(url);
    }
}

// macOS asks for the Documents folder at the first look inside. Doing that here gives the question a visible app and all
// the time it needs; the server gives up on a slow folder after 1.5 seconds. Names only, nothing is opened.
fn ask_for_documents() {
    let vault = home().join("Documents/Obsidian Vault");
    if let Err(e) = fs::read_dir(vault) {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            log("macOS blocks the Documents folder. Turn it on in System Settings > Privacy & Security > Files and Folders > OpenHarness.");
        }
    }
}

// Shows the app when the server answers, and starts the server again when it stops by itself. Looks at the process, not at
// the clock, so sleep and wake never count as a crash.
fn look_after_server(app: AppHandle, first: JoinHandle<Result<Build, String>>, began: Instant) {
    let mut started = first.join().unwrap_or_else(|_| Err(format!("Could not start the server. {SEE_LOG}")));
    let mut crashes = 0;
    loop {
        let ready = started.and_then(|build| wait_until_ready(&build));
        if SERVER.lock().unwrap().quitting {
            return;
        }
        if let Err(e) = ready {
            return show_error(&app, &e);
        }
        show_app(&app);
        if crashes == 0 {
            log(&format!("server ready {} ms after the app started", began.elapsed().as_millis()));
            thread::spawn(ask_for_documents);
        }
        let up = Instant::now();
        while server_alive() {
            sleep(Duration::from_secs(1));
        }
        let mut server = SERVER.lock().unwrap();
        if server.quitting {
            return;
        }
        let dead = server.child.take();
        drop(server);
        if let Some(child) = dead {
            stop_group(child);
        }
        crashes = if up.elapsed() > Duration::from_secs(60) { 1 } else { crashes + 1 };
        log(&format!("the server stopped by itself ({crashes})"));
        if crashes > 3 {
            return show_error(&app, &format!("The server keeps stopping. {SEE_LOG}"));
        }
        started = start_server();
    }
}

fn main() {
    let began = Instant::now();
    let first = thread::spawn(start_server); // before the window: both take a few hundred ms
    let app = tauri::Builder::default()
        // macOS stops the page process when memory is short; without this the window stays white.
        // When it dies before the app was in, a reload has only the start page or nothing to go back to.
        .on_web_content_process_terminate(|webview| {
            let here = webview.url().ok();
            let failed = here.as_ref().is_some_and(|u| u.query_pairs().any(|(k, _)| k == "error"));
            if SHOWN.load(Ordering::SeqCst) == 0 || failed || here.as_ref().is_some_and(is_ours) {
                let _ = webview.reload();
            } else {
                let _ = webview.navigate(app_url());
            }
        })
        .setup(move |app| {
            open_window(app.handle(), "main", WebviewUrl::App("index.html".into()))?;
            let handle = app.handle().clone();
            thread::spawn(move || look_after_server(handle, first, began));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building OpenHarness");

    app.run(|handle, event| match event {
        // The main window was closed while a chat window stayed open: the Dock icon brings it back.
        RunEvent::Reopen { .. } if handle.get_webview_window("main").is_none() => {
            let _ = open_window(handle, "main", WebviewUrl::External(app_url()));
        }
        RunEvent::Exit => {
            let mut server = SERVER.lock().unwrap();
            server.quitting = true;
            let child = server.child.take();
            drop(server);
            if let Some(child) = child {
                stop_group(child);
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    // A server that gives one fixed answer per path.
    fn fake(answer: fn(&str) -> String) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        thread::spawn(move || {
            for s in l.incoming() {
                let mut s = s.unwrap();
                let mut buf = [0; 1000];
                let n = s.read(&mut buf).unwrap();
                let _ = s.write_all(answer(&String::from_utf8_lossy(&buf[..n])).as_bytes());
            }
        });
        port
    }

    #[test]
    fn tells_its_own_build_from_another_server() {
        let build = || Build { path: "/_next/static/abc/_buildManifest.js".into(), manifest: b"self.x=1".to_vec() };
        let ours = fake(|r| if r.starts_with("GET /_next/static/abc/_buildManifest.js ") { "HTTP/1.1 200 OK\r\n\r\nself.x=1".into() } else { "HTTP/1.1 401 x\r\n\r\n".into() });
        let old = fake(|r| if r.starts_with("GET / ") { "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Bearer realm=\"OpenHarness\"\r\n\r\n{}".into() } else { "HTTP/1.1 404 x\r\n\r\n".into() });
        let foreign = fake(|_| "HTTP/1.1 200 OK\r\n\r\n<html>always a page</html>".into());
        let silent = fake(|_| String::new());
        assert_eq!(who_answers(ours, &build()), Who::ThisBuild);
        assert_eq!(who_answers(old, &build()), Who::OtherOpenHarness);
        assert_eq!(who_answers(foreign, &build()), Who::OtherProgram);
        assert_eq!(who_answers(silent, &build()), Who::OtherProgram);
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert_eq!(who_answers(free, &build()), Who::Nobody);
    }

    #[test]
    fn navigates_again_until_the_page_has_loaded() {
        assert_eq!(next_step(Some(true), TRIES, 99), Step::Done);
        assert_eq!(next_step(None, 0, 1), Step::Wait);
        assert_eq!(next_step(None, 0, 2), Step::Again);
        assert_eq!(next_step(None, 3, 4), Step::Wait); // longer every time
        assert_eq!(next_step(Some(false), 0, 19), Step::Wait); // it is coming: do not cut it off
        assert_eq!(next_step(Some(false), 0, 20), Step::Again);
        assert_eq!(next_step(None, TRIES, 2 + u64::from(TRIES)), Step::GiveUp);
    }

    #[test]
    fn only_the_exact_own_address_stays_inside() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert!(is_ours(&url("http://127.0.0.1:3000/?chat=a")));
        assert!(is_local_preview(&url("http://localhost:5173/")) && !is_local_preview(&url("http://localhost:3000/")) && !is_local_preview(&url("http://example.com:5173/")));
        for s in ["http://127.0.0.1:3001/", "https://127.0.0.1:3000/", "http://127.0.0.1.evil.nl:3000/", "http://127.0.0.1:3000@evil.nl/", "http://localhost:3000/"] {
            assert!(!is_ours(&url(s)), "{s}");
        }
        assert_eq!(chat_label(&url("http://127.0.0.1:3000/?chat=chat-1%2F..%2Fx")), Some("chat-chat-1x".into()));
        assert_eq!(chat_label(&url("http://127.0.0.1:3000/")), None);
        assert_eq!(chat_label(&url("https://evil.nl/?chat=a")), None);
    }

    #[test]
    fn stops_the_server_and_what_it_started() {
        // Two processes in one group, as the server and claude are; then one that ignores SIGTERM.
        let child = Command::new("/bin/sh").args(["-c", "sleep 60 & sleep 60"]).process_group(0).spawn().unwrap();
        let group = -(child.id() as i32);
        sleep(Duration::from_millis(200));
        stop_group(child);
        assert_ne!(unsafe { kill(group, 0) }, 0);
        let stubborn = Command::new("/bin/sh").args(["-c", "trap '' TERM; while :; do sleep 1; done"]).process_group(0).spawn().unwrap();
        let group = -(stubborn.id() as i32);
        sleep(Duration::from_millis(200));
        stop_group(stubborn);
        sleep(Duration::from_millis(100));
        assert_ne!(unsafe { kill(group, 0) }, 0);
    }
}
