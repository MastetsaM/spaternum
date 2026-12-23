// Settings (settings_spec.md): the connection, Claude access, this device, the server, local data. The connection
// is the first thing shown until it is saved; later Settings opens from the rail gear (PC), the ☰ drawer (phone) or Home.

import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { ApiError, call } from "../api/client";
import { loadSettings, normalizeServer, saveSettings, type Settings } from "../api/settings";
import { Layout } from "../layout/Layout";
import { DEFAULTS, saveWidths } from "../layout/widths";
import { getRateStatus } from "../money/api";
import type { RateStatus } from "../money/types";
import { ratesLine } from "../settings/server";
import { accessError, getAccess, handToChats, newToken, ON_PC, setAccess, type Access } from "../settings/claude";
import { getDb } from "../sync/db";
import { useStatus } from "../sync/status";

type Check = { ok: boolean; message: string } | null;

async function testConnection(settings: Settings): Promise<Check> {
  try {
    const health = await fetch(`${settings.server}/health`);
    if (!health.ok) return { ok: false, message: `Server answered ${health.status}` };
  } catch {
    return { ok: false, message: "Server not reachable — check the address and Tailscale" };
  }
  try {
    await call(settings, "/api/archive?type=none"); // any /api route checks the token
    return { ok: true, message: "Connected" };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { ok: false, message: "Token rejected" };
    return { ok: false, message: `Server error: ${e}` };
  }
}

export function SettingsScreen() {
  const saved = loadSettings();
  const [server, setServer] = useState(saved?.server ?? "");
  const [token, setToken] = useState(saved?.token ?? "");
  const [check, setCheck] = useState<Check>(null);
  const { tokenRejected } = useStatus();

  const settings = { server: normalizeServer(server), token: token.trim() };
  const complete = settings.server !== "" && settings.token !== "";

  async function save() {
    saveSettings(settings);
    // Restart with the new settings: the database and sync open once, at start
    window.location.hash = "#/home";
    window.location.reload();
  }

  const form = (
    <form className="settings" onSubmit={(e) => e.preventDefault()}>
      {!saved && <p>Connect to your Spaternum server.</p>}
      {tokenRejected && <p className="error">The server rejected the token. Enter the current one.</p>}
      <label>
        Server address
        <input
          value={server}
          onChange={(e) => setServer(e.target.value)}
          placeholder="raspberrypi.your-tailnet.ts.net"
          autoCapitalize="off"
          autoCorrect="off"
        />
      </label>
      <label>
        API token
        <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" />
      </label>
      <div className="buttons">
        <button type="button" disabled={!complete} onClick={async () => setCheck(await testConnection(settings))}>
          Test connection
        </button>
        <button type="button" disabled={!complete} onClick={save}>
          Save
        </button>
      </div>
      {check && <p className={check.ok ? "ok" : "error"}>{check.message}</p>}
      {saved && <ClaudeAccess settings={saved} />}
      {saved && <ThisDevice />}
      {saved && <ServerInfo settings={saved} />}
      {saved && <LocalData />}
    </form>
  );

  // Before the first save there's nothing else to show: no rail, no panels
  return saved ? <Layout title="Settings">{form}</Layout> : <div className="first-start">{form}</div>;
}

/** How many items each local collection holds — shows that sync works. */
function LocalData() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let subscriptions: { unsubscribe(): void }[] = [];
    getDb().then((db) => {
      subscriptions = (["note_folders", "notes", "note_recordings"] as const).map((name) =>
        db[name].count().$.subscribe((n) => setCounts((c) => ({ ...c, [name]: n }))),
      );
    });
    return () => subscriptions.forEach((s) => s.unsubscribe());
  }, []);
  return (
    <p className="muted">
      On this device: {counts.note_folders ?? "…"} folders, {counts.notes ?? "…"} notes,{" "}
      {counts.note_recordings ?? "…"} recordings
    </p>
  );
}

/** Claude's access to the boards: the switch, Copy token (PC) and New token. Online only. */
function ClaudeAccess({ settings }: { settings: Settings }) {
  const [access, setAccessState] = useState<Access | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setError("");
    getAccess(settings).then(
      (a) => current && setAccessState(a),
      (e) => current && setError(accessError(e)),
    );
    return () => {
      current = false;
    };
  }, [settings.server, settings.token, attempt]);

  async function change(run: () => Promise<Access>) {
    setBusy(true);
    setError("");
    try {
      const answer = await run();
      setAccessState(answer);
      await handToChats(settings, answer);
    } catch (e) {
      setError(accessError(e));
    } finally {
      setBusy(false);
      setConfirmNew(false);
    }
  }

  async function copy() {
    if (!access?.token) return;
    try {
      await navigator.clipboard.writeText(access.token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy to the clipboard.");
    }
  }

  return (
    <section className="settings-section">
      <h2>Claude access</h2>
      {access && (
        <>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={access.on}
              disabled={busy || access.from_env}
              onChange={(e) => void change(() => setAccess(settings, e.target.checked))}
            />
            Let Claude chats use the boards
          </label>
          {access.from_env && <p className="muted">Set on the server (CLAUDE_TOKEN in ops/.env).</p>}
          {access.on && ON_PC && <p className="muted">Chats started from this app get the token by themselves.</p>}
          {access.on && (
            <div className="buttons">
              {ON_PC && (
                <button type="button" onClick={() => void copy()}>
                  {copied ? "Copied" : "Copy token"}
                </button>
              )}
              {!access.from_env && (
                <button type="button" disabled={busy} onClick={() => setConfirmNew(true)}>
                  New token
                </button>
              )}
            </div>
          )}
          {confirmNew && (
            <div className="settings-confirm">
              <p>Open chats lose board access until restarted.</p>
              <div className="buttons">
                <button type="button" className="danger" disabled={busy} onClick={() => void change(() => newToken(settings))}>
                  Make a new token
                </button>
                <button type="button" onClick={() => setConfirmNew(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {!access && !error && <p className="muted">Loading…</p>}
      {error && (
        <p className="error">
          {error}{" "}
          {!access && (
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          )}
        </p>
      )}
    </section>
  );
}

/** This device's own choices. */
function ThisDevice() {
  const [reset, setReset] = useState(false);
  const navigate = useNavigate();
  return (
    <section className="settings-section">
      <h2>This device</h2>
      <div className="buttons">
        <button type="button" onClick={() => navigate("/tools/favorites")}>
          Favorite tools
        </button>
        {ON_PC && (
          <button
            type="button"
            onClick={() => {
              saveWidths(DEFAULTS);
              setReset(true);
            }}
          >
            {reset ? "Panel widths reset" : "Reset panel widths"}
          </button>
        )}
      </div>
    </section>
  );
}

/** What the server says about itself, read-only: the ECB rates for Money. */
function ServerInfo({ settings }: { settings: Settings }) {
  const [rates, setRates] = useState<RateStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    getRateStatus(settings).then(
      (r) => current && setRates(r),
      (e) => current && setError(e instanceof ApiError && e.status === 0 ? "The server isn't reachable." : String(e)),
    );
    return () => {
      current = false;
    };
  }, [settings.server, settings.token]);
  return (
    <section className="settings-section">
      <h2>Server</h2>
      {rates && <p>ECB rates: {ratesLine(rates)}</p>}
      {error && <p className="muted">{error}</p>}
    </section>
  );
}
