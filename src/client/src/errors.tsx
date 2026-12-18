// Errors the app didn't handle: shown on screen instead of a blank page, and on the PC appended to
// ~/.local/state/spaternum/client-errors.log (src-tauri/src/update.rs), where they can be read
// without the app's developer tools.

import { invoke } from "@tauri-apps/api/core";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { RECORDS_HERE } from "./notes/recordings/uploads";

const ON_PC = !RECORDS_HERE;

export function describe(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}\n${error.stack ?? ""}`.trim();
  return String(error);
}

export function logError(where: string, error: unknown) {
  const line = `${new Date().toISOString()} ${location.pathname} ${where}\n${describe(error)}\n`;
  console.error(line);
  if (ON_PC) invoke("app_log_error", { text: line }).catch(() => {});
}

/** Uncaught errors and unhandled promise rejections, from anywhere in the app. */
export function catchErrors() {
  window.addEventListener("error", (e) => logError("error", e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => logError("unhandled rejection", e.reason));
}

type State = { error: unknown };

/** Around the whole app: a screen with the error and a way out, instead of a blank page. */
export class ErrorScreen extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    logError(`render${info.componentStack ?? ""}`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error-screen">
        <h1>Something broke on this page</h1>
        <pre>{describe(this.state.error)}</pre>
        <p>
          <button onClick={() => location.reload()}>Reload</button>{" "}
          <button onClick={() => location.assign("/")}>Go home</button>
        </p>
      </div>
    );
  }
}
