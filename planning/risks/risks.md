# Risks — Spaternum

## Microphone access in Tauri's Android webview
- **Likelihood:** medium · **Impact:** high
- Tauri on Android is younger than on desktop; the webview's mic permission request may not reach Android's runtime prompt.
- **Mitigation:** phase 0 prototype tests this first ([[voice-recorder-prototype_spec]]). Fallbacks: small native permission plugin, PWA served by the server, or a native recorder.
- **Status (2026-10-20): resolved** — works once the manifest declares `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` ([[2026-10-20-prototype-go-tauri-android]]).

## Scope creep
- **Likelihood:** high · **Impact:** high
- A "whole workspace" project can stall on endless modules and never ship.
- **Mitigation:** one module end to end before starting the next; phases in [[PRD]].

## Pi performance for AI work
- **Likelihood:** high · **Impact:** medium
- No GPU; embeddings and transcription will be slow.
- **Mitigation:** run them as background jobs; move heavy AI to the home server.

## WebKitGTK quirks on the Linux desktop
- **Likelihood:** medium · **Impact:** low
- Tauri uses the system webview; Monaco or layout may render slightly differently.
- **Mitigation:** test early in the desktop phase; Electron remains a fallback for desktop only.

## Gradle / JDK compatibility
- **Likelihood:** low (mitigated) · **Impact:** medium
- System JDK 27 is likely too new for Tauri's Gradle.
- **Mitigation:** `JAVA_HOME` points to Android Studio's JDK 21 ([[TECH]]).

## Offline conflicts
- **Likelihood:** low · **Impact:** low
- Latest-write-wins can drop an edit made on two devices at once.
- **Mitigation:** single user; acceptable. Revisit only if it bites.

## RxDB in Tauri's webview (sync)
- **Likelihood:** medium · **Impact:** high
- Not yet tested in Tauri on Android or WebKitGTK; IndexedDB persistence in the Android webview unverified; licensing claims come mostly from RxDB's own site.
- **Mitigation:** sync spike before phase 1 ([[2026-10-21-sync-rxdb]]). Fallback: own sync (SQLite via Tauri + outbox) behind the same pull/push endpoints — server side stays the same.
- **Status (2026-10-21): resolved** — spike passed on PC and phone ([[sync-spike_spec]]).

## Local files on Android
- **Likelihood:** high (confirmed) · **Impact:** low
- Direct path writes to shared storage (`Documents/`) are blocked by scoped storage; files in app storage are deleted on uninstall.
- **Mitigation:** server is the source of truth, so app storage is only a cache. Decide before voice notes: app storage only, "All files access", Storage Access Framework, or MediaStore ([[voice-recorder-prototype_spec]] Results).
- **Status (2026-10-21): decided** — app storage on Android, `~/Documents/Spaternum` on the PC; the app shows which recordings aren't uploaded yet ([[2026-10-21-local-files-location]]).

## Recording on the Linux desktop (WebKitGTK)
- **Likelihood:** medium · **Impact:** medium
- Phase 0 only tested recording on Android. WebKitGTK records through GStreamer; webm/Opus may be unsupported, or the mic permission request may not be granted inside Tauri.
- **Mitigation:** run the phase 0 prototype on the PC before building voice notes ([[voice-notes_spec]]). Fallbacks: ogg/Opus on the PC, install the missing GStreamer plugin, or no PC recording in phase 1.
- **Status (2026-10-21): avoided** — recording is Android-only; the PC views and listens ([[voice-notes_spec]]).

## Backups on the same disk as the data
- **Likelihood:** low · **Impact:** high
- Database, audio and backups all live on the Pi's one HDD. Backups protect against mistakes and bad updates, not against the disk dying or the Pi being lost.
- **Mitigation:** for now, accepted (only hardware available). Later: copy backups to a second disk or the PC, then schedule them ([[deploy_spec]]).

## Claude Code automation terms
- **Likelihood:** unknown · **Impact:** medium
- Calling Claude Code headless from the server on a Pro subscription may not be allowed.
- **Mitigation:** check Anthropic's terms before building on it; for now Claude Code runs interactively on the PC only.

## Phone chat links rely on Claude Code's own files
- **Likelihood:** medium · **Impact:** low
- The phone opens each PC chat's Remote Control session through ids the PC app reads from `~/.claude/sessions/<pid>.json`, Claude Code's own state, not a documented interface. Chat titles depend on `--name`, since `--remote-control`'s name argument didn't set the local name (Claude Code 2.1.354, 2026-12-22). A Claude Code update can change either.
- **Mitigation:** if the files change, the phone shows no chat icons and nothing else breaks; the reading is in one place (`chats.rs`, `link_from`) with tests. Our own remote keyboard ([[tasks]], Ideas) would remove the dependency ([[projects_spec]], Phone).

## Project watcher reads git's own files
- **Description:** live file updates come from a server thread that reads each project's `.git/HEAD` and refs every 2 s instead of running git. A git version that stores refs differently (reftable) would stop the events without an error.
- **Likelihood:** low (reftable isn't the default)
- **Impact:** medium (devices stop updating by themselves; saves still work and a refused save is still caught)
- **Mitigation:** the watcher logs a "moved" line for every change, so silence in the logs during edits is the sign; then switch `read_head` to `git rev-parse`.

## Instagram needs a public address for media
- **Likelihood:** high (stated in the docs) · **Impact:** medium
- Instagram fetches each picture or video from a public URL while publishing ("hosted on a publicly accessible server at the time of the attempt"). The server is reachable only through Tailscale, so Instagram can't reach its files.
- **Mitigation:** decided in the social media spike ([[social-media_spec]]): open only the media path for a moment (Tailscale Funnel), or upload to a temporary public host. Whatever is opened must not expose the rest of the server ([[2026-10-20-auth-tailscale-api-token]]).

## LinkedIn sign-in runs out every 60 days
- **Likelihood:** high (stated in the docs) · **Impact:** low
- Self-serve LinkedIn apps get no refresh tokens, so the access token dies after 60 days and planned posts fail until Mihail signs in again.
- **Mitigation:** the workspace warns some days before the token runs out, and a failed post shows its error and can be sent again ([[social-media_spec]]).

## Social media videos fill the Pi's disk
- **Likelihood:** medium · **Impact:** medium
- Media files may be up to 2 GB each and share the Pi's one HDD with the database, recordings and backups. A full disk stops every module, not only Social media.
- **Mitigation:** the workspace shows how much space media uses; a posted video's file can be removed once it's on the platform. Revisit the cap if space runs low ([[social-media_spec]], [[deploy_spec]]).

## Related
[[PRD]] · [[TECH]] · [[tasks]] · [[voice-notes_spec]] · [[deploy_spec]] · [[projects_spec]] · [[social-media_spec]] · [[2026-10-20-auth-tailscale-api-token]]
