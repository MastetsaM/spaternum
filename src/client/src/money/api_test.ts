import { afterEach, describe, expect, it, vi } from "vitest";

const status = vi.hoisted(() => ({ markOnline: vi.fn(), markOffline: vi.fn(), markTokenRejected: vi.fn() }));
vi.mock("../sync/status", async (original) => ({ ...(await original<object>()), ...status }));

import { getCsv, getInvoicePdf } from "./api";

const settings = { server: "http://server", token: "t" };
const answer = (response: Response | Error) =>
  vi.stubGlobal("fetch", vi.fn(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response))));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("an answer's raw bytes (PDF and CSV) fail the same way as every other call", () => {
  it("gives the bytes as they came, the byte order mark included", async () => {
    answer(new Response(new Uint8Array([0xef, 0xbb, 0xbf, 65])));
    expect([...(await getCsv(settings, "summary", "business", 2026))]).toEqual([0xef, 0xbb, 0xbf, 65]);
    expect(status.markOnline).toHaveBeenCalled();
  });

  it("marks the token rejected on 401", async () => {
    answer(new Response("", { status: 401 }));
    await expect(getInvoicePdf(settings, "x")).rejects.toMatchObject({ status: 401 });
    expect(status.markTokenRejected).toHaveBeenCalled();
  });

  it("keeps the server's status on another refusal, and isn't offline", async () => {
    answer(new Response('{"detail":"no PDF"}', { status: 404 }));
    await expect(getInvoicePdf(settings, "x")).rejects.toMatchObject({ status: 404 });
    expect(status.markOffline).not.toHaveBeenCalled();
  });

  it("is offline when the server can't be reached, or the answer is cut off halfway", async () => {
    answer(new TypeError("Load failed"));
    await expect(getInvoicePdf(settings, "x")).rejects.toMatchObject({ status: 0 });
    const cut = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([1]));
        c.error(new TypeError("cut"));
      },
    });
    answer(new Response(cut));
    await expect(getInvoicePdf(settings, "x")).rejects.toMatchObject({ status: 0 });
    expect(status.markOffline).toHaveBeenCalledTimes(2);
  });
});
