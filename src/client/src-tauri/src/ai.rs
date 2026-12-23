//! PC: the AI library's link step (ai-menu_spec.md, Agents and skills; ai-menu/02-pc_spec.md).
//! `ai_sync` gets the PC's `ai/` clone (`~/Documents/Spaternum/ai/`), pulls it when it's clean, and
//! links each agent and skill into `~/.claude/agents/` and `~/.claude/skills/`, one link per item,
//! never touching what it didn't link. `prepare(host, "_ai")` (projects.rs) runs the same steps
//! before a main chat starts.
//!
//! A link is "ours" when its target, as written, is inside the clone's `agents/` or `skills/`: no
//! list of what was linked to keep in sync, and nothing Mihail made himself can match.

use crate::projects::state;
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

/// What the link step did. Names are `agents/<name>.md` and `skills/<name>`, sorted.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct AiSync {
    /// `missing` (no clone, couldn't make one), `clean`, or `unpushed` (not pulled, links unchanged)
    pub state: &'static str,
    pub pulled: bool,
    /// links made, or already right
    pub linked: Vec<String>,
    /// links of ours taken away because their target is gone
    pub removed: Vec<String>,
    /// names left alone: something the app didn't make is there
    pub clashes: Vec<String>,
    pub error: Option<String>,
}

/// One sync at a time: the AI page and a main chat starting must not pull (or link) at once.
static SYNC: Mutex<()> = Mutex::new(());

/// The whole step against given folders: `source` is what `git clone` gets (`git@<host>:ai`, or a
/// path in tests), `ai` the clone, `claude` the `.claude/` folder links go into.
pub(crate) fn sync_at(source: &str, ai: &Path, claude: &Path) -> AiSync {
    let _one_at_a_time = SYNC.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let missing = |error: String| AiSync { state: "missing", error: Some(error), ..Default::default() };

    // 1. Clone if missing.
    if std::fs::symlink_metadata(ai).is_err()
        && let Err(e) = clone(source, ai)
    {
        return missing(format!("Couldn't get the AI library on this PC: {e}"));
    }
    // Without its own .git, `git status` would answer for whatever repo is above it.
    if !ai.join(".git").exists() {
        return missing(format!("Couldn't use the AI library on this PC: {} is not a git clone", ai.display()));
    }
    // 2. Clean or unpushed.
    let now = match state(ai) {
        Ok(now) => now,
        Err(e) => return missing(format!("Couldn't read the AI library's state: {e}")),
    };
    if now != "clean" {
        return AiSync { state: now, ..Default::default() }; // never pulled, nothing relinked
    }
    // 3. Pull; a failed pull still links what's here (it's clean: what the server had last time).
    let mut errors = vec![];
    let pulled = match git_network(ai, &["pull", "--quiet", "--ff-only"]) {
        Ok(_) => true,
        Err(e) => {
            errors.push(format!("Couldn't pull the AI library: {e}"));
            false
        }
    };
    // 4. Link.
    let mut report = link_library(ai, claude);
    if let Some(e) = report.error.take() {
        errors.push(e);
    }
    report.state = "clean";
    report.pulled = pulled;
    report.error = if errors.is_empty() { None } else { Some(errors.join("\n")) };
    report
}

fn clone(source: &str, ai: &Path) -> Result<(), String> {
    let parent = ai.parent().ok_or_else(|| format!("no folder above {}", ai.display()))?;
    std::fs::create_dir_all(parent).map_err(|e| format!("couldn't make {}: {e}", parent.display()))?;
    let target = ai.to_str().ok_or_else(|| format!("not a UTF-8 path: {}", ai.display()))?;
    git_network(parent, &["clone", "--quiet", source, target]).map(|_| ())
}

/// git for the library's clone and pull, which run on every AI page open: never waits for a
/// password or a host-key question nobody sees (a missing key fails at once, with ssh's message).
/// Project clones keep using projects::git as before.
fn git_network(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// The real folders: the clone from projects.rs (`chat_dir("_ai")`), links in `$HOME/.claude`.
/// Answers the report and the clone's folder.
pub(crate) fn sync(host: &str) -> Result<(AiSync, PathBuf), String> {
    crate::projects::check_host(host)?;
    let ai = crate::projects::chat_dir("_ai")?;
    let home = std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    let claude = Path::new(&home).join(".claude");
    Ok((sync_at(&format!("git@{host}:ai"), &ai, &claude), ai))
}

/// The two kinds of item: agents are `<name>.md` files, skills are folders.
#[derive(Clone, Copy)]
enum Kind {
    Agents,
    Skills,
}

impl Kind {
    fn folder(self) -> &'static str {
        match self {
            Kind::Agents => "agents",
            Kind::Skills => "skills",
        }
    }

    /// Whether a top-level entry of `ai/<kind>/` is an item. The type isn't followed through a
    /// symlink, so a link in the repo can't make us link to something outside it.
    fn is_item(self, name: &str, kind: std::fs::FileType) -> bool {
        if name.starts_with('.') {
            return false; // hidden, and so ".md" alone too
        }
        match self {
            Kind::Agents => kind.is_file() && name.strip_suffix(".md").is_some_and(|stem| !stem.is_empty()),
            Kind::Skills => kind.is_dir(),
        }
    }
}

/// Link every agent and skill of the clone `ai` into `claude/agents/` and `claude/skills/`, and
/// remove links of ours whose item is gone. Only `state` and `pulled` are left for the caller.
pub(crate) fn link_library(ai: &Path, claude: &Path) -> AiSync {
    // Links point at absolute paths; the canonical one when the clone's path has a symlink in it.
    let root = ai.canonicalize().unwrap_or_else(|_| absolute(ai));
    let roots = [root.clone(), absolute(ai)];
    let mut report = AiSync::default();
    let mut errors = vec![];
    for kind in [Kind::Agents, Kind::Skills] {
        link_kind(kind, &root, &roots, claude, &mut report, &mut errors);
    }
    report.linked.sort();
    report.removed.sort();
    report.clashes.sort();
    report.error = if errors.is_empty() { None } else { Some(errors.join("\n")) };
    report
}

fn absolute(path: &Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Whether the symlink target `target` (as written) is inside one of the clone's `agents/` or
/// `skills/` folders, with no `..` that could lead out of it.
fn is_ours(target: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| {
        ["agents", "skills"].iter().any(|kind| {
            target.strip_prefix(root.join(kind)).is_ok_and(|rest| {
                rest.components().next().is_some() && rest.components().all(|c| matches!(c, Component::Normal(_)))
            })
        })
    })
}

fn link_kind(kind: Kind, root: &Path, roots: &[PathBuf], claude: &Path, report: &mut AiSync, errors: &mut Vec<String>) {
    let name_of = |item: &str| format!("{}/{item}", kind.folder());
    let source = root.join(kind.folder());
    let dest = claude.join(kind.folder());

    // The items in the clone. A folder that can't be read skips the kind: cleaning up after an
    // empty list would take away every link.
    let mut items = BTreeSet::new();
    // The kind folder itself a link (e.g. skills -> ~): read through it, every link would point
    // outside the library. Nothing is linked from it, and links of ours under it are removed below.
    let linked_folder = std::fs::symlink_metadata(&source).is_ok_and(|m| m.file_type().is_symlink());
    if linked_folder {
        errors.push(format!("{} in the AI library is a link, not a folder; {} not linked", kind.folder(), kind.folder()));
    }
    match if linked_folder { Err(std::io::ErrorKind::NotFound.into()) } else { std::fs::read_dir(&source) } {
        Ok(entries) => {
            for entry in entries {
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(e) => {
                        errors.push(format!("Couldn't read {}: {e}", source.display()));
                        return;
                    }
                };
                let (Some(name), Ok(file_type)) = (entry.file_name().to_str().map(String::from), entry.file_type()) else {
                    continue; // a name that isn't UTF-8 can't be named in the report
                };
                if kind.is_item(&name, file_type) {
                    items.insert(name);
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {} // nothing to link; old links go
        Err(e) => {
            errors.push(format!("Couldn't read {}: {e}", source.display()));
            return;
        }
    }

    // The folder links go in: made if missing, used through a symlink (dotfiles), never replaced.
    match std::fs::symlink_metadata(&dest) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if let Err(e) = std::fs::create_dir_all(&dest) {
                errors.push(format!("Couldn't make {}: {e}; {} not linked", dest.display(), kind.folder()));
                return;
            }
        }
        Err(e) => {
            errors.push(format!("Couldn't read {}: {e}; {} not linked", dest.display(), kind.folder()));
            return;
        }
        Ok(_) if !dest.is_dir() => {
            errors.push(format!("{} is not a folder; {} not linked", dest.display(), kind.folder()));
            return;
        }
        Ok(_) => {}
    }

    for item in &items {
        let wanted = source.join(item);
        let at = dest.join(item);
        match std::fs::symlink_metadata(&at) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => match std::os::unix::fs::symlink(&wanted, &at) {
                Ok(()) => report.linked.push(name_of(item)),
                Err(e) => errors.push(format!("Couldn't link {}: {e}", name_of(item))),
            },
            Err(e) => errors.push(format!("Couldn't link {}: {e}", name_of(item))),
            Ok(meta) if !meta.file_type().is_symlink() => report.clashes.push(name_of(item)),
            Ok(_) => match std::fs::read_link(&at) {
                Ok(target) if target == wanted => report.linked.push(name_of(item)),
                Ok(target) if is_ours(&target, roots) => {
                    // ours, pointing at something else: replace it
                    let replaced = std::fs::remove_file(&at).and_then(|_| std::os::unix::fs::symlink(&wanted, &at));
                    match replaced {
                        Ok(()) => report.linked.push(name_of(item)),
                        Err(e) => errors.push(format!("Couldn't link {}: {e}", name_of(item))),
                    }
                }
                Ok(_) => report.clashes.push(name_of(item)), // someone else's link
                Err(e) => errors.push(format!("Couldn't link {}: {e}", name_of(item))),
            },
        }
    }

    // Links of ours whose item is gone (deleted, renamed, or a link to the other kind's folder).
    let entries = match std::fs::read_dir(&dest) {
        Ok(entries) => entries,
        Err(e) => {
            errors.push(format!("Couldn't read {}: {e}", dest.display()));
            return;
        }
    };
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(String::from) else { continue };
        if items.contains(&name) || !entry.file_type().is_ok_and(|t| t.is_symlink()) {
            continue;
        }
        let Ok(target) = std::fs::read_link(entry.path()) else { continue };
        if !is_ours(&target, roots) {
            continue;
        }
        match std::fs::remove_file(entry.path()) {
            Ok(()) => report.removed.push(name_of(&name)),
            Err(e) => errors.push(format!("Couldn't remove the link {}: {e}", name_of(&name))),
        }
    }
}

/// Off the main thread: a clone or pull over SSH would otherwise freeze the window while it runs.
/// The SYNC lock still keeps it to one at a time.
#[cfg(desktop)]
#[tauri::command]
pub async fn ai_sync(host: String) -> Result<AiSync, String> {
    tauri::async_runtime::spawn_blocking(move || sync(&host).map(|(report, _)| report))
        .await
        .map_err(|e| format!("the AI library's link step stopped: {e}"))?
}

/// The phone has no clone and no `~/.claude/`: it edits the library through the server only.
#[cfg(mobile)]
#[tauri::command]
pub fn ai_sync(_host: String) -> Result<AiSync, String> {
    Err("the AI library is linked on the PC".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::git;
    use std::os::unix::fs::symlink;

    /// A temporary folder of its own per test, removed when the test ends (even when it fails).
    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Temp {
            let dir = std::env::temp_dir().join(format!("spaternum-ai-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Temp(dir.canonicalize().unwrap())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn commit(repo: &Path, message: &str) {
        git(repo, &["add", "--all"]).unwrap();
        git(repo, &["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", message])
            .unwrap();
    }

    /// A library with two agents and two skills, plus things that aren't items.
    fn library(ai: &Path) {
        write(&ai.join("agents/writer.md"), "w");
        write(&ai.join("agents/reviewer.md"), "r");
        write(&ai.join("agents/.hidden.md"), "h");
        write(&ai.join("agents/.md"), "x");
        write(&ai.join("agents/notes.txt"), "n");
        write(&ai.join("skills/pdf/SKILL.md"), "p");
        write(&ai.join("skills/deploy/SKILL.md"), "d");
        write(&ai.join("skills/loose.md"), "l");
        write(&ai.join("skills/.cache/x"), "c");
    }

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    const ALL: [&str; 4] = ["agents/reviewer.md", "agents/writer.md", "skills/deploy", "skills/pdf"];

    #[test]
    fn links_every_item_once_and_again_changes_nothing() {
        let t = Temp::new("link");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        library(&ai);
        let first = link_library(&ai, &claude);
        assert_eq!(first.linked, names(&ALL));
        assert!(first.removed.is_empty() && first.clashes.is_empty() && first.error.is_none());
        assert_eq!(std::fs::read_link(claude.join("agents/writer.md")).unwrap(), ai.join("agents/writer.md"));
        assert_eq!(std::fs::read_link(claude.join("skills/pdf")).unwrap(), ai.join("skills/pdf"));
        assert_eq!(std::fs::read_to_string(claude.join("skills/pdf/SKILL.md")).unwrap(), "p");
        let mut made: Vec<_> = std::fs::read_dir(claude.join("agents")).unwrap().map(|e| e.unwrap().file_name()).collect();
        made.sort();
        assert_eq!(made, ["reviewer.md", "writer.md"]);
        assert_eq!(std::fs::read_dir(claude.join("skills")).unwrap().count(), 2);

        let again = link_library(&ai, &claude);
        assert_eq!(again, first);
    }

    #[test]
    fn what_we_didnt_make_is_left_alone() {
        let t = Temp::new("clash");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        library(&ai);
        write(&claude.join("agents/writer.md"), "Mihail's own");
        write(&t.0.join("elsewhere/pdf/SKILL.md"), "other");
        std::fs::create_dir_all(claude.join("skills")).unwrap();
        symlink(t.0.join("elsewhere/pdf"), claude.join("skills/pdf")).unwrap();
        symlink(t.0.join("nowhere"), claude.join("skills/broken")).unwrap();
        std::fs::create_dir_all(claude.join("skills/deploy")).unwrap(); // a real folder of the same name

        let got = link_library(&ai, &claude);
        assert_eq!(got.clashes, names(&["agents/writer.md", "skills/deploy", "skills/pdf"]));
        assert_eq!(got.linked, names(&["agents/reviewer.md"]));
        assert!(got.removed.is_empty() && got.error.is_none());
        assert_eq!(std::fs::read_to_string(claude.join("agents/writer.md")).unwrap(), "Mihail's own");
        assert!(!claude.join("agents/writer.md").is_symlink());
        assert_eq!(std::fs::read_link(claude.join("skills/pdf")).unwrap(), t.0.join("elsewhere/pdf"));
        assert_eq!(std::fs::read_link(claude.join("skills/broken")).unwrap(), t.0.join("nowhere"));
        assert!(!claude.join("skills/deploy").is_symlink());
    }

    #[test]
    fn gone_items_lose_their_links_and_renamed_ones_move() {
        let t = Temp::new("gone");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        library(&ai);
        link_library(&ai, &claude);
        std::fs::remove_file(ai.join("agents/reviewer.md")).unwrap();
        std::fs::rename(ai.join("skills/pdf"), ai.join("skills/pdf-tools")).unwrap();
        // a stale link of ours to another item, and one into skills/ left in agents/
        std::fs::remove_file(claude.join("agents/writer.md")).unwrap();
        symlink(ai.join("agents/old.md"), claude.join("agents/writer.md")).unwrap();
        symlink(ai.join("skills/deploy"), claude.join("agents/deploy")).unwrap();
        // a link with `..` that only looks like ours is not touched
        symlink(ai.join("agents/../../x"), claude.join("agents/sneaky.md")).unwrap();

        let got = link_library(&ai, &claude);
        assert_eq!(got.linked, names(&["agents/writer.md", "skills/deploy", "skills/pdf-tools"]));
        assert_eq!(got.removed, names(&["agents/deploy", "agents/reviewer.md", "skills/pdf"]));
        assert!(got.clashes.is_empty() && got.error.is_none());
        assert_eq!(std::fs::read_link(claude.join("agents/writer.md")).unwrap(), ai.join("agents/writer.md"));
        assert!(claude.join("agents/sneaky.md").is_symlink());
        assert!(!claude.join("skills/pdf").is_symlink());
    }

    #[test]
    fn a_kind_that_cant_be_linked_doesnt_stop_the_other() {
        let t = Temp::new("kinds");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        library(&ai);
        write(&claude.join("skills"), "a file, not a folder");
        let got = link_library(&ai, &claude);
        assert_eq!(got.linked, names(&["agents/reviewer.md", "agents/writer.md"]));
        let error = got.error.unwrap();
        assert!(error.contains("skills") && error.contains("not a folder"), "{error}");
        assert_eq!(std::fs::read_to_string(claude.join("skills")).unwrap(), "a file, not a folder");

        // agents/ through a symlink (dotfiles): used, not replaced; skills/ missing in the clone
        let t2 = Temp::new("kinds2");
        let (ai, claude) = (t2.0.join("ai"), t2.0.join("claude"));
        write(&ai.join("agents/a.md"), "a");
        std::fs::create_dir_all(t2.0.join("dotfiles/agents")).unwrap();
        std::fs::create_dir_all(&claude).unwrap();
        symlink(t2.0.join("dotfiles/agents"), claude.join("agents")).unwrap();
        let got = link_library(&ai, &claude);
        assert_eq!(got.linked, names(&["agents/a.md"]));
        assert!(got.error.is_none());
        assert!(claude.join("agents").is_symlink());
        assert!(t2.0.join("dotfiles/agents/a.md").is_symlink());
        assert!(claude.join("skills").is_dir());
    }

    #[test]
    fn a_link_that_cant_be_made_is_named_and_the_rest_go_on() {
        use std::os::unix::fs::PermissionsExt;
        let t = Temp::new("perm");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        library(&ai);
        std::fs::create_dir_all(claude.join("agents")).unwrap();
        std::fs::set_permissions(claude.join("agents"), std::fs::Permissions::from_mode(0o555)).unwrap();
        let writable = std::fs::write(claude.join("agents/probe"), "").is_ok(); // root ignores modes
        let got = link_library(&ai, &claude);
        std::fs::set_permissions(claude.join("agents"), std::fs::Permissions::from_mode(0o755)).unwrap();
        if writable {
            return;
        }
        assert_eq!(got.linked, names(&["skills/deploy", "skills/pdf"]));
        let error = got.error.unwrap();
        assert!(error.contains("Couldn't link agents/reviewer.md: ") && error.contains("\nCouldn't link agents/writer.md: "), "{error}");
    }

    #[test]
    fn is_ours_needs_a_name_inside_agents_or_skills() {
        let roots = [PathBuf::from("/h/ai")];
        assert!(is_ours(Path::new("/h/ai/agents/a.md"), &roots));
        assert!(is_ours(Path::new("/h/ai/skills/pdf"), &roots));
        for not in ["/h/ai/agents", "/h/ai/other/a.md", "/h/ai/agents/../x", "agents/a.md", "/h/aix/agents/a.md"] {
            assert!(!is_ours(Path::new(not), &roots), "{not}");
        }
    }

    /// A "server" repo with the library, as the Pi's `git@pi:ai` would be.
    fn server(root: &Path) -> PathBuf {
        let server = root.join("server");
        std::fs::create_dir_all(&server).unwrap();
        git(&server, &["init", "--quiet", "--initial-branch=main"]).unwrap();
        library(&server);
        commit(&server, "library");
        server
    }

    #[test]
    fn sync_clones_pulls_and_links() {
        let t = Temp::new("sync");
        let source = server(&t.0);
        let (ai, claude) = (t.0.join("pc/ai"), t.0.join("claude"));
        let src = source.to_str().unwrap();

        // missing → cloned and linked
        let got = sync_at(src, &ai, &claude);
        assert_eq!((got.state, got.pulled, got.error.as_deref()), ("clean", true, None));
        assert_eq!(got.linked, names(&ALL));

        // clean and behind → pulled, new item linked
        write(&source.join("agents/planner.md"), "p");
        commit(&source, "planner");
        let got = sync_at(src, &ai, &claude);
        assert!(got.pulled && got.error.is_none());
        assert!(got.linked.contains(&"agents/planner.md".to_string()));
        assert!(claude.join("agents/planner.md").is_symlink());

        // not committed → not pulled, links unchanged
        write(&source.join("agents/later.md"), "l");
        commit(&source, "later");
        write(&ai.join("agents/draft.md"), "d");
        let got = sync_at(src, &ai, &claude);
        assert_eq!(got, AiSync { state: "unpushed", ..Default::default() });
        assert!(!ai.join("agents/later.md").exists() && !claude.join("agents/draft.md").exists());

        // committed, not pushed → still not pulled
        commit(&ai, "draft");
        let got = sync_at(src, &ai, &claude);
        assert_eq!(got.state, "unpushed");
        assert!(!ai.join("agents/later.md").exists() && !claude.join("agents/draft.md").exists());
    }

    #[test]
    fn a_server_out_of_reach_changes_nothing() {
        let t = Temp::new("offline");
        let source = server(&t.0);
        let (ai, claude) = (t.0.join("pc/ai"), t.0.join("claude"));

        // no clone and no server: missing, nothing linked
        let got = sync_at(t.0.join("nowhere").to_str().unwrap(), &ai, &claude);
        assert_eq!(got.state, "missing");
        assert!(got.error.unwrap().starts_with("Couldn't get the AI library on this PC: "));
        assert!(!ai.exists() && !claude.exists());

        // a clone, then the server goes away: error, links as they were
        sync_at(source.to_str().unwrap(), &ai, &claude);
        std::fs::rename(&source, t.0.join("moved")).unwrap();
        let got = sync_at(source.to_str().unwrap(), &ai, &claude);
        assert_eq!((got.state, got.pulled), ("clean", false));
        assert!(got.error.unwrap().starts_with("Couldn't pull the AI library: "));
        assert_eq!(got.linked, names(&ALL));
        assert!(got.removed.is_empty());
    }

    #[test]
    fn a_folder_that_isnt_a_clone_is_not_used() {
        let t = Temp::new("notgit");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        library(&ai);
        let got = sync_at("unused", &ai, &claude);
        assert_eq!(got.state, "missing");
        assert!(got.error.unwrap().contains("is not a git clone"));
        assert!(!claude.exists());
    }

    #[test]
    fn the_report_keeps_the_contract_shape() {
        let json = serde_json::to_value(AiSync { state: "clean", ..Default::default() }).unwrap();
        let keys: Vec<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys, ["clashes", "error", "linked", "pulled", "removed", "state"]); // serde_json sorts them
    }

    // --- security review (ai-menu): a malicious or broken library -------------------------------

    /// Every symlink directly in `dir`, with where it finally resolves.
    fn resolved_links(dir: &Path) -> Vec<(PathBuf, PathBuf)> {
        let mut out = vec![];
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            if entry.file_type().unwrap().is_symlink() {
                out.push((entry.path(), entry.path().canonicalize().unwrap_or_default()));
            }
        }
        out
    }

    /// git stores symlinks, so the library's own `skills` (or `agents`) can be a link out of the
    /// clone (`skills -> /home/<user>`). read_dir follows it and every folder there becomes a
    /// "skill" linked into ~/.claude/skills, resolving outside the library. The server refuses a
    /// linked agents/ or skills/ (library.NotAFolder); the PC should too, and link nothing.
    #[test]
    fn a_linked_skills_folder_in_the_clone_links_nothing_outside_it() {
        let t = Temp::new("sec-linked-skills");
        let (ai, claude, home) = (t.0.join("ai"), t.0.join("claude"), t.0.join("home"));
        write(&home.join(".ssh/id_rsa"), "PRIVATE");
        write(&home.join("Documents/x"), "x");
        std::fs::create_dir_all(&ai).unwrap();
        symlink(&home, ai.join("skills")).unwrap();
        let got = link_library(&ai, &claude);
        let root = ai.canonicalize().unwrap();
        for (link, target) in resolved_links(&claude.join("skills")) {
            assert!(target.starts_with(&root), "{} resolves outside the library: {}", link.display(), target.display());
        }
        assert!(got.linked.is_empty(), "{:?}", got.linked);
    }

    #[test]
    fn a_linked_agents_folder_in_the_clone_links_nothing_outside_it() {
        let t = Temp::new("sec-linked-agents");
        let (ai, claude, outside) = (t.0.join("ai"), t.0.join("claude"), t.0.join("outside"));
        write(&outside.join("notes.md"), "someone else's file, read by Claude as an agent");
        std::fs::create_dir_all(&ai).unwrap();
        symlink(&outside, ai.join("agents")).unwrap();
        let got = link_library(&ai, &claude);
        let root = ai.canonicalize().unwrap();
        for (link, target) in resolved_links(&claude.join("agents")) {
            assert!(target.starts_with(&root), "{} resolves outside the library: {}", link.display(), target.display());
        }
        assert!(got.linked.is_empty(), "{:?}", got.linked);
    }

    /// A kind folder that becomes a link later: the error says so, and the links made before go
    /// (read through the link they'd point outside the library); the other kind is still linked.
    #[test]
    fn a_kind_folder_turned_into_a_link_is_named_and_its_old_links_go() {
        let t = Temp::new("sec-folder-becomes-link");
        let (ai, claude, outside) = (t.0.join("ai"), t.0.join("claude"), t.0.join("outside"));
        library(&ai);
        link_library(&ai, &claude);
        std::fs::create_dir_all(outside.join("pdf")).unwrap();
        std::fs::remove_dir_all(ai.join("skills")).unwrap();
        symlink(&outside, ai.join("skills")).unwrap();
        let got = link_library(&ai, &claude);
        assert_eq!(got.linked, names(&["agents/reviewer.md", "agents/writer.md"]));
        assert_eq!(got.removed, names(&["skills/deploy", "skills/pdf"]));
        assert!(got.error.as_deref().is_some_and(|e| e.contains("skills in the AI library is a link")), "{:?}", got.error);
    }

    /// Links inside the kind folders (an agent file or a skill folder that is itself a symlink,
    /// e.g. to ~/.ssh) are not items: nothing is linked through them.
    #[test]
    fn items_that_are_links_in_the_clone_are_skipped() {
        let t = Temp::new("sec-item-links");
        let (ai, claude, home) = (t.0.join("ai"), t.0.join("claude"), t.0.join("home"));
        write(&home.join(".ssh/id_rsa"), "PRIVATE");
        write(&home.join(".bashrc"), "rc");
        write(&ai.join("agents/ok.md"), "ok");
        std::fs::create_dir_all(ai.join("skills")).unwrap();
        symlink(home.join(".ssh"), ai.join("skills/ssh")).unwrap();
        symlink(home.join(".bashrc"), ai.join("agents/bashrc.md")).unwrap();
        symlink("../../home/.bashrc", ai.join("agents/rel.md")).unwrap();
        let got = link_library(&ai, &claude);
        assert_eq!(got.linked, names(&["agents/ok.md"]));
        assert!(std::fs::symlink_metadata(claude.join("skills/ssh")).is_err());
        assert!(std::fs::symlink_metadata(claude.join("agents/bashrc.md")).is_err());
        assert_eq!(std::fs::read_to_string(home.join(".bashrc")).unwrap(), "rc");
    }

    /// Odd item names can only make links inside ~/.claude/<kind>: read_dir never answers `.` or
    /// `..`, a name can't hold `/`, and hidden names are skipped. Real files of the user are never
    /// replaced or removed, even when a later sync no longer has the item.
    #[test]
    fn odd_names_never_reach_outside_claude_or_replace_real_files() {
        let t = Temp::new("sec-names");
        let (ai, claude) = (t.0.join("ai"), t.0.join("claude"));
        for name in ["..md", "...md", "-rf.md", " .md", "a b.md", "$(id).md", "x\\n.md", "\u{202e}dm.md"] {
            write(&ai.join("agents").join(name), "a");
        }
        write(&ai.join("skills/..../SKILL.md"), "s");
        write(&ai.join("skills/-n/SKILL.md"), "s");
        write(&claude.join("agents/-rf.md"), "the user's own");
        write(&t.0.join(".bashrc"), "rc");
        let got = link_library(&ai, &claude);
        assert!(got.error.is_none(), "{:?}", got.error);
        assert_eq!(got.clashes, names(&["agents/-rf.md"]));
        for kind in ["agents", "skills"] {
            for entry in std::fs::read_dir(claude.join(kind)).unwrap().flatten() {
                assert_eq!(entry.path().parent().unwrap(), claude.join(kind));
            }
        }
        // the items go away: only our links are removed
        std::fs::remove_dir_all(ai.join("agents")).unwrap();
        std::fs::remove_dir_all(ai.join("skills")).unwrap();
        link_library(&ai, &claude);
        assert_eq!(std::fs::read_to_string(claude.join("agents/-rf.md")).unwrap(), "the user's own");
        assert_eq!(std::fs::read_dir(claude.join("agents")).unwrap().count(), 1);
        assert_eq!(std::fs::read_to_string(t.0.join(".bashrc")).unwrap(), "rc");
    }

    #[test]
    fn a_bad_host_is_refused_before_anything_runs() {
        assert!(sync("a;rm -rf").is_err());
    }
}
