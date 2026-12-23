//! PC side of Projects (projects_spec.md, Chat and Archive): each project's clone lives in
//! ~/Documents/Spaternum/projects/<folder>/, the AI library in ~/Documents/Spaternum/ai/ (so the
//! template's `@../../ai/shared.md` import finds it). The chat is Claude Code,
//! inside a tmux session per chat (chats.rs shows them in the app's tabs; a chat can also open in a
//! terminal window of its own, which runs detached from the app, so it outlives an app restart).

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

/// The terminal the chat opens in.
const TERMINAL: &str = "alacritty"; // Mihail's terminal (2026-12-11)

fn base() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    Ok(Path::new(&home).join("Documents").join("Spaternum"))
}

/// Folder names come from the server (lower case letters, digits, '-'); anything else is refused,
/// so a name can never point outside the projects folder.
fn clone_dir(folder: &str) -> Result<PathBuf, String> {
    let ok = !folder.is_empty() && folder.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !ok {
        return Err(format!("not a project folder name: {folder}"));
    }
    Ok(base()?.join("projects").join(folder))
}

/// The folder key of the main chats (ai-menu_spec.md, Main chats): the AI library's clone.
pub(crate) const AI: &str = "_ai";

/// Where a chat of `folder` runs: `_ai` → the AI library's clone (`~/Documents/Spaternum/ai/`),
/// anything else → the project's clone. `clone_dir` stays strict, so removing and pruning clones
/// can never reach the library.
pub(crate) fn chat_dir(folder: &str) -> Result<PathBuf, String> {
    if folder == AI { Ok(base()?.join("ai")) } else { clone_dir(folder) }
}

pub(crate) fn check_host(host: &str) -> Result<(), String> {
    let ok = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if ok { Ok(()) } else { Err(format!("not a host name: {host}")) }
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git").args(args).current_dir(dir).output().map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// "missing", "clean", or "unpushed" (changes not committed, commits not pushed, or no upstream).
pub(crate) fn state(dir: &Path) -> Result<&'static str, String> {
    if !dir.exists() {
        return Ok("missing");
    }
    if !git(dir, &["status", "--porcelain"])?.trim().is_empty() {
        return Ok("unpushed");
    }
    match git(dir, &["rev-list", "--count", "@{upstream}..HEAD"]) {
        Ok(ahead) if ahead.trim() == "0" => Ok("clean"),
        _ => Ok("unpushed"),
    }
}

fn clone_if_missing(host: &str, repo: &str, dir: &Path) -> Result<(), String> {
    if dir.exists() {
        return Ok(());
    }
    std::fs::create_dir_all(dir.parent().unwrap()).map_err(|e| e.to_string())?;
    let url = format!("git@{host}:{repo}");
    git(dir.parent().unwrap(), &["clone", "--quiet", &url, dir.to_str().unwrap()])
        .map_err(|e| format!("couldn't clone {url}: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn project_clone_state(folder: String) -> Result<String, String> {
    Ok(state(&clone_dir(&folder)?)?.to_string())
}

/// Clone the project (and the AI library) if needed, and pull when it's clean. Answers the clone.
/// For `_ai` (main chats): the AI library's sync (ai.rs), so the chat starts with its agents and
/// skills linked; a failed pull still opens the clone, a clone that can't be made is the error.
pub(crate) fn prepare(host: &str, folder: &str) -> Result<PathBuf, String> {
    check_host(host)?;
    if folder == AI {
        let (report, dir) = crate::ai::sync(host)?;
        return match report.state {
            "missing" => Err(report.error.unwrap_or_else(|| "Couldn't get the AI library on this PC".into())),
            _ => Ok(dir),
        };
    }
    let dir = clone_dir(folder)?;
    clone_if_missing(host, &format!("projects/{folder}"), &dir)?;
    clone_if_missing(host, "ai", &base()?.join("ai"))?;
    if state(&dir)? == "clean" {
        let _ = git(&dir, &["pull", "--quiet", "--ff-only"]); // offline or diverged: open what's here
    }
    Ok(dir)
}

/// A project's chats are tmux sessions: `spaternum-<folder>` is the first, `spaternum-<folder>_2`
/// and on are the ones New chat adds ('_' never appears in a folder name, so names can't clash).
/// Main chats are `spaternum-_ai` and `spaternum-_ai_<n>`.
pub(crate) fn check_session(folder: &str, session: &str) -> Result<(), String> {
    chat_dir(folder)?;
    if session_ok(folder, session) { Ok(()) } else { Err(format!("not a chat of {folder}: {session}")) }
}

/// The same rule as check_session, without needing HOME: a folder chat_dir takes (`_ai` or a
/// project folder name) and a session of that folder.
pub(crate) fn session_ok(folder: &str, session: &str) -> bool {
    let folder_ok =
        folder == AI || (!folder.is_empty() && folder.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
    let first = format!("spaternum-{folder}");
    folder_ok
        && (session == first
            || session
                .strip_prefix(&format!("{first}_"))
                .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())))
}

/// The tmux command that attaches to a chat, starting Claude Code in it if it isn't running.
/// The command changes into the clone itself: tmux can start a new pane in its server's own folder
/// instead of the one asked for (seen with a server started in a project folder since deleted,
/// 2026-12-18), and Claude Code refuses to start in a folder that no longer exists.
/// What every chat the app starts gets in its environment so `.mcp.json` reaches the board
/// (settings_spec.md, Claude access): the server address and Claude's token. None = access off.
static CLAUDE_ENV: Mutex<Option<(String, String)>> = Mutex::new(None);

/// The page tells us the server address and Claude's token at start and when they change; an empty
/// token (access off) clears them. Only new chats get them: tmux sets `-e` when it creates a session.
#[tauri::command]
pub fn claude_env(server: String, token: String) {
    let clean = |s: &str| !s.is_empty() && !s.chars().any(|c| c.is_control() || c.is_whitespace());
    *CLAUDE_ENV.lock().unwrap() = (clean(&server) && clean(&token)).then_some((server, token));
}

pub(crate) fn tmux_attach(session: &str, dir: &Path, title: &str) -> Vec<String> {
    let env = CLAUDE_ENV.lock().unwrap().clone();
    tmux_attach_with(session, dir, title, env.as_ref())
}

fn tmux_attach_with(session: &str, dir: &Path, title: &str, env: Option<&(String, String)>) -> Vec<String> {
    let dir = dir.to_string_lossy();
    let quoted = format!("'{}'", dir.replace('\'', "'\\''"));
    // Remote Control on, named after the project (chats.ts, remoteTitle) so the Claude app's list
    // says which it is; the phone opens it straight from the project page (chats.rs, chat_links).
    // --name is what sets the title: --remote-control's own name argument was replaced by one Claude
    // made up ("spaternum-56"), seen 2026-12-22 with Claude Code 2.1.354; --name stayed after the first message.
    let title = shell_quote(&clean_title(title));
    let start = format!("cd {quoted} && exec claude --remote-control {title} --name {title}");
    let mut cmd: Vec<String> = ["tmux", "new-session", "-A", "-s", session, "-c", &dir].map(String::from).to_vec();
    if let Some((server, token)) = env {
        cmd.extend(["-e".into(), format!("SPATERNUM_URL={server}")]);
        cmd.extend(["-e".into(), format!("SPATERNUM_CLAUDE_TOKEN={token}")]);
    }
    cmd.push(start);
    cmd
}

/// The title comes from the project's name, which anyone with the token can set: no control
/// characters, and not too long for the Claude app's list.
pub(crate) fn clean_title(title: &str) -> String {
    let clean: String = title.chars().filter(|c| !c.is_control()).take(80).collect();
    if clean.trim().is_empty() { "Spaternum".into() } else { clean.trim().to_string() }
}

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Open one of the project's chats in a terminal window of its own, next to the app.
#[tauri::command]
pub fn project_open_chat(host: String, folder: String, session: String, title: String) -> Result<(), String> {
    check_session(&folder, &session)?;
    let dir = prepare(&host, &folder)?;
    let tmux = tmux_attach(&session, &dir, &title);
    // `setsid -f` starts the terminal in a session of its own, outside the app's process group, so
    // the window stays open when the app restarts (`pnpm tauri dev` reloading after an update).
    // setsid's own process exits at once; waiting for it leaves no zombie behind.
    let mut command = Command::new("setsid");
    command.arg("-f").arg(TERMINAL).env_remove("TMUX");
    match TERMINAL {
        "alacritty" => command.arg("--working-directory").arg(&dir).arg("-e").args(&tmux),
        _ => command.arg("--directory").arg(&dir).args(&tmux), // kitty
    };
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("couldn't open {TERMINAL}: {e}"))?;
    if !status.success() {
        return Err(format!("couldn't open {TERMINAL}: setsid failed ({status})"));
    }
    Ok(())
}

/// The file or folder at `path` in the clone ("" = the clone itself). One the clone doesn't have (it
/// can be behind the server) gives the nearest folder that exists; nothing outside the clone does.
fn inside(dir: &Path, path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(path);
    if !relative.components().all(|c| matches!(c, std::path::Component::Normal(_))) {
        return Err(format!("not a path in the project: {path}"));
    }
    let root = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut found = root.join(relative);
    while !found.exists() {
        found.pop();
    }
    let found = found.canonicalize().map_err(|e| e.to_string())?;
    if found.starts_with(&root) { Ok(found) } else { Err(format!("not a path in the project: {path}")) }
}

fn file_uri(path: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    let encoded: String = path
        .as_os_str()
        .as_bytes()
        .iter()
        .map(|&b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("file://{encoded}")
}

/// Show a file in the PC's file manager, selected in its folder; "" shows the project's folder.
/// Asked over D-Bus (FileManager1), as the default program for folders can be a terminal.
#[tauri::command]
pub async fn project_show_folder(host: String, folder: String, path: String) -> Result<(), String> {
    let found = inside(&prepare(&host, &folder)?, &path)?;
    let method = if found.is_dir() { "ShowFolders" } else { "ShowItems" };
    let name = "org.freedesktop.FileManager1";
    let out = Command::new("busctl")
        .args(["--user", "call", name, "/org/freedesktop/FileManager1", name, method, "ass", "1", &file_uri(&found), ""])
        .output()
        .map_err(|e| format!("busctl: {e}"))?;
    if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

/// Delete a clone unless it has unpushed changes. Answers "removed", "missing" or "unpushed".
#[tauri::command]
pub fn project_remove_clone(folder: String) -> Result<String, String> {
    if folder == AI {
        return Err("the AI library's clone is never removed".into());
    }
    let dir = clone_dir(&folder)?;
    let now = state(&dir)?;
    if now == "clean" {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        return Ok("removed".into());
    }
    Ok(now.into())
}

/// Delete every clone whose project isn't in `keep` (archived elsewhere, e.g. from the phone),
/// except clones with unpushed changes. Answers the folders kept for that reason.
#[tauri::command]
pub fn project_prune_clones(keep: Vec<String>) -> Result<Vec<String>, String> {
    let projects = base()?.join("projects");
    let Ok(entries) = std::fs::read_dir(&projects) else { return Ok(vec![]) };
    let mut kept = vec![];
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == AI || keep.contains(&name) || clone_dir(&name).is_err() || !entry.path().join(".git").exists() {
            continue; // a current project, or something that isn't one of our clones
        }
        if project_remove_clone(name.clone())? == "unpushed" {
            kept.push(name);
        }
    }
    Ok(kept)
}

/// Import (projects_spec.md, Import): a git bundle of `folder` for the server.
/// A git repo sends its current branch with its history and must have nothing uncommitted;
/// any other folder is committed once in a temporary repo (its .gitignore is respected).
/// The folder itself is never changed.
fn bundle(folder: &Path, temp: &Path) -> Result<Vec<u8>, String> {
    if !folder.is_dir() {
        return Err(format!("not a folder: {}", folder.display()));
    }
    std::fs::create_dir_all(temp).map_err(|e| e.to_string())?;
    let file = temp.join("import.bundle");
    let file_arg = file.to_str().ok_or("temp path is not UTF-8")?;
    if folder.join(".git").exists() {
        if !git(folder, &["status", "--porcelain"])?.trim().is_empty() {
            return Err("This folder has changes not committed. Commit them first, then import.".into());
        }
        git(folder, &["bundle", "create", "--quiet", file_arg, "HEAD"])?;
    } else {
        let repo = temp.join("repo.git");
        let repo_arg = format!("--git-dir={}", repo.to_str().ok_or("temp path is not UTF-8")?);
        let tree_arg = format!("--work-tree={}", folder.to_str().ok_or("folder path is not UTF-8")?);
        git(temp, &["init", "--quiet", "--bare", "repo.git"])?;
        git(folder, &[&repo_arg, &tree_arg, "add", "--all"])?;
        let name = folder.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        git(folder, &[&repo_arg, &tree_arg, "-c", "user.name=Spaternum", "-c", "user.email=spaternum@localhost",
                      "commit", "--quiet", "-m", &format!("Import {name}")])
            .map_err(|e| if e.is_empty() { "the folder has no files to import".to_string() } else { e })?;
        git(folder, &[&repo_arg, "bundle", "create", "--quiet", file_arg, "HEAD"])?;
    }
    std::fs::read(&file).map_err(|e| e.to_string())
}

/// The bundle as raw bytes (not JSON), so a big repo crosses to the page quickly.
#[tauri::command]
pub fn project_bundle_folder(path: String) -> Result<tauri::ipc::Response, String> {
    let temp = std::env::temp_dir().join(format!("spaternum-import-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&temp);
    let result = bundle(Path::new(&path), &temp);
    let _ = std::fs::remove_dir_all(&temp);
    Ok(tauri::ipc::Response::new(result?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_names_cannot_leave_the_projects_folder() {
        assert!(clone_dir("tese-acao").is_ok());
        for bad in ["", "..", "../x", "a/b", "Tese", "a b"] {
            assert!(clone_dir(bad).is_err(), "{bad}");
        }
        assert!(check_host("raspberrypi.tail1234.ts.net").is_ok());
        assert!(check_host("a;rm -rf").is_err());
    }

    #[test]
    fn state_tells_clean_from_unpushed() {
        let root = std::env::temp_dir().join(format!("spaternum-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let server = root.join("server");
        std::fs::create_dir_all(&server).unwrap();
        git(&server, &["init", "--quiet", "--initial-branch=main"]).unwrap();
        std::fs::write(server.join("a.md"), "a").unwrap();
        git(&server, &["add", "."]).unwrap();
        git(&server, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a"]).unwrap();
        git(&root, &["clone", "--quiet", "server", "pc"]).unwrap();
        let pc = root.join("pc");

        assert_eq!(state(&root.join("nothing")).unwrap(), "missing");
        assert_eq!(state(&pc).unwrap(), "clean");
        std::fs::write(pc.join("b.md"), "b").unwrap();
        assert_eq!(state(&pc).unwrap(), "unpushed"); // not committed
        git(&pc, &["add", "."]).unwrap();
        git(&pc, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "b"]).unwrap();
        assert_eq!(state(&pc).unwrap(), "unpushed"); // committed, not pushed
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn bundle_keeps_history_refuses_uncommitted_and_handles_plain_folders() {
        let root = std::env::temp_dir().join(format!("spaternum-bundle-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "--quiet", "--initial-branch=main"]).unwrap();
        for n in ["one", "two"] {
            std::fs::write(repo.join(format!("{n}.md")), n).unwrap();
            git(&repo, &["add", "."]).unwrap();
            git(&repo, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", n]).unwrap();
        }
        let bytes = bundle(&repo, &root.join("t1")).unwrap();
        std::fs::write(root.join("r.bundle"), bytes).unwrap();
        git(&root, &["clone", "--quiet", "r.bundle", "back"]).unwrap();
        assert_eq!(git(&root.join("back"), &["log", "--format=%s"]).unwrap(), "two\none\n");

        std::fs::write(repo.join("three.md"), "3").unwrap();
        assert!(bundle(&repo, &root.join("t2")).unwrap_err().contains("not committed"));

        let plain = root.join("plain");
        std::fs::create_dir_all(plain.join("docs")).unwrap();
        std::fs::write(plain.join("docs/a.md"), "a").unwrap();
        std::fs::write(plain.join(".gitignore"), "secret.txt\n").unwrap();
        std::fs::write(plain.join("secret.txt"), "s").unwrap();
        std::fs::write(root.join("p.bundle"), bundle(&plain, &root.join("t3")).unwrap()).unwrap();
        git(&root, &["clone", "--quiet", "p.bundle", "pback"]).unwrap();
        assert!(root.join("pback/docs/a.md").exists());
        assert!(!root.join("pback/secret.txt").exists());
        assert!(!plain.join(".git").exists()); // the folder is not changed

        let empty = root.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert!(bundle(&empty, &root.join("t4")).is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }
}

#[cfg(test)]
mod chat_tests {
    use super::*;

    #[test]
    fn a_chat_starts_in_its_clone() {
        let cmd = tmux_attach("spaternum-site_2", Path::new("/home/a b/it's"), "Bob's Site 2");
        assert_eq!(&cmd[..7], ["tmux", "new-session", "-A", "-s", "spaternum-site_2", "-c", "/home/a b/it's"]);
        assert_eq!(cmd[7], r"cd '/home/a b/it'\''s' && exec claude --remote-control 'Bob'\''s Site 2' --name 'Bob'\''s Site 2'");
        assert_eq!(clean_title("A\nB\x07"), "AB");
        assert_eq!(clean_title("  "), "Spaternum");
    }

    #[test]
    fn a_chat_gets_claudes_token_only_when_access_is_on() {
        let env = ("https://pi.ts.net".to_string(), "abc123".to_string());
        let cmd = tmux_attach_with("spaternum-x", Path::new("/p"), "X", Some(&env));
        assert_eq!(&cmd[7..11], ["-e", "SPATERNUM_URL=https://pi.ts.net", "-e", "SPATERNUM_CLAUDE_TOKEN=abc123"]);
        assert!(cmd[11].starts_with("cd '/p' && exec claude"));
        assert_eq!(cmd[2], "-A"); // chat_start swaps index 2 for -d
        let off = tmux_attach_with("spaternum-x", Path::new("/p"), "X", None);
        assert!(!off.iter().any(|a| a.contains("SPATERNUM")));
    }

    #[test]
    fn chat_names() {
        assert!(check_session("site", "spaternum-site").is_ok());
        assert!(check_session("site", "spaternum-site_2").is_ok());
        assert!(check_session("site", "spaternum-site_").is_err());
        assert!(check_session("site", "spaternum-site-2").is_err());
        assert!(check_session("site", "spaternum-other").is_err());
    }

    #[test]
    fn shown_files_stay_in_the_clone() {
        let dir = std::env::temp_dir().join(format!("spaternum-inside-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("docs/my notes")).unwrap();
        std::fs::write(dir.join("docs/my notes/a.md"), "a").unwrap();
        let root = dir.canonicalize().unwrap();
        assert_eq!(inside(&dir, "").unwrap(), root);
        assert_eq!(inside(&dir, "docs/my notes/a.md").unwrap(), root.join("docs/my notes/a.md"));
        assert_eq!(inside(&dir, "docs/new/b.md").unwrap(), root.join("docs"));
        assert!(inside(&dir, "../x").is_err());
        assert!(inside(&dir, "/etc/passwd").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(file_uri(Path::new("/a b/é#.md")), "file:///a%20b/%C3%A9%23.md");
    }
}

#[cfg(test)]
mod ai_tests {
    use super::*;

    #[test]
    fn main_chats_are_named_after_ai() {
        for ok in ["spaternum-_ai", "spaternum-_ai_2", "spaternum-_ai_10"] {
            assert!(check_session("_ai", ok).is_ok(), "{ok}");
        }
        for bad in ["spaternum-_ai_", "spaternum-_ai-2", "spaternum-ai", "spaternum-_ai_x", "spaternum-site"] {
            assert!(check_session("_ai", bad).is_err(), "{bad}");
        }
        assert!(check_session("site", "spaternum-_ai").is_err());
        assert!(check_session("ai", "spaternum-ai").is_ok()); // a project called "ai" stays a project
    }

    #[test]
    fn the_library_is_never_a_project_clone() {
        assert!(clone_dir("_ai").is_err());
        assert!(chat_dir("_ai").unwrap().ends_with("Documents/Spaternum/ai"));
        assert_eq!(chat_dir("site").unwrap(), clone_dir("site").unwrap());
        assert!(chat_dir("../x").is_err() && chat_dir("_ai_2").is_err());
        assert!(project_remove_clone("_ai".into()).unwrap_err().contains("never removed"));
        assert!(prepare("a;b", "_ai").is_err()); // the host is checked before anything runs
    }

    #[test]
    fn a_main_chat_starts_in_the_library() {
        let cmd = tmux_attach("spaternum-_ai", Path::new("/home/m/Documents/Spaternum/ai"), "AI");
        assert_eq!(&cmd[..7], ["tmux", "new-session", "-A", "-s", "spaternum-_ai", "-c", "/home/m/Documents/Spaternum/ai"]);
        assert_eq!(cmd[7], "cd '/home/m/Documents/Spaternum/ai' && exec claude --remote-control 'AI' --name 'AI'");
    }
}
