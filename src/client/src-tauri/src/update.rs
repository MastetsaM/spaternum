//! PC: updating the app from its own git checkout. The PC app runs with `pnpm tauri dev` from a
//! clone of the Spaternum repo, so an update is a `git pull` (and `pnpm install` when packages
//! changed): the dev server reloads the screens,
//! and a Rust change rebuilds and restarts the app (the chat terminals stay open, projects.rs).
//! The checkout is found from where this crate was compiled; a build run anywhere else finds none
//! and never offers an update.

use std::path::{Path, PathBuf};
use std::process::Command;

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git").args(args).current_dir(dir).output().map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// The root of the checkout the app was compiled from, if it's still there.
fn checkout() -> Option<PathBuf> {
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    if !here.exists() {
        return None;
    }
    git(here, &["rev-parse", "--show-toplevel"]).ok().map(PathBuf::from)
}

/// Changes to tracked files: a pull could fail on them, and they'd be someone's work in progress.
fn has_local_changes(dir: &Path) -> Result<bool, String> {
    Ok(!git(dir, &["status", "--porcelain", "--untracked-files=no"])?.is_empty())
}

/// How many commits the checkout's branch is behind its upstream, after a fetch. 0 when there's
/// no checkout, no upstream, or no network (the fetch fails quietly: check again later).
#[tauri::command]
pub async fn app_update_check() -> Result<u32, String> {
    let Some(dir) = checkout() else { return Ok(0) };
    if git(&dir, &["fetch", "--quiet"]).is_err() {
        return Ok(0);
    }
    match git(&dir, &["rev-list", "--count", "HEAD..@{upstream}"]) {
        Ok(n) => Ok(n.parse().unwrap_or(0)),
        Err(_) => Ok(0),
    }
}

/// Pull the new commits (fast-forward only), then install the client's packages if the lockfile
/// changed (the dev server can't load a new package otherwise). Refuses when the checkout has
/// local changes. Rust crates need nothing: the rebuild fetches them.
#[tauri::command]
pub async fn app_update() -> Result<(), String> {
    let dir = checkout().ok_or("the app's checkout wasn't found")?;
    if has_local_changes(&dir)? {
        return Err(format!("{} has local changes; commit or undo them, then update", dir.display()));
    }
    let before = git(&dir, &["rev-parse", "HEAD"])?;
    git(&dir, &["pull", "--quiet", "--ff-only"])?;
    let lockfile = "src/client/pnpm-lock.yaml";
    let changed = git(&dir, &["diff", "--name-only", &before, "HEAD", "--", lockfile])?;
    if !changed.is_empty() {
        let out = Command::new("pnpm")
            .args(["install", "--frozen-lockfile"])
            .current_dir(dir.join("src/client"))
            .output()
            .map_err(|e| format!("pnpm: {e}"))?;
        if !out.status.success() {
            return Err(format!("pulled, but pnpm install failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        // The dev server finds new packages only when it starts; a touched config restarts it
        // (the app itself keeps running)
        let config = dir.join("src/client/vite.config.ts");
        let _ = std::fs::File::options().append(true).open(&config).and_then(|f| f.set_modified(std::time::SystemTime::now()));
    }
    Ok(())
}

/// Append an error the app didn't handle to ~/.local/state/spaternum/client-errors.log (errors.tsx).
#[tauri::command]
pub fn app_log_error(text: String) -> Result<(), String> {
    use std::io::Write;
    let home = std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    let dir = Path::new(&home).join(".local/state/spaternum");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut file = std::fs::File::options()
        .create(true)
        .append(true)
        .open(dir.join("client-errors.log"))
        .map_err(|e| e.to_string())?;
    writeln!(file, "{text}").map_err(|e| e.to_string())
}
