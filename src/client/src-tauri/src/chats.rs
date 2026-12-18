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

    /// Attach a tab to the chat, starting Claude Code in it if it isn't running. Any older tab on
    /// the same chat (a page from before a reload) is detached first, so tmux sizes the chat to
    /// this one. Answers the id that chat_write, chat_resize and chat_detach take.
    #[tauri::command]
    pub async fn chat_attach(
        host: String,
        folder: String,
        session: String,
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
        let [program, args @ ..] = tmux_attach(&session);
        let mut command = CommandBuilder::new(program);
        command.args(args);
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
}

#[cfg(mobile)]
pub use none::*;
