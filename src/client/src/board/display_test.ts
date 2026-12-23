import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import type { Card, Feature } from "./board";
import {
  applyFilter,
  blockedLabel,
  cleanFilter,
  durationLabel,
  fieldError,
  failure,
  featureName,
  filterFeatures,
  groupByColumn,
  isOverdue,
  localToday,
  newCardFeature,
  blockedChange,
  NO_FILTER,
  pickFeature,
  pickProject,
  specHref,
  specState,
} from "./display";

const card = (id: string, fields: Partial<Card> = {}): Card => ({
  id,
  project_id: "p1",
  project_name: "One",
  title: id,
  description: "",
  column: "backlog",
  blocked: false,
  blocked_reason: "",
  due_date: null,
  feature_id: null,
  comment_count: 0,
  step_days: 0,
  total_days: 0,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...fields,
});
const feature = (id: string, project_id = "p1"): Feature => ({
  id,
  project_id,
  name: id,
  spec_path: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
});

describe("groupByColumn", () => {
  it("keeps every column, empty ones too", () => {
    expect(Object.keys(groupByColumn([]))).toEqual(["backlog", "analysis", "ready", "in_progress", "review", "done"]);
    expect(Object.values(groupByColumn([])).every((l) => l.length === 0)).toBe(true);
  });
  it("keeps the server's order inside a column", () => {
    const cards = [card("c", { column: "ready" }), card("a"), card("b", { column: "ready" }), card("d")];
    const groups = groupByColumn(cards);
    expect(groups.ready.map((c) => c.id)).toEqual(["c", "b"]);
    expect(groups.backlog.map((c) => c.id)).toEqual(["a", "d"]);
  });
});

describe("labels", () => {
  it("shows the durations in days", () => {
    expect(durationLabel({ step_days: 0, total_days: 0 })).toBe("0d here · 0d total");
    expect(durationLabel({ step_days: 3, total_days: 57 })).toBe("3d here · 57d total");
  });
  it("shows blocked with or without a reason", () => {
    expect(blockedLabel({ blocked_reason: "" })).toBe("Blocked");
    expect(blockedLabel({ blocked_reason: " waiting on API " })).toBe("Blocked: waiting on API");
  });
  it("names the card's feature", () => {
    expect(featureName(card("a", { feature_id: "f1" }), [feature("f1")])).toBe("f1");
    expect(featureName(card("a"), [feature("f1")])).toBeNull();
    expect(featureName(card("a", { feature_id: "f9" }), [feature("f1")])).toBeNull();
  });
});

describe("overdue", () => {
  it("is a due date before today in local time; today isn't overdue", () => {
    expect(isOverdue("2026-12-22", "2026-12-23")).toBe(true);
    expect(isOverdue("2026-12-23", "2026-12-23")).toBe(false);
    expect(isOverdue("2027-01-01", "2026-12-31")).toBe(false);
    expect(isOverdue(null, "2026-12-23")).toBe(false);
  });
  it("takes today from the device's local date", () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(localToday(new Date(2026, 11, 31, 0, 1))).toBe("2026-12-31");
  });
});

describe("filters", () => {
  const cards = [
    card("a", { feature_id: "f1" }),
    card("b", { project_id: "p2", feature_id: "g1" }),
    card("c"),
    card("d", { feature_id: "f1" }),
  ];
  it("lets everything through with no filter, in order", () => {
    expect(applyFilter(cards, NO_FILTER).map((c) => c.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("filters by feature (by id)", () => {
    expect(applyFilter(cards, pickFeature(NO_FILTER, "f1")).map((c) => c.id)).toEqual(["a", "d"]);
  });
  it("filters by project", () => {
    expect(applyFilter(cards, pickProject(NO_FILTER, "p2")).map((c) => c.id)).toEqual(["b"]);
  });
  it("clears the feature when the project changes", () => {
    const f = pickFeature(pickProject(NO_FILTER, "p1"), "f1");
    expect(pickProject(f, "p2")).toEqual({ project: "p2", feature: null });
    expect(pickProject(f, "p1")).toBe(f);
  });
  it("shows the picked project's features on All boards, none without a project", () => {
    const features = [feature("f1"), feature("g1", "p2")];
    expect(filterFeatures(features, NO_FILTER, true)).toEqual([]);
    expect(filterFeatures(features, pickProject(NO_FILTER, "p2"), true).map((f) => f.id)).toEqual(["g1"]);
    expect(filterFeatures(features, NO_FILTER, false)).toBe(features);
  });
  it("falls back to All when the picked project or feature is gone", () => {
    const f = { project: "p2", feature: "g1" };
    expect(cleanFilter(f, ["p1"], null)).toEqual(NO_FILTER);
    expect(cleanFilter(f, ["p2"], [feature("x", "p2")])).toEqual({ project: "p2", feature: null });
    expect(cleanFilter(f, null, null)).toBe(f);
  });
  it("gives a new card the filtered feature", () => {
    expect(newCardFeature(NO_FILTER)).toBeNull();
    expect(newCardFeature(pickFeature(NO_FILTER, "f1"))).toBe("f1");
  });
  it("gives an All boards card the filtered feature only in the filtered project", () => {
    const f = { project: "p1", feature: "f1" };
    expect(newCardFeature(f, "p1")).toBe("f1");
    expect(newCardFeature(f, "p2")).toBeNull();
    expect(newCardFeature(f, "")).toBeNull();
  });
});

describe("blocked", () => {
  it("unticking sends only blocked: false, even with a reason being typed", () => {
    expect(blockedChange(false, "waiting on API")).toEqual({ blocked: false });
    expect(blockedChange(false, null)).toEqual({ blocked: false });
  });
  it("ticking saves the reason being typed", () => {
    expect(blockedChange(true, " waiting ")).toEqual({ blocked: true, blocked_reason: "waiting" });
    expect(blockedChange(true, null)).toEqual({ blocked: true });
  });
});

describe("spec links", () => {
  const files = new Set(["planning/specs/notes_spec.md"]);
  it("is greyed when the path isn't in the tree", () => {
    expect(specState("planning/specs/gone_spec.md", files)).toBe("missing");
    expect(specState("planning/specs/notes_spec.md", files)).toBe("ok");
    expect(specState("./planning/specs/notes_spec.md", files)).toBe("ok");
  });
  it("isn't a working link when the tree couldn't be read", () => {
    expect(specState("planning/specs/gone_spec.md", null)).toBe("unchecked");
  });
  it("is absent without a spec path", () => {
    expect(specState(null, files)).toBe("none");
    expect(specState("", files)).toBe("none");
  });
  it("opens in the project's reader", () => {
    expect(specHref("p1", "planning/specs/a b.md")).toBe("/projects/p1?file=planning%2Fspecs%2Fa%20b.md");
  });
});

describe("errors", () => {
  it("sorts failures", () => {
    expect(failure(new ApiError(0, ""))).toBe("offline");
    expect(failure(new ApiError(404, ""))).toBe("gone");
    expect(failure(new ApiError(409, ""))).toBe("taken");
    expect(failure(new ApiError(422, ""))).toBe("invalid");
    expect(failure(new ApiError(500, ""))).toBe("other");
    expect(failure(new Error("x"))).toBe("other");
  });
  it("words the field errors", () => {
    expect(fieldError(new ApiError(409, '{"detail":"taken"}'))).toBe("A feature with this name already exists.");
    expect(fieldError(new ApiError(422, '{"detail":[{"msg":"String should have at least 1 character"}]}'))).toBe(
      "String should have at least 1 character",
    );
    expect(fieldError(new ApiError(422, '{"detail":"the feature belongs to another project"}'))).toBe(
      "the feature belongs to another project",
    );
    expect(fieldError(new ApiError(0, ""))).toBe("The board needs the server — it isn't reachable.");
  });
});
