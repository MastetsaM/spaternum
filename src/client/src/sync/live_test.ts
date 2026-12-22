import { describe, expect, it, vi } from "vitest";
import { emitLive, onLive, parseLive, touchesChats, touchesFile } from "./live";

describe("parseLive", () => {
  it("leaves table names alone", () => expect(parseLive("notes")).toBeNull());
  it("reads a files event", () =>
    expect(parseLive('{"type":"files","project":"p","paths":["a.md"]}')).toEqual({ type: "files", project: "p", paths: ["a.md"] }));
  it("reads a chats event", () => expect(parseLive('{"type":"chats","project":"p"}')).toEqual({ type: "chats", project: "p" }));
  it("ignores unknown types and broken JSON", () => {
    expect(parseLive('{"type":"other"}')).toBeNull();
    expect(parseLive("{nope")).toBeNull();
  });
});

describe("touchesFile", () => {
  it("matches the project and path", () => {
    expect(touchesFile({ type: "files", project: "p", paths: ["a.md"] }, "p", "a.md")).toBe(true);
    expect(touchesFile({ type: "files", project: "p", paths: ["b.md"] }, "p", "a.md")).toBe(false);
    expect(touchesFile({ type: "files", project: "q", paths: ["a.md"] }, "p", "a.md")).toBe(false);
  });
  it("matches every file on all, and on reconnect", () => {
    expect(touchesFile({ type: "files", project: "p", all: true }, "p", "a.md")).toBe(true);
    expect(touchesFile({ type: "reconnect" }, "p", "a.md")).toBe(true);
  });
});

describe("touchesChats", () => {
  it("matches the project, and on reconnect", () => {
    expect(touchesChats({ type: "chats", project: "p" }, "p")).toBe(true);
    expect(touchesChats({ type: "chats", project: "q" }, "p")).toBe(false);
    expect(touchesChats({ type: "reconnect" }, "p")).toBe(true);
  });
});

describe("onLive", () => {
  it("delivers until unsubscribed", () => {
    const heard = vi.fn();
    const stop = onLive(heard);
    emitLive({ type: "reconnect" });
    stop();
    emitLive({ type: "reconnect" });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
