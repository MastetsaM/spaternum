//! PC: the AI library's link step (ai-menu_spec.md, Agents and skills). `ai_sync` gets the PC's `ai/`
//! clone (`~/Documents/Spaternum/ai/`), pulls it when it's clean, and links each agent and skill into
//! `~/.claude/agents/` and `~/.claude/skills/`, one link per item, never touching what it didn't link.
//!
//! Contract stage (ai-menu/00-contract_spec.md): the command and its answer's shape only; the stub
//! does nothing. ai-menu/02-pc_spec.md fills it.

use serde::Serialize;

/// What the link step did. Names are `agents/<name>.md` and `skills/<name>`, sorted.
#[derive(Debug, PartialEq, Serialize)]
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

#[cfg(desktop)]
#[tauri::command]
pub fn ai_sync(host: String) -> Result<AiSync, String> {
    let _ = host;
    Ok(AiSync {
        state: "missing",
        pulled: false,
        linked: vec![],
        removed: vec![],
        clashes: vec![],
        error: Some("not built yet".into()),
    })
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

    #[test]
    fn the_stub_answers_the_contract_shape() {
        let got = ai_sync("pi".into()).unwrap();
        assert_eq!(got.state, "missing");
        assert!(!got.pulled && got.linked.is_empty() && got.removed.is_empty() && got.clashes.is_empty());
        let json = serde_json::to_value(&got).unwrap();
        let keys: Vec<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys, ["clashes", "error", "linked", "pulled", "removed", "state"]); // serde_json sorts them
        assert_eq!(json["error"], "not built yet");
    }
}
