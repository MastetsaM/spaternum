import { describe, expect, it } from "vitest";
import { layerInput, parseLayers, type LayerItem } from "./layers";

describe("saved layer switches", () => {
  it("are on unless switched off", () => {
    expect(parseLayers({ subscriptions: false })).toEqual({ subscriptions: false });
    expect(parseLayers({ subscriptions: true })).toEqual({ subscriptions: true });
  });

  it("are on for nothing saved or a broken value, and unknown layers are dropped", () => {
    for (const saved of [undefined, null, "off", 0, [], {}, { subscriptions: "no" }]) {
      expect(parseLayers(saved)).toEqual({ subscriptions: true });
    }
    expect(parseLayers({ gone: false })).toEqual({ subscriptions: true });
  });
});

describe("a layer's block in the calendar", () => {
  it("is all day on its date and can't be moved or resized", () => {
    const item: LayerItem = { key: "subscriptions:a:2027-01-31", layer: "subscriptions", day: "2027-01-31", title: "Adobe CC · €12.50", meta: "Renewal · Business", href: "/money" };
    expect(layerInput(item)).toEqual({
      id: "subscriptions:a:2027-01-31",
      title: "Adobe CC · €12.50",
      start: "2027-01-31",
      allDay: true,
      editable: false,
      className: "cal-layer",
    });
  });
});
