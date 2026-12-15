import { test } from "node:test";
import assert from "node:assert/strict";
import { detectImageType } from "./imageType.js";
import { JPEG, PNG, WEBP } from "./testImages.js";

test("detectImageType reconnaît JPEG, PNG et WebP", () => {
  assert.deepEqual(detectImageType(JPEG), { mime: "image/jpeg", ext: ".jpg" });
  assert.deepEqual(detectImageType(PNG), { mime: "image/png", ext: ".png" });
  assert.deepEqual(detectImageType(WEBP), { mime: "image/webp", ext: ".webp" });
});

test("detectImageType refuse ce qui n'est pas une de ces images", () => {
  const refused = {
    html: Buffer.from("<html><script>alert(1)</script></html>"),
    svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
    gif: Buffer.from("GIF89a" + "\0".repeat(20)),
    // RIFF sans WEBP : un fichier audio WAV
    wav: Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(8)]),
    // PNG tronqué : signature incomplète
    pngTronque: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    vide: Buffer.alloc(0),
  };
  for (const [name, buffer] of Object.entries(refused)) {
    assert.equal(detectImageType(buffer), null, name);
  }
  assert.equal(detectImageType(undefined), null);
  assert.equal(detectImageType("pas un buffer"), null);
});
