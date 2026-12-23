# Sub-spec 03 — Client: the AI page, New agent / New skill, main chats in the report

Part of [[ai-menu_spec]] (sections "The AI page", "Agents and skills" → New agent / New skill, "Main chats, phone"). Fills the empty `AiScreen` from [[ai-menu/00-contract_spec]] with the project page's own pieces, adds the two buttons, shows what the PC's link step did, and makes the PC's chat report carry main chats.

**Branch:** `feature/ai-menu-client`, from `feature/ai-menu` after the contract is merged (and rebased on `main`). Runs at the same time as 01 and 02; shares no file with them.

## Owned files
- `src/client/src/screens/AiScreen.tsx`: the page.
- `src/client/src/ai/ai.ts`: adds the rules below next to the contract's calls (those keep their signatures).
- `src/client/src/ai/ai_test.ts` (new).
- `src/client/src/projects/remote.ts`: only `startChatReports` and a new pure `splitReport`; `src/client/src/projects/remote_test.ts`: cases added.
- `src/client/src/App.css`: one new section at the end, `/* ---- AI (ai-menu_spec.md) ---- */`, with its own phone rules inside it.
- Its Results section in this file.

## Forbidden files
`screens/ProjectScreen.tsx`, `ProjectTabs.tsx`, `ProjectReader.tsx`, `PhoneChat.tsx`, `ChatTerminal.tsx`, `projects/files.ts`, `chats.ts`, `openFiles.ts`, `liveFile.ts`, `pc.ts`, `sync/**`, `layout/**`, `App.tsx`, `api/**` (schema included: the contract generated it), `src-tauri/**`, `src/server/**`, `package.json`, `pnpm-lock.yaml`. No new packages. If a reused component needs a change, stop and report: that's a contract change.

## Test setup
- `TEST_DATABASE=spaternum_test_ai_client` (only if a server is started). API on 8782, Vite on 1452 (`pnpm vite --port 1452 --strictPort`).
- Scratch: `/tmp/claude-1000/s/199564278749/scratchpad/ai-menu-client/`.
- Checks: `pnpm test`, `pnpm build`, and a render check of `/#/ai` at PC and phone widths in offscreen WebKit with Tauri stubbed and the server's answers faked in the page (the memory note "Check the PC app myself"); read the client error log afterwards. Never the real Pi.

## What it builds
**The page (`AiScreen.tsx`)**, laid out like `ProjectScreen` but with no project row:
- Header: `Layout title="AI"`, no ← back.
- Tree: `GET /api/ai/tree`, shown with the exported `FileTree` (`projectId = AI_ID`, `href = path => "/ai?file=" + …`) in the tool panel and in the main area while no file is shown. Read again on any live files event for `"ai"` (and on `reconnect`), so an agent made on the phone appears on the PC.
- Open files: `?file=` and `loadTabs(AI_ID)` / `keepTabs` / `openTab` / `closeTab`, the same plumbing as `ProjectScreen` (copied, about twenty lines: `ProjectScreen` is not changed here).
- Reader: `<ProjectReader projectId={AI_ID} path=… />` (reads and saves through `/api/ai` by the contract's `repoApi`; live reload as for projects).
- **PC:** `<ProjectTabs project={{ folder: AI_FOLDER, name: AI_NAME }} …>` with no Board props: Files, the main chats, + New chat, Open in a window, End chat, side by side.
- **Phone:** `<PhoneChat projectId={AI_ID} folder={AI_FOLDER} />`, then the file tabs row (`FileTabButtons`, no Board button), then the reader or the files.
- Errors: a failed tree read shows the server's message with **Retry** (as the project page); the `404` "The AI library isn't set up on the server (files/ai/)." shows as is.

**New agent / New skill** (tool panel, above "Files", PC and phone):
- Each button opens an inline row: a text box (placeholder `agent-name` / `skill-name`), **Create** and **Cancel**. Enter creates, Esc cancels.
- `validName(name)` (in `ai.ts`, the server's rule: 1–64, `a–z 0–9 -`, no `-` at either end, trimmed) is checked first; a bad name shows the reason without asking the server. The server's `409`/`422` text is shown as it comes.
- On `201`: read the new file (`readFile(settings, AI_ID, path)`), `keepDraft(AI_ID, path, text, version)` so the reader opens it already in the text box, read the tree again, then go to `/ai?file=<path>`. If that read fails, go there anyway; the file opens to read and the line "Made. Press ✎ to edit." shows.
- Buttons are off while a create runs and while offline.

**What the PC's link step did** (PC only, tool panel, under the tree):
- `aiSync(settings)` runs when the page opens and again on a live files event for `"ai"` (one at a time; an event during a run makes one more run after it).
- `syncMessage(result)` (pure, in `ai.ts`) gives the lines:
  - all fine: "Agents and skills are linked for every Claude Code chat on this PC."
  - `clashes`: "Left alone in ~/.claude (not made by the app): <names>."
  - `removed`: "Unlinked, gone from ai/: <names>."
  - `unpushed`: "This PC's ai/ has changes that aren't on the server, so it wasn't pulled and the links stay as they were. Commit and push them first."
  - `error`: the error text as is (shown in `--error`).
- A Tauri call that throws (e.g. before 02 is merged) shows "Couldn't link the AI library on this PC: <error>"; the page still works.

**Main chats in the report** (`remote.ts`):
- `splitReport(links)`: links whose `folder` is `AI_FOLDER` go to `main` as `{session, remote}`; the rest stay in `chats` as now.
- `startChatReports` sends `{chats, main}`. When the answer has `start_main: true`, it starts one: `nextChat(AI_FOLDER, await listChats(AI_FOLDER))`, `chat_start` with `remoteTitle(AI_NAME, AI_FOLDER, session)`, in its own try so a failure doesn't stop the projects' starts (and theirs don't stop it), and reports again 5 s later as it does for projects.

## Acceptance criteria
1. `/#/ai` opens from the rail (PC) and the bottom bar (phone) and shows the `ai/` tree in the tool panel (render check).
2. A file opens, edits and saves (reuse: checked in the render check with a faked server: the `PUT` goes to `/api/ai/file`); a live files event for `"ai"` with that path reloads it; a files event for a project doesn't touch the AI page.
3. PC: the tab row shows Files, + New chat, and the chats `listChats("_ai")` gives; no Board button (render check).
4. Phone: the chat row reads `/api/ai/chats` and + posts `/api/ai/chats/new` (render check with the fake).
5. New agent / New skill: `validName` tests (good: `a`, `my-agent`, `x1`; bad: empty, `A`, `a_b`, `-a`, `a-`, 65 characters, `a/b`, `..`); a good name posts once, then shows the file in the text box; a refused name shows the reason.
6. `syncMessage` gives each line above (tests).
7. `splitReport` puts `_ai` links in `main` only and project links in `chats` only (tests); a project page never lists a main chat and the AI page never a project chat (by the server's split, criterion 7 of the parent).
8. `pnpm test` and `pnpm build` pass; Projects' tests unchanged.

## Error and failure paths
- Server down or offline: tree error with Retry; reader and buttons behave as on a project page.
- PC app off (phone): `PhoneChat` already turns + off and says "The PC app is off: chats run there."
- No tmux, or the `ai/` clone missing on the PC: `listChats` fails quietly (no chat tabs); a chat tab shows the attach error; the sync line says why the clone couldn't be made.
- `ai/` clone with unpushed changes: the sync line above.
- Phone without Remote Control (a chat with no session yet): it has no icon until its session appears, as for projects.
- Git error on save or create: the server's message.

## Must keep working
The project page (both widths), project chats in the report, the Board tab.

## Edge cases
- `?file=` naming a file not in `ai/`: the reader shows the server's `404`, as for projects.
- Two devices make the same name: the second gets `409` with the reason.
- A main chat ended on the PC leaves the phone's row within about 10 s (as projects).
- The phone's "+" message mentions "Trust this folder?" for a project; for the first main chat it applies the same way (accepted wording, see Choices).

## Out of scope
The full agent/skill form, deleting or renaming, per-project picking, our own phone terminal.

## Device check (Mihail's PC and phone)
1. Phone: AI in the bottom bar; the `ai/` tree in the drawer; open `shared.md`, edit, save; on the PC the open copy reloads.
2. Phone: New agent "test-agent" → opens in the text box; save; on the PC it shows in the tree and, after the page's sync, in `/agents` of a project chat. Delete it afterwards with git or a chat.
3. Phone: + with the PC app running → an "AI" icon appears within about 20 s and opens in the Claude app; with the PC app closed, + is off and the page says so.
4. PC: the sync line after opening the AI page; make the `ai/` clone dirty and open the page again: the "wasn't pulled" line.

## Choices made overnight
- **The tree reloads on `ai` files events** (the project page doesn't): a New agent made elsewhere has to appear.
- **Opening the new file in the text box through `keepDraft`** (no change to `ProjectReader`).
- **The client checks the name too**, with the same rule and words as the server, so a typo doesn't need the network.
- **The link step runs on opening the AI page and on `ai` files events while it's open** (PC); not in the background on other pages.
- **The tab plumbing is copied from `ProjectScreen`** rather than shared, so `ProjectScreen` (changed by agile-dashboard tonight) isn't touched again.
- **The phone's "+ didn't start" message stays as Projects words it** (it names "Trust this folder?", which is right for a first main chat too).
- **UI text:** "New agent", "New skill", "Create", "Cancel", placeholders `agent-name` / `skill-name`, "Made. Press ✎ to edit.", and the sync lines above.

## Results
Built 2026-12-23 on `feature/ai-menu-client`.
- **Built:** `AiScreen` (tree in the tool panel and the main area, open-file tabs copied from `ProjectScreen`, `ProjectReader`, `ProjectTabs` on the PC with no Board, `PhoneChat` + file tabs on the phone, tree error with Retry); New agent / New skill (inline row, Enter / Esc, `validName` first, server's `409`/`422` text, draft opened in the text box, "Made. Press ✎ to edit." when the read fails, off while busy or offline); the link step's lines under the tree (PC, one run at a time plus one more); `splitReport` and `start_main` in `startChatReports`.
- **Tests:** `ai/ai_test.ts` (`validName`, `syncMessage`, `syncFailed`, `aiErrorMessage`); `remote_test.ts` adds `splitReport` and a faked `startChatReports` round (both lists sent, a failing project start doesn't stop the others or the main chat, report again after 5 s).
- **Render check** (offscreen WebKit, Tauri and the server faked, `/#/ai` at 1300 and 400 px): tree, open, edit, save (`PUT /api/ai/file`); an `ai` files event reloads the open file and the tree and reruns the link step, a project's event touches nothing; chat tabs 1, 2 and +, no Board; phone row reads `/api/ai/chats`, + posts `/api/ai/chats/new`; bad name refused with no request, taken name shows the server's `409`, a good one opens in the text box; no library (`404` text + Retry), server down, `ai_sync` throwing, unpushed clone; the project page at both widths as before. No errors from the app.
- **Changed from the text above:** each project start in `startChatReports` now has its own try too (before, one failing start skipped the rest).
- **Choices:** a missing clone with no error says "The AI library isn't on this PC yet."; the "all linked" line shows only when no other line does; the server-down text is "The AI page needs the server — it isn't reachable."; the link lines sit under a "This PC" label, "Linking agents and skills…" while the first run goes; the buttons carry lucide `Bot` / `Sparkles` icons; the chat tabs and phone chat row show even when the tree fails.

## Related
[[ai-menu_spec]] · [[ai-menu/00-contract_spec]] · [[ai-menu/01-server_spec]] · [[ai-menu/02-pc_spec]] · [[projects_spec]] · [[ui-design_spec]] · [[CONTEXT]]
