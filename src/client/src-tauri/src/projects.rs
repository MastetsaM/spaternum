//! PC side of Projects (projects_spec.md, Chat and Archive): each project's clone lives in
//! ~/Documents/Spaternum/projects/<folder>/, the AI library in ~/Documents/Spaternum/ai/ (so the
//! template's `@../../ai/shared.md` import finds it). The chat is Claude Code in a terminal window,
//! inside a tmux session named after the project, so opening it again re-attaches.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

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

fn check_host(host: &str) -> Result<(), String> {
    let ok = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if ok { Ok(()) } else { Err(format!("not a host name: {host}")) }
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git").args(args).current_dir(dir).output().map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// "missing", "clean", or "unpushed" (changes not committed, commits not pushed, or no upstream).
fn state(dir: &Path) -> Result<&'static str, String> {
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

/// Clone the project (and the AI library) if needed, pull when it's clean, then open the chat.
#[tauri::command]
pub fn project_open_chat(host: String, folder: String) -> Result<(), String> {
    check_host(&host)?;
    let dir = clone_dir(&folder)?;
    clone_if_missing(&host, &format!("projects/{folder}"), &dir)?;
    clone_if_missing(&host, "ai", &base()?.join("ai"))?;
    if state(&dir)? == "clean" {
        let _ = git(&dir, &["pull", "--quiet", "--ff-only"]); // offline or diverged: open what's here
    }
    let session = format!("spaternum-{folder}");
    let tmux = ["tmux", "new-session", "-A", "-s", &session, "claude"];
    let mut command = Command::new(TERMINAL);
    match TERMINAL {
        "alacritty" => command.arg("--working-directory").arg(&dir).arg("-e").args(tmux),
        _ => command.arg("--directory").arg(&dir).args(tmux), // kitty
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("couldn't open {TERMINAL}: {e}"))?;
    Ok(())
}

/// Delete a clone unless it has unpushed changes. Answers "removed", "missing" or "unpushed".
#[tauri::command]
pub fn project_remove_clone(folder: String) -> Result<String, String> {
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
        if keep.contains(&name) || clone_dir(&name).is_err() || !entry.path().join(".git").exists() {
            continue; // a current project, or something that isn't one of our clones
        }
        if project_remove_clone(name.clone())? == "unpushed" {
            kept.push(name);
        }
    }
    Ok(kept)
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
}
