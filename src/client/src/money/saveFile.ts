// Saving a CSV where Mihail chooses (money/10-contract2_spec.md): the system's save dialog, then the file is written
// there. The dialog plugin allows the chosen path for this write; on Android it is a content:// address.

import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";

/** True once saved, false when the dialog was cancelled; any other problem is thrown. */
export async function saveCsv(name: string, bytes: Uint8Array): Promise<boolean> {
  let path: string | null;
  try {
    path = await save({ defaultPath: name, filters: [{ name: "CSV", extensions: ["csv"] }] });
  } catch (e) {
    // Android rejects with "File picker cancelled"; the PC answers null
    if (/cancelled/i.test(e instanceof Error ? e.message : String(e))) return false;
    throw e;
  }
  if (path === null) return false;
  await writeFile(path, bytes);
  return true;
}
