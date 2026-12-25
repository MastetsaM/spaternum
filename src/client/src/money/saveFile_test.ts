import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveCsv } from "./saveFile";

const { save, writeFile } = vi.hoisted(() => ({ save: vi.fn(), writeFile: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile }));

const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 65]);

beforeEach(() => {
  save.mockReset();
  writeFile.mockReset().mockResolvedValue(undefined);
});

describe("saveCsv", () => {
  it("asks where, with the name and the csv filter, and writes the bytes there", async () => {
    save.mockResolvedValue("/home/m/year.csv");
    expect(await saveCsv("spaternum-business-2026-summary.csv", bytes)).toBe(true);
    expect(save).toHaveBeenCalledWith({
      defaultPath: "spaternum-business-2026-summary.csv",
      filters: [{ name: "CSV", extensions: ["csv"] }],
    });
    expect(writeFile).toHaveBeenCalledWith("/home/m/year.csv", bytes);
  });

  it("answers false when cancelled: null on the PC, a rejection on Android", async () => {
    save.mockResolvedValueOnce(null);
    expect(await saveCsv("a.csv", bytes)).toBe(false);
    save.mockRejectedValueOnce("File picker cancelled"); // Tauri rejects with a plain string
    expect(await saveCsv("a.csv", bytes)).toBe(false);
    save.mockRejectedValueOnce(new Error("File picker cancelled"));
    expect(await saveCsv("a.csv", bytes)).toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("throws a failed write, and any other dialog problem", async () => {
    save.mockResolvedValueOnce("/full/a.csv");
    writeFile.mockRejectedValueOnce(new Error("No space left on device"));
    await expect(saveCsv("a.csv", bytes)).rejects.toThrow("No space left on device");
    // a write error that says "cancelled" is still an error: nothing was saved
    save.mockResolvedValueOnce("content://docs/1");
    writeFile.mockRejectedValueOnce(new Error("operation cancelled"));
    await expect(saveCsv("a.csv", bytes)).rejects.toThrow("operation cancelled");
    save.mockRejectedValueOnce("Failed to pick files");
    await expect(saveCsv("a.csv", bytes)).rejects.toBe("Failed to pick files");
  });
});
