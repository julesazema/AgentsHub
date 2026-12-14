// The clipboard: the desktop app's plugin (no permission prompt), else the browser's.
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { IS_DESKTOP } from "./platform";

export function copyText(text: string): Promise<void> {
  return IS_DESKTOP ? writeText(text) : navigator.clipboard.writeText(text);
}

export async function pasteText(): Promise<string> {
  return (IS_DESKTOP ? await readText() : await navigator.clipboard.readText()) ?? "";
}
