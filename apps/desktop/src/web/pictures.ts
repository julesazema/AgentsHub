import type { SessionInfo } from "../protocol";
import { mentionFor } from "../terminals";

/** Longest side of a picture sent from the phone: plenty for an agent to read text. */
const MAX_SIDE = 2000;
/** Pictures at most this big, and no larger than MAX_SIDE, go as they are. */
const SEND_AS_IS = 1.5 * 1024 * 1024;
const KEPT_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("cannot read the picture"));
    reader.readAsDataURL(blob);
  });
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("this file is not a picture the browser can read"));
    };
    img.src = url;
  });
}

/**
 * A picture ready to send: as it is when small, else scaled down to MAX_SIDE and
 * saved as JPEG (a phone photo goes from ~5 MB to ~300 KB). Browsers apply the
 * photo's rotation when drawing it.
 */
export async function preparePicture(file: Blob, name = "picture"): Promise<{ name: string; data: string }> {
  const img = await loadImage(file);
  const side = Math.max(img.naturalWidth, img.naturalHeight);
  if (KEPT_TYPES.includes(file.type) && file.size <= SEND_AS_IS && side <= MAX_SIDE) {
    return { name, data: await toBase64(file) };
  }
  const scale = Math.min(1, MAX_SIDE / side);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("cannot prepare the picture");
  // JPEG has no transparency: white behind it, like most screenshots.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
  if (!blob) throw new Error("cannot prepare the picture");
  return { name: name.replace(/\.[^.]*$/, "") + ".jpg", data: await toBase64(blob) };
}

/**
 * What to type in a session's prompt for a picture saved at `path`: claude turns a
 * pasted picture path into `[Image #1]`; agy reads `@path`; a shell gets the path.
 */
export function pictureReference(info: Pick<SessionInfo, "agent" | "cwd">, path: string): string {
  if (info.agent === "claude") return path;
  return mentionFor(info, path);
}

/** `text` as a terminal paste when the program asked for bracketed paste. */
export function asPaste(text: string, bracketed: boolean): string {
  return bracketed ? `\x1b[200~${text}\x1b[201~` : text;
}
