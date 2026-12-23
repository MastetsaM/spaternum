// The frame every screen sits in.
// PC: rail (sections) | side panel (the list of tools only) | main | tool panel (the tool's navigation and details).
// Phone (narrow window): sections in the bottom bar, side panel as a ☰ drawer, tool panel from a button.
// On the PC both panels can be resized by dragging their inner edge (widths.ts).

import {
  Archive,
  ArrowLeft,
  Briefcase,
  CalendarDays,
  FileText,
  FolderKanban,
  House,
  Menu,
  PanelRight,
  Settings as SettingsIcon,
  Star,
  Wallet,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Bot } from "lucide-react"; // its own line: the AI section (ai-menu_spec.md)
import { Link, NavLink, useLocation } from "react-router";
import { syncWarnings, useStatus } from "../sync/status";
import { useFavorites } from "./favorites";
import { startChatReports } from "../projects/remote";
import { startClaudeEnv } from "../settings/claude";
import { runUpdate, updateLabel, useUpdate } from "./update";
import { clampWidth, DEFAULTS, loadWidths, saveWidths, type Panel, type Widths } from "./widths";

export const PHONE = "(max-width: 700px)"; // keep in sync with App.css

const SECTIONS = [
  { to: "/home", label: "Home", icon: House },
  { to: "/tools", label: "Tools", icon: Wrench },
  { to: "/clients", label: "Clients", icon: Briefcase },
  { to: "/money", label: "Money", icon: Wallet },
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/ai", label: "AI", icon: Bot },
  { to: "/archive", label: "Archive", icon: Archive }, // its own section since 2026-12-23 (archive_spec.md)
];

// key = the name saved in the favorites list (favorites_spec.md)
export const TOOLS = [
  { key: "notes", to: "/tools/notes", label: "Notes", icon: FileText },
  { key: "calendar", to: "/tools/calendar", label: "Calendar", icon: CalendarDays },
];
export const TOOL_KEYS = TOOLS.map((t) => t.key);
/** First in the side panel and on the Tools screen; opens the page that picks the favorites. */
export const FAVORITES_LINK = { to: "/tools/favorites", label: "Favorites", icon: Star };

type Props = {
  title: string;
  tools?: ReactNode; // the tool's own navigation (e.g. the folder tree) and details
  showTools?: string; // a new non-empty value opens the tool panel (e.g. an event opened in it)
  actions?: ReactNode; // buttons at the right of the header, e.g. Home's Settings gear
  back?: string; // a ← button before the title, to this route (e.g. a project back to the grid)
  children: ReactNode; // main content
};

export function Layout({ title, tools, showTools, actions, back, children }: Props) {
  const { pathname, search } = useLocation();
  const inTools = pathname.startsWith("/tools");
  const [drawerOpen, setDrawerOpen] = useState(false); // phone only
  // Open by default on the PC; on the phone it covers the screen, so only when asked
  const [toolsOpen, setToolsOpen] = useState(() => !window.matchMedia(PHONE).matches);
  const [widths, setWidths] = useState(loadWidths);
  const favorites = useFavorites(TOOL_KEYS);
  const { online, failing } = useStatus();
  const warnings = online ? syncWarnings(failing) : []; // offline: the status dot says it
  const update = useUpdate(); // PC only
  useEffect(startChatReports, []); // PC only
  useEffect(startClaudeEnv, []); // PC only: what new chats get to reach the board (settings_spec.md)
  const close = () => setDrawerOpen(false);
  useEffect(() => {
    if (showTools) setToolsOpen(true);
  }, [showTools]);
  // Any new screen (e.g. a folder picked in the tool panel) closes what slides over it on the phone
  useEffect(() => {
    close();
    if (window.matchMedia(PHONE).matches) setToolsOpen(false);
  }, [pathname, search]);

  const sections = SECTIONS.map(({ to, label, icon: Icon }) => (
    <NavLink key={to} to={to} title={label} onClick={close}>
      <Icon size={22} />
      <span>{label}</span>
    </NavLink>
  ));

  // Tools: ★ Favorites, then the favorite tools in Mihail's order; anything inside a tool goes in the tool panel
  const sideContent = inTools && (
    <ul className="tool-list">
      {/* Phone: Settings first in the ☰ drawer; the PC has the rail gear (settings_spec.md) */}
      <li className="phone-only-block">
        <NavLink to="/settings" onClick={close} title="Settings">
          <SettingsIcon size={18} /> <span>Settings</span>
        </NavLink>
      </li>
      {[FAVORITES_LINK, ...favorites.map((key) => TOOLS.find((t) => t.key === key)!)].map(
        ({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink to={to} onClick={close} title={label}>
              <Icon size={18} /> <span>{label}</span>
            </NavLink>
          </li>
        ),
      )}
    </ul>
  );

  return (
    <div
      className={`layout ${sideContent ? "" : "no-side"} ${tools && toolsOpen ? "" : "no-tools"}`}
      style={{ "--side-w": `${widths.side}px`, "--tools-w": `${widths.tools}px` } as CSSProperties}
    >
      <nav className="rail">
        {/* Scrolls on its own when the window is too short; Settings and the dot stay at the bottom */}
        <div className="rail-sections">{sections}</div>
        <NavLink to="/settings" title="Settings" className="settings-gear">
          <SettingsIcon size={22} />
          <span>Settings</span>
        </NavLink>
        <span className={`status ${online ? "online" : ""}`} title={online ? "Online" : "Offline"} />
      </nav>

      {sideContent && (
        <aside className={`side ${drawerOpen ? "open" : ""}`}>
          <button className="close phone-only" onClick={close} aria-label="Close">
            <X size={20} />
          </button>
          {sideContent}
        </aside>
      )}
      {sideContent && <ResizeEdge panel="side" widths={widths} onChange={setWidths} />}
      {drawerOpen && <div className="backdrop phone-only" onClick={close} />}

      <main>
        <header>
          {sideContent && (
            <button className="phone-only" onClick={() => setDrawerOpen(true)} aria-label="Open menu">
              <Menu size={20} />
            </button>
          )}
          {back && (
            <Link to={back} className="back" aria-label="Back">
              <ArrowLeft size={20} />
            </Link>
          )}
          <h1>{title}</h1>
          {tools && (
            <button onClick={() => setToolsOpen(!toolsOpen)} aria-label="Tool panel">
              <PanelRight size={20} />
            </button>
          )}
          {actions}
          <span className={`status phone-only ${online ? "online" : ""}`} />
        </header>
        {(update.behind > 0 || update.error) && (
          <p className="update-banner">
            {update.error ? <span className="error">Update failed: {update.error}</span> : updateLabel(update.behind)}{" "}
            <button onClick={runUpdate} disabled={update.busy}>
              {update.busy ? "Updating…" : update.error ? "Try again" : "Update"}
            </button>
          </p>
        )}
        {warnings.map((warning) => (
          <p key={warning} className="error sync-warning">
            {warning}
          </p>
        ))}
        <div className="content">{children}</div>
      </main>

      {tools && toolsOpen && (
        <aside className="tools">
          <button className="close phone-only" onClick={() => setToolsOpen(false)} aria-label="Close">
            <X size={20} />
          </button>
          {tools}
        </aside>
      )}
      {tools && toolsOpen && <ResizeEdge panel="tools" widths={widths} onChange={setWidths} />}

      <nav className="tabs">{sections}</nav>
    </div>
  );
}

type EdgeProps = { panel: Panel; widths: Widths; onChange: (widths: Widths) => void };

/** The draggable inner edge of a panel (PC only). Saved when the drag ends; double-click resets. */
function ResizeEdge({ panel, widths, onChange }: EdgeProps) {
  const widthAt = (x: number) => clampWidth(panel, panel === "side" ? x - 64 : window.innerWidth - x); // 64 = rail

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault(); // no text selection while dragging
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) onChange({ ...widths, [panel]: widthAt(e.clientX) });
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.releasePointerCapture(e.pointerId);
    saveWidths(widths);
  }
  function reset() {
    const next = { ...widths, [panel]: DEFAULTS[panel] };
    onChange(next);
    saveWidths(next);
  }

  return (
    <div
      className={`resize resize-${panel}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={reset}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize panel"
    />
  );
}
