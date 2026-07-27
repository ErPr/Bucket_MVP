import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import type { LlmContentPart } from "../llm.js";

/**
 * Image preparation for Claude vision (§5): screenshots and video keyframes
 * become base64 image parts on the summarize call. Frames are already 640 px
 * (ffmpeg); Telegram photos arrive pre-compressed.
 */

const MEDIA_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

const MAX_IMAGES = 12;
const MAX_BYTES_PER_IMAGE = 5 * 1024 * 1024; // API limit headroom

export class VisionError extends Error {}

export function imagesToParts(paths: string[]): Extract<LlmContentPart, { type: "image" }>[] {
  const parts: Extract<LlmContentPart, { type: "image" }>[] = [];
  for (const path of paths.slice(0, MAX_IMAGES)) {
    const mediaType = MEDIA_TYPES[extname(path).toLowerCase()];
    if (!mediaType) {
      throw new VisionError(`unsupported image type: ${path}`);
    }
    if (statSync(path).size > MAX_BYTES_PER_IMAGE) {
      throw new VisionError(`image too large (>5MB): ${path}`);
    }
    parts.push({
      type: "image",
      mediaType,
      base64: readFileSync(path).toString("base64"),
    });
  }
  if (parts.length === 0) {
    throw new VisionError("no images to send");
  }
  return parts;
}
