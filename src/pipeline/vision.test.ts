import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { imagesToParts, VisionError } from "./vision.js";

const PNG = join(process.cwd(), "fixtures", "screenshot.png");

test("png fixture becomes a base64 image part", () => {
  const parts = imagesToParts([PNG]);
  assert.equal(parts.length, 1);
  assert.equal(parts[0]!.type, "image");
  assert.equal(parts[0]!.mediaType, "image/png");
  // Round-trips as valid base64
  assert.ok(Buffer.from(parts[0]!.base64, "base64").length > 0);
});

test("frame list is capped at 12 images", () => {
  const parts = imagesToParts(Array(20).fill(PNG));
  assert.equal(parts.length, 12);
});

test("unsupported extension is rejected", () => {
  assert.throws(() => imagesToParts(["/tmp/file.tiff"]), VisionError);
});

test("empty list is rejected", () => {
  assert.throws(() => imagesToParts([]), VisionError);
});
