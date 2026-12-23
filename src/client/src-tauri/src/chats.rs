//! PC: the project's chats inside the app (projects_spec.md, Chat). Each chat is a tmux session
//! running Claude Code (projects.rs names them); a tab in the app attaches to it through a
//! pseudo-terminal of its own. Leaving the page or reloading the app only detaches: the session
//! keeps running, and the tab attaches again when it comes back. Ending a chat ends its session.

#[cfg(desktop)]
mod pty {
    use crate::projects::{check_session, prepare, tmux_attach};
    use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
    use serde::Serialize;
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::process::Command;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{LazyLock, Mutex};
    use tauri::ipc::Channel;

    #[derive(Clone, Serialize)]
    #[serde(tag = "kind", rename_all = "lowercase")]
    pub enum ChatEvent {
        /// Output of the terminal, as bytes (a UTF-8 character can be split across two of these).
        Data { bytes: Vec<u8> },
        /// The attachment ended: detached, replaced by a newer tab, or the chat itself ended.
        Exit,
    }

    struct Attached {
        session: String,
        master: Box<dyn MasterPty + Send>,
        writer: Box<dyn Write + Send>,
        child: Box<dyn Child + Send + Sync>,
    }

    static ATTACHED: LazyLock<Mutex<HashMap<u32, Attached>>> = LazyLock::new(Default::default);
    static NEXT_ID: AtomicU32 = AtomicU32::new(1);

    fn size(cols: u16, rows: u16) -> PtySize {
        PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 }
    }

    fn detach(id: u32) {
        let gone = ATTACHED.lock().unwrap().remove(&id);
        if let Some(mut attached) = gone {
            let _ = attached.child.kill(); // the tmux client only; the session keeps running
            let _ = attached.child.wait();
        }
    }

    /// The project's running chats, first one first, then by number.
    #[tauri::command]
    pub fn chat_list(folder: String) -> Result<Vec<String>, String> {
        let first = format!("spaternum-{folder}");
        check_session(&folder, &first)?;
        let out = Command::new("tmux").args(["list-sessions", "-F", "#{session_name}"]).output();
        let Ok(out) = out else { return Ok(vec![]) }; // no tmux: no chats
        let mut chats: Vec<(u32, String)> = String::from_utf8_lossy(&out.stdout) // no server: empty
            .lines()
            .filter(|s| check_session(&folder, s).is_ok())
            .map(|s| {
                let n = s.strip_prefix(&format!("{first}_")).and_then(|n| n.parse().ok()).unwrap_or(1);
                (n, s.to_string())
            })
            .collect();
        chats.sort();
        Ok(chats.into_iter().map(|(_, s)| s).collect())
    }

    /// Start a chat in the background, with no tab or window: the phone asked for it and opens it
    /// through Remote Control (projects_spec.md, Phone). Clones the project first if needed.
    #[tauri::command]
    pub fn chat_start(host: String, folder: String, session: String, title: String) -> Result<(), String> {
        check_session(&folder, &session)?;
        let dir = prepare(&host, &folder)?;
        let mut tmux = tmux_attach(&session, &dir, &title);
        tmux[2] = "-d".into(); // "-A" (attach) → "-d" (detached)
        let out = Command::new(&tmux[0])
            .args(&tmux[1..])
            .env_remove("TMUX")
            .output()
            .map_err(|e| format!("couldn't start tmux: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(())
    }

    /// Attach a tab to the chat, starting Claude Code in it if it isn't running. Any older tab on
    /// the same chat (a page from before a reload) is detached first, so tmux sizes the chat to
    /// this one. Answers the id that chat_write, chat_resize and chat_detach take.
    #[tauri::command]
    pub async fn chat_attach(
        host: String,
        folder: String,
        session: String,
        title: String,
        cols: u16,
        rows: u16,
        events: Channel<ChatEvent>,
    ) -> Result<u32, String> {
        check_session(&folder, &session)?;
        let dir = prepare(&host, &folder)?;
        let older: Vec<u32> =
            ATTACHED.lock().unwrap().iter().filter(|(_, a)| a.session == session).map(|(id, _)| *id).collect();
        older.into_iter().for_each(detach);

        let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
        let tmux = tmux_attach(&session, &dir, &title);
        let mut command = CommandBuilder::new(&tmux[0]);
        command.args(&tmux[1..]);
        command.cwd(&dir);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env_remove("TMUX"); // the app started from inside tmux would refuse to nest
        let child = pair.slave.spawn_command(command).map_err(|e| format!("couldn't start tmux: {e}"))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        ATTACHED.lock().unwrap().insert(id, Attached { session, master: pair.master, writer, child });
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if events.send(ChatEvent::Data { bytes: buf[..n].to_vec() }).is_err() {
                            break;
                        }
                    }
                }
            }
            let _ = events.send(ChatEvent::Exit);
            detach(id);
        });
        Ok(id)
    }

    #[tauri::command]
    pub fn chat_write(id: u32, data: String) -> Result<(), String> {
        let mut attached = ATTACHED.lock().unwrap();
        let Some(a) = attached.get_mut(&id) else { return Ok(()) }; // already detached
        a.writer.write_all(data.as_bytes()).and_then(|_| a.writer.flush()).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn chat_resize(id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let attached = ATTACHED.lock().unwrap();
        let Some(a) = attached.get(&id) else { return Ok(()) };
        a.master.resize(size(cols, rows)).map_err(|e| e.to_string())
    }

    /// Detach the tab; the chat keeps running.
    #[tauri::command]
    pub fn chat_detach(id: u32) {
        detach(id);
    }

    /// End the chat: its tmux session and the Claude Code in it. The conversation stays in
    /// Claude Code's history (/resume).
    #[tauri::command]
    pub fn chat_end(folder: String, session: String) -> Result<(), String> {
        check_session(&folder, &session)?;
        // "=" matches the name exactly; a chat already gone is fine
        let _ = Command::new("tmux").args(["kill-session", "-t", &format!("={session}")]).output();
        Ok(())
    }
}

#[cfg(desktop)]
pub use pty::*;

/// Which Remote Control session each running chat is, so the phone can open the right one
/// (projects_spec.md, Phone). Claude Code writes a file per running process in
/// `~/.claude/sessions/<pid>.json` that names its tmux pane (`"tmux": "<session>:@1.%1"`) and,
/// once Remote Control is connected, `"bridgeSessionId": "session_…"`. That file is Claude Code's
/// own state, not a documented interface (read 2026-12-21, Claude Code 2.1.354): if it changes,
/// the phone falls back to the list in the Claude app.
#[cfg(desktop)]
mod links {
    use serde::Serialize;
    use std::process::Command;

    #[derive(Debug, PartialEq, Serialize)]
    pub struct ChatLink {
        pub folder: String,
        pub session: String,
        pub remote: String,
    }

    /// One session file → the chat it belongs to, if it's one of the running project chats.
    pub(crate) fn link_from(json: &str, running: &[String]) -> Option<(u64, ChatLink)> {
        let v: serde_json::Value = serde_json::from_str(json).ok()?;
        let session = v["tmux"].as_str()?.split(':').next()?.to_string();
        let remote = v["bridgeSessionId"].as_str()?.to_string();
        let id = remote.strip_prefix("session_")?;
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) || !running.contains(&session) {
            return None;
        }
        let folder = session.strip_prefix("spaternum-")?;
        // without a final `_<digits>` (`spaternum-_ai` is the main chat `_ai`, not "")
        let folder = match folder.rsplit_once('_') {
            Some((f, n)) if !f.is_empty() && !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => f,
            _ => folder,
        }
        .to_string();
        // A hand-made tmux session (spaternum-_ai_x, spaternum-Foo) gives a folder no chat can have:
        // the server would refuse the whole report for it, and the phone would lose every link.
        if !crate::projects::session_ok(&folder, &session) {
            return None;
        }
        let pid = v["pid"].as_u64()?;
        Some((pid, ChatLink { folder, session, remote }))
    }

    #[tauri::command]
    pub fn chat_links() -> Vec<ChatLink> {
        let Ok(out) = Command::new("tmux").args(["list-sessions", "-F", "#{session_name}"]).output() else {
            return vec![];
        };
        let running: Vec<String> = String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter(|s| s.starts_with("spaternum-"))
            .map(String::from)
            .collect();
        let Ok(home) = std::env::var("HOME") else { return vec![] };
        let Ok(files) = std::fs::read_dir(std::path::Path::new(&home).join(".claude").join("sessions")) else {
            return vec![];
        };
        let mut links: Vec<ChatLink> = vec![];
        for file in files.flatten() {
            let path = file.path();
            if path.extension().is_none_or(|e| e != "json") {
                continue;
            }
            let Ok(json) = std::fs::read_to_string(&path) else { continue };
            let Some((pid, link)) = link_from(&json, &running) else { continue };
            // a file left by a Claude Code that has ended, or a second one for the same chat
            if std::path::Path::new(&format!("/proc/{pid}")).exists() && !links.iter().any(|l| l.session == link.session) {
                links.push(link);
            }
        }
        links
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_running_chat_with_remote_control() {
            let running = vec!["spaternum-site".to_string(), "spaternum-site_2".to_string()];
            let file = r#"{"pid":7,"tmux":"spaternum-site_2:@4.%4","bridgeSessionId":"session_01ABCdef"}"#;
            let (pid, link) = link_from(file, &running).unwrap();
            assert_eq!(pid, 7);
            assert_eq!(link, ChatLink { folder: "site".into(), session: "spaternum-site_2".into(), remote: "session_01ABCdef".into() });
        }

        #[test]
        fn main_chats_link_to_ai() {
            let running: Vec<String> = ["spaternum-_ai", "spaternum-_ai_3", "spaternum-site", "spaternum-site_12"]
                .map(String::from)
                .to_vec();
            for (session, folder) in
                [("spaternum-_ai", "_ai"), ("spaternum-_ai_3", "_ai"), ("spaternum-site", "site"), ("spaternum-site_12", "site")]
            {
                let file = format!(r#"{{"pid":7,"tmux":"{session}:@4.%4","bridgeSessionId":"session_01A"}}"#);
                assert_eq!(link_from(&file, &running).unwrap().1.folder, folder, "{session}");
            }
        }

        #[test]
        fn others_are_skipped() {
            let running = vec!["spaternum-site".to_string()];
            let no_remote = r#"{"pid":7,"tmux":"spaternum-site:@4.%4"}"#;
            let not_a_chat = r#"{"pid":7,"tmux":"work:@1.%1","bridgeSessionId":"session_01A"}"#;
            let odd_id = r#"{"pid":7,"tmux":"spaternum-site:@4.%4","bridgeSessionId":"session_../x"}"#;
            let not_running = r#"{"pid":7,"tmux":"spaternum-gone:@4.%4","bridgeSessionId":"session_01A"}"#;
            for file in [no_remote, not_a_chat, odd_id, not_running, "not json"] {
                assert!(link_from(file, &running).is_none(), "{file}");
            }
        }

        /// Security review (ai-menu): a tmux session the app didn't start but named `spaternum-…`
        /// (by hand, or a leftover) with Remote Control on gives a folder no project or main chat can
        /// have (`_ai_x`, `_`, `Foo`). chats.ts puts it in the report's `chats`, the server's Folder
        /// rule refuses the whole report with 422, and the phone loses every chat link.
        /// link_from should skip what check_session would refuse.
        #[test]
        fn sessions_no_chat_can_have_are_skipped() {
            for session in ["spaternum-_ai_x", "spaternum-_ai_", "spaternum-_", "spaternum-__2", "spaternum-Foo", "spaternum-a_b_2"] {
                let running = vec![session.to_string()];
                let file = format!(r#"{{"pid":7,"tmux":"{session}:@4.%4","bridgeSessionId":"session_01A"}}"#);
                let got = link_from(&file, &running);
                assert!(
                    got.as_ref().is_none_or(|(_, l)| crate::projects::check_session(&l.folder, &l.session).is_ok()),
                    "{session} gave folder {:?}",
                    got.map(|(_, l)| l.folder)
                );
            }
        }
    }
}

#[cfg(desktop)]
pub use links::*;

/// The phone has no chats of its own (it reaches the PC's through Remote Control): the same
/// commands, refusing.
#[cfg(mobile)]
mod none {
    const NO: &str = "chats run on the PC";
    #[tauri::command]
    pub fn chat_list(_folder: String) -> Result<Vec<String>, String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn chat_attach(
        _host: String,
        _folder: String,
        _session: String,
        _title: String,
        _cols: u16,
        _rows: u16,
        _events: tauri::ipc::Channel<()>,
    ) -> Result<u32, String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn chat_write(_id: u32, _data: String) -> Result<(), String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn chat_resize(_id: u32, _cols: u16, _rows: u16) -> Result<(), String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn chat_detach(_id: u32) {}
    #[tauri::command]
    pub fn chat_end(_folder: String, _session: String) -> Result<(), String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn chat_start(_host: String, _folder: String, _session: String, _title: String) -> Result<(), String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn chat_links() -> Vec<()> {
        vec![]
    }
}

#[cfg(mobile)]
pub use none::*;
