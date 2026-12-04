import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import sharp from "sharp";
import ts from "typescript";
import * as videoLayout from "../../lib/aiMediaVideoLayout.ts";
import * as textIntegrity from "../../lib/aiMediaTextIntegrity.ts";
import type { composeAiMediaBrandedImage, renderAiMediaVideoOverlay } from "../../lib/aiMediaBrandRenderer.ts";
import { resolveAiMediaImageLogoReservation } from "../../lib/aiMediaLocalLogoCompositionPrompt.ts";

type ImageArgs = Parameters<typeof composeAiMediaBrandedImage>[0];
const source = readFileSync(new URL("../../lib/aiMediaBrandRenderer.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const nativeRequire = createRequire(import.meta.url);
const runtime = { exports: {} as { composeAiMediaBrandedImage: typeof composeAiMediaBrandedImage; renderAiMediaVideoOverlay: typeof renderAiMediaVideoOverlay } };
const dependencies = new Map<string, unknown>([
  ["server-only", {}], ["sharp", sharp], ["@/lib/aiMediaVideoLayout", videoLayout], ["@/lib/aiMediaTextIntegrity", textIntegrity],
]);
new Function("module", "exports", "require", javascript)(runtime, runtime.exports, (id: string) => {
  if (dependencies.has(id)) return dependencies.get(id);
  if (id.startsWith("node:")) return nativeRequire(id);
  throw new Error(`unexpected_dependency:${id}`);
});

async function logo(width = 120, height = 30) {
  return sharp({ create: { width, height, channels: 4, background: "#ed1f8a" } }).png().toBuffer();
}

async function solid(width = 1000, height = 800, color = "#17263e") {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

function args(input: Buffer, logoBuffer: Buffer, overrides: Partial<ImageArgs> = {}): ImageArgs {
  return { input, width: 1000, height: 800, logo: logoBuffer, requireLogo: true, logoMode: "visible", colors: ["#ed1f8a", "#1b68d8", "#ffffff"],
    companyName: "Synthetic logo fixture", visualStyle: "clean", withText: false,
    scene: { eyebrow: "", title: "", body: "", spokenLine: "", spokenReply: "", visualBrief: "", layout: "editorial" }, ...overrides };
}

async function coloredLogoBounds(input: Buffer) {
  const { data, info } = await sharp(input).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let minX = info.width, minY = info.height, maxX = -1, maxY = -1, count = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const offset = (y * info.width + x) * 3;
    if (data[offset] > 170 && data[offset + 1] < 75 && data[offset + 2] > 90 && data[offset + 2] < 200) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); count++;
    }
  }
  return { minX, minY, maxX, maxY, count, width: maxX - minX + 1, height: maxY - minY + 1 };
}

test("image logo is readable by default, including a small source file, while video remains discreet", async () => {
  const imageArgs = args(await solid(), await logo());
  const image = await runtime.exports.composeAiMediaBrandedImage(imageArgs);
  const imageBounds = await coloredLogoBounds(image);
  assert.ok(imageBounds.width >= 260 && imageBounds.height >= 60, JSON.stringify(imageBounds));
  assert.ok(imageBounds.width <= 275 && imageBounds.height <= 180);
  assert.ok(imageBounds.minX >= 35 && imageBounds.minY >= 30);
  assert.ok(imageBounds.maxX < 965 && imageBounds.maxY < 770);
  const video = await runtime.exports.renderAiMediaVideoOverlay(imageArgs);
  const videoBounds = await coloredLogoBounds(video);
  assert.ok(videoBounds.minX >= 830 && videoBounds.minY >= 30, JSON.stringify(videoBounds));
  assert.ok(videoBounds.width <= 120 && videoBounds.height <= 30, "the video logo must not be enlarged by the image policy");
  assert.ok(imageBounds.count > videoBounds.count * 3);
});

async function detailedBackground(quiet: "top-left" | "bottom-right") {
  const width = 1000, height = 800;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const isQuiet = quiet === "top-left" ? x < 380 && y < 250 : x > 620 && y > 550;
    const value = isQuiet ? 210 : (Math.floor(x / 9) + Math.floor(y / 9)) % 2 ? 240 : 10;
    const offset = (y * width + x) * 3;
    pixels[offset] = value; pixels[offset + 1] = value; pixels[offset + 2] = value;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

test("placement follows quiet image regions instead of always using the upper right", async () => {
  const actualLogo = await logo(600, 140);
  for (const quiet of ["top-left", "bottom-right"] as const) {
    const output = await runtime.exports.composeAiMediaBrandedImage(args(await detailedBackground(quiet), actualLogo));
    const bounds = await coloredLogoBounds(output);
    assert.ok(bounds.count > 10_000);
    if (quiet === "top-left") assert.ok(bounds.maxX < 380 && bounds.maxY < 250, JSON.stringify(bounds));
    else assert.ok(bounds.minX > 620 && bounds.minY > 550, JSON.stringify(bounds));
  }
});

test("explicit position and size override background preference without cropping the logo", async () => {
  const common = args(await solid(), await logo(600, 140), { logoPlacement: { horizontal: "right", vertical: "bottom", size: "small" } });
  const small = await coloredLogoBounds(await runtime.exports.composeAiMediaBrandedImage(common));
  const large = await coloredLogoBounds(await runtime.exports.composeAiMediaBrandedImage({ ...common, logoPlacement: { horizontal: "right", vertical: "bottom", size: "large" } }));
  assert.ok(small.minX > 800 && small.minY > 680, JSON.stringify(small));
  assert.ok(large.minX > 550 && large.minY > 630, JSON.stringify(large));
  assert.ok(large.count > small.count * 5);
  for (const bounds of [small, large]) assert.ok(bounds.maxX < 965 && bounds.maxY < 770);
});

async function providerTextInReservedCorner(fontSize = 36) {
  return sharp(await solid(1000, 800, "#ffffff")).composite([{ input: Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><text x="700" y="85" font-family="Arial" font-weight="bold" font-size="${fontSize}" fill="black">OFFRE TAXI</text></svg>`
  ) }]).png().toBuffer();
}

test("a provider's text in the reserved corner is preserved by moving the official logo to a quiet corner", async () => {
  for (const fontSize of [14, 36]) {
    const input = await providerTextInReservedCorner(fontSize);
    const reservation = resolveAiMediaImageLogoReservation({ width: 1000, height: 800 });
    const output = await runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), { imageLogoReservation: reservation }));
    const bounds = await coloredLogoBounds(output);
    assert.ok(bounds.maxX < 685, JSON.stringify(bounds));
    assert.ok(bounds.width >= 260 && bounds.width <= 275, "the logo stays readable instead of shrinking to bypass the occupied region");
    const before = await sharp(input).removeAlpha().raw().toBuffer();
    const after = await sharp(output).removeAlpha().raw().toBuffer();
    let darkText = 0, preserved = 0;
    for (let y = 36; y < 100; y++) for (let x = 685; x < 955; x++) {
      const offset = (y * 1000 + x) * 3;
      if (Math.max(...before.subarray(offset, offset + 3)) < 60) {
        darkText++;
        if (Math.max(...after.subarray(offset, offset + 3)) < 90) preserved++;
      }
    }
    assert.ok(darkText > 50);
    assert.ok(preserved / darkText > 0.98, `${preserved}/${darkText} original text pixels preserved`);
  }
});

test("an explicitly requested occupied corner is refused instead of silently moving the logo", async () => {
  const placement = { horizontal: "right", vertical: "top" } as const;
  await assert.rejects(runtime.exports.composeAiMediaBrandedImage(args(
    await providerTextInReservedCorner(), await logo(600, 140), {
      logoPlacement: placement,
      imageLogoReservation: resolveAiMediaImageLogoReservation({ width: 1000, height: 800, placement }),
    }
  )), /ai_media_logo_no_safe_placement/);
});

test("busy reserved corner rectangles still fail safely even when the centre is empty", async () => {
  const checker = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><defs><pattern id="busy" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="white"/><rect width="8" height="8" fill="black"/><rect x="8" y="8" width="8" height="8" fill="black"/></pattern></defs><rect width="1000" height="800" fill="white"/><rect width="1000" height="240" fill="url(#busy)"/><rect y="560" width="1000" height="240" fill="url(#busy)"/></svg>')).png().toBuffer();
  for (const input of [checker]) {
    for (const imageLogoReservation of [undefined, resolveAiMediaImageLogoReservation({ width: 1000, height: 800 })]) {
      await assert.rejects(runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), { imageLogoReservation })), /ai_media_logo_no_safe_placement/);
    }
  }
});

test("all occupied corner anchors can recover inside their reserved rectangles without covering text", async () => {
  const input = await sharp(await solid(1000, 800, "#ffffff")).composite([{ input: Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800">${[55, 700].flatMap(x => [85, 750].map(y => `<text x="${x}" y="${y}" font-family="Arial" font-weight="bold" font-size="36" fill="black">OFFRE TAXI</text>`)).join("")}</svg>`
  ) }]).png().toBuffer();
  const reservation = resolveAiMediaImageLogoReservation({ width: 1000, height: 800 });
  const output = await runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), { imageLogoReservation: reservation }));
  const bounds = await coloredLogoBounds(output);
  assert.ok(bounds.width >= 260 && bounds.width <= 275, "recovery preserves the original readable size");
  assert.ok(bounds.minX >= Math.floor(reservation.left * 1000) - 2);
  assert.ok(bounds.minY >= Math.floor(reservation.top * 800) - 2);
  assert.ok(bounds.maxX <= Math.ceil((reservation.left + reservation.width) * 1000) + 2);
  assert.ok(bounds.maxY <= Math.ceil((reservation.top + reservation.height) * 800) + 2);
  const before = await sharp(input).removeAlpha().raw().toBuffer();
  const after = await sharp(output).removeAlpha().raw().toBuffer();
  let darkText = 0, preserved = 0;
  for (let offset = 0; offset < before.length; offset += 3) {
    if (Math.max(...before.subarray(offset, offset + 3)) < 60) {
      darkText++;
      if (Math.max(...after.subarray(offset, offset + 3)) < 90) preserved++;
    }
  }
  assert.ok(darkText > 200);
  assert.ok(preserved / darkText > 0.98, `${preserved}/${darkText} original lettering pixels preserved`);
});

test("smooth background variation remains usable with the reserved logo at its original readable size", async () => {
  const input = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><defs><linearGradient id="calm"><stop stop-color="#17304e"/><stop offset="1" stop-color="#a7c4d2"/></linearGradient></defs><rect width="1000" height="800" fill="url(#calm)"/></svg>')).png().toBuffer();
  const reservation = resolveAiMediaImageLogoReservation({ width: 1000, height: 800 });
  const bounds = await coloredLogoBounds(await runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), { imageLogoReservation: reservation })));
  assert.ok(bounds.minX >= 680 && bounds.minY >= 30, JSON.stringify(bounds));
  assert.ok(bounds.width >= 260 && bounds.height >= 60);
});

async function narrowQuietCorner() {
  return sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><defs><pattern id="busy" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="white"/><rect width="8" height="8" fill="black"/><rect x="8" y="8" width="8" height="8" fill="black"/></pattern></defs><rect width="100%" height="100%" fill="url(#busy)"/><rect x="740" width="260" height="200" fill="#17263e"/></svg>')).png().toBuffer();
}

test("default logo dimensions adapt inside the same quiet corner while preserving the official aspect ratio", async () => {
  let layout: Parameters<NonNullable<ImageArgs["onLogoLayout"]>>[0] | undefined;
  const output = await runtime.exports.composeAiMediaBrandedImage(args(await narrowQuietCorner(), await logo(600, 140), {
    imageLogoReservation: resolveAiMediaImageLogoReservation({ width: 1000, height: 800 }),
    onLogoLayout: value => { layout = value; },
  }));
  const bounds = await coloredLogoBounds(output);
  assert.ok(layout && layout.scale < 1 && layout.scale >= 0.65, JSON.stringify(layout));
  assert.ok(bounds.width >= 175 && bounds.width < 240, JSON.stringify(bounds));
  assert.ok(bounds.minX >= 740 && bounds.minY >= 30 && bounds.maxY < 200);
  assert.ok(Math.abs(bounds.width / bounds.height - 600 / 140) < 0.16, "no stretched or cropped mark");
  assert.ok(bounds.maxX <= 960);
});

test("a vertical opaque logo fits every output format independently of uploaded pixel dimensions", async () => {
  for (const [width, height] of [[1080, 1080], [1080, 1350], [1080, 1920], [1920, 1080]]) {
    const layouts: Array<Parameters<NonNullable<ImageArgs["onLogoLayout"]>>[0]> = [];
    for (const [sourceWidth, sourceHeight] of [[400, 600], [1600, 2400]]) {
      await runtime.exports.composeAiMediaBrandedImage(args(await solid(width, height), await logo(sourceWidth, sourceHeight), {
        width, height, onLogoLayout: value => { layouts.push(value); },
      }));
    }
    assert.equal(layouts.length, 2);
    assert.deepEqual(layouts[0], layouts[1], "source resolution must not control display size");
    assert.equal(layouts[0].scale, 1, "valid compositions keep the original readable display size");
    assert.ok(layouts[0].width <= width * 0.27 + 1);
    assert.ok(layouts[0].height <= Math.min(width, height) * 0.22 + 1);
    assert.ok(Math.abs(layouts[0].width / layouts[0].height - 2 / 3) < 0.01);
    assert.ok(layouts[0].left >= 0 && layouts[0].top >= 0 && layouts[0].left + layouts[0].width <= width && layouts[0].top + layouts[0].height <= height);
  }
});

test("adaptive fitting keeps requested axes and never overrides an explicit logo size", async () => {
  const input = await narrowQuietCorner();
  await assert.rejects(runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), {
    logoPlacement: { horizontal: "right", vertical: "top", size: "large" },
  })), /ai_media_logo_no_safe_placement/);
  let layout: Parameters<NonNullable<ImageArgs["onLogoLayout"]>>[0] | undefined;
  await runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), {
    logoPlacement: { horizontal: "right", vertical: "top" }, onLogoLayout: value => { layout = value; },
  }));
  assert.ok(layout && layout.scale < 1 && layout.left >= 740 && layout.top === 36, JSON.stringify(layout));
});

test("an unavoidable matching background receives an alpha halo, not a solid branding badge", async () => {
  const whiteMark = await sharp({ create: { width: 160, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await sharp({ create: { width: 120, height: 40, channels: 4, background: "#ffffff" } }).png().toBuffer(), left: 20, top: 20 }]).png().toBuffer();
  const output = await runtime.exports.composeAiMediaBrandedImage(args(await solid(1000, 800, "#ffffff"), whiteMark, { logoPlacement: { horizontal: "left", vertical: "top" } }));
  const { data } = await sharp(output).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x: number, y: number) => [...data.subarray((y * 1000 + x) * 3, (y * 1000 + x) * 3 + 3)];
  assert.ok(pixel(100, 65).every(value => value > 245), "the actual white logo is retained");
  assert.ok(pixel(44, 65).every(value => value < 230), "a contrasting narrow edge separates the white logo");
  assert.ok(pixel(400, 200).every(value => value > 245), "the rest of the photo stays untouched");
});

test("opaque white canvas is also removed inside closed colored logo contours", async () => {
  const source = await sharp({ create: { width: 400, height: 360, channels: 4, background: "#ffffff" } })
    .composite([{ input: Buffer.from('<svg width="400" height="360" xmlns="http://www.w3.org/2000/svg"><rect x="70" y="55" width="250" height="250" rx="30" fill="none" stroke="#c62feb" stroke-width="18"/><path d="M170 55v160M220 55v160" stroke="#15b6e8" stroke-width="18"/><circle cx="170" cy="235" r="32" fill="#ff6426"/><circle cx="220" cy="235" r="32" fill="#ff6426"/></svg>') }])
    .png().toBuffer();
  const output = await runtime.exports.composeAiMediaBrandedImage(args(await solid(), source, {
    logoPlacement: { horizontal: "right", vertical: "top" },
  }));
  const { data } = await sharp(output).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let whitePixels = 0, colorPixels = 0;
  for (let i = 0; i < data.length; i += 3) {
    if (Math.min(data[i], data[i + 1], data[i + 2]) >= 234) whitePixels++;
    if (data[i] > 150 && data[i + 2] > 120 && data[i + 1] < 100) colorPixels++;
  }
  assert.equal(whitePixels, 0, "no white strip remains in the enclosed spaces");
  assert.ok(colorPixels > 500, "the colored brand contours remain visible");
});

test("a reserved logo stays inside the agreed rectangle in every format even when other corners are quieter", async () => {
  for (const [width, height] of [[1080, 1080], [1080, 1350], [1080, 1920], [1920, 1080]]) {
    const input = await solid(width, height, "#ffffff");
  for (const placement of [undefined, { horizontal: "left", vertical: "bottom", size: "large" }, { horizontal: "center", vertical: "top", size: "small" }] as const) {
    const reservation = resolveAiMediaImageLogoReservation({ width, height, placement });
    for (const logoBuffer of [await logo(600, 140), await logo(140, 600)]) {
      const output = await runtime.exports.composeAiMediaBrandedImage(args(input, logoBuffer, { width, height, logoPlacement: placement, imageLogoReservation: reservation }));
      const bounds = await coloredLogoBounds(output);
      assert.ok(bounds.count > 200);
      assert.ok(bounds.minX >= Math.floor(reservation.left * width) - 2, JSON.stringify({ reservation, bounds }));
      assert.ok(bounds.minY >= Math.floor(reservation.top * height) - 2);
      assert.ok(bounds.maxX <= Math.ceil((reservation.left + reservation.width) * width) + 2);
      assert.ok(bounds.maxY <= Math.ceil((reservation.top + reservation.height) * height) + 2);
      assert.ok(bounds.maxX < width && bounds.maxY < height);
    }
  }
  }
});



test("a busy image omits an optional logo without covering its content", async () => {
  const input = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><defs><pattern id="busy" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="white"/><rect width="8" height="8" fill="black"/><rect x="8" y="8" width="8" height="8" fill="black"/></pattern></defs><rect width="1000" height="800" fill="url(#busy)"/></svg>')).png().toBuffer();
  let layoutReported = false;
  const output = await runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), {
    logoMode: "discreet", requireLogo: false, onLogoLayout: () => { layoutReported = true; },
  }));
  assert.equal(layoutReported, false);
  assert.equal((await coloredLogoBounds(output)).count, 0);
  const original = await sharp(input).resize(100, 80).removeAlpha().raw().toBuffer();
  const delivered = await sharp(output).resize(100, 80).removeAlpha().raw().toBuffer();
  let difference = 0;
  for (let index = 0; index < original.length; index++) difference += Math.abs(original[index] - delivered[index]);
  assert.ok(difference / original.length < 5, "the generated background is retained, without a logo plate or replacement");
});

async function fullyOccupiedImage(width: number, height: number) {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><pattern id="busy" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="white"/><rect width="8" height="8" fill="black"/><rect x="8" y="8" width="8" height="8" fill="black"/></pattern></defs><rect width="100%" height="100%" fill="url(#busy)"/><rect width="32" height="32" fill="red"/><rect x="${width - 32}" width="32" height="32" fill="lime"/><rect y="${height - 32}" width="32" height="32" fill="blue"/><rect x="${width - 32}" y="${height - 32}" width="32" height="32" fill="yellow"/></svg>`)).png().toBuffer();
}

test("the Agent logo band retains all four image corners and the complete official logo in every native format", async () => {
  for (const [width, height] of [[1080, 1080], [1080, 1350], [1080, 1920], [1920, 1080]]) {
    const input = await fullyOccupiedImage(width, height);
    const layouts: NonNullable<Parameters<NonNullable<ImageArgs["onLogoLayout"]>>[0]>[] = [];
    const output = await runtime.exports.composeAiMediaBrandedImage(args(input, await logo(600, 140), {
      width, height, logoFallback: "reserved-band", onLogoLayout: layout => layouts.push(layout),
    }));
    const decoded = await sharp(output).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(decoded.info.width, width); assert.equal(decoded.info.height, height);
    assert.equal(layouts.length, 1); const layout = layouts[0]; const photo = layout.photo;
    assert.equal(layout.fallback, "reserved-band"); assert.equal(layout.scale, 1); assert.ok(photo);
    assert.ok(photo.top + photo.height <= layout.top, "photo and logo never overlap");
    assert.ok(layout.left >= 0 && layout.top >= 0 && layout.left + layout.width <= width && layout.top + layout.height <= height);
    assert.ok(Math.abs(photo.width / photo.height - width / height) < 0.002, "contain preserves the image aspect ratio");
    for (const [x, y, expected] of [[16, 16, [255, 0, 0]], [width - 16, 16, [0, 255, 0]], [16, height - 16, [0, 0, 255]], [width - 16, height - 16, [255, 255, 0]]] as const) {
      const sampleX = photo.left + Math.floor(x * photo.width / width), sampleY = photo.top + Math.floor(y * photo.height / height);
      const offset = (sampleY * width + sampleX) * 3;
      for (let channel = 0; channel < 3; channel++) assert.ok(Math.abs(decoded.data[offset + channel] - expected[channel]) < 30, "every original corner remains visible");
    }
    const mark = await coloredLogoBounds(output);
    assert.ok(Math.abs(mark.width / mark.height - 600 / 140) < 0.15, "the complete official mark keeps its aspect ratio");
    assert.ok(mark.count > 5_000 && mark.minY >= layout.top - 2 && mark.maxY <= layout.top + layout.height + 2);
  }
});

test("the local band is opt-in, respects requested logo axes and never hides an undecodable official logo", async () => {
  const input = await fullyOccupiedImage(1000, 800); const mark = await logo(600, 140);
  await assert.rejects(runtime.exports.composeAiMediaBrandedImage(args(input, mark)), /ai_media_logo_no_safe_placement/);
  for (const vertical of ["top", "center", "bottom"] as const) {
    let layout: Parameters<NonNullable<ImageArgs["onLogoLayout"]>>[0] | undefined;
    await runtime.exports.composeAiMediaBrandedImage(args(input, mark, { logoFallback: "reserved-band",
      logoPlacement: { horizontal: "center", vertical }, onLogoLayout: value => { layout = value; } }));
    assert.ok(layout?.photo); assert.equal(layout.fallback, "reserved-band");
    assert.ok(Math.abs(layout.left + layout.width / 2 - 500) <= 1);
    if (vertical === "top") assert.ok(layout.top + layout.height <= layout.photo.top);
    else assert.ok(layout.photo.top + layout.photo.height <= layout.top);
    if (vertical === "center") assert.ok(Math.abs(layout.top + layout.height / 2 - 400) <= 1);
  }
  await assert.rejects(runtime.exports.composeAiMediaBrandedImage(args(input, Buffer.from("not-an-image"), { logoFallback: "reserved-band" })), /ai_media_required_logo_not_composed/);
  const quietArgs = args(await solid(), mark);
  assert.deepEqual(await runtime.exports.composeAiMediaBrandedImage({ ...quietArgs, logoFallback: "reserved-band" }), await runtime.exports.composeAiMediaBrandedImage(quietArgs), "a safe ordinary placement remains byte-for-byte unchanged");
});
