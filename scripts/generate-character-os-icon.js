#!/usr/bin/env node
"use strict";

// Deterministic generator for the original temporary Character OS macOS app icon.
// Pure Node (zlib PNG + Apple ICNS writer) — zero external art or npm deps.
// Produces a refined Apple-HIG squircle Graphite icon with the Character OS orb mark.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..");
const OUT_PNG = path.join(ROOT, "assets", "character-os-icon.png");
const OUT_DOCK_PNG = path.join(ROOT, "assets", "character-os-dock.png");
const OUT_ICNS = path.join(ROOT, "assets", "character-os-icon.icns");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0;
    rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function blendOver(dst, idx, r, g, b, a) {
  const sa = Math.max(0, Math.min(1, a));
  if (sa <= 0) return;
  const da = dst[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  dst[idx] = Math.round((r * sa + dst[idx] * da * (1 - sa)) / outA);
  dst[idx + 1] = Math.round((g * sa + dst[idx + 1] * da * (1 - sa)) / outA);
  dst[idx + 2] = Math.round((b * sa + dst[idx + 2] * da * (1 - sa)) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

function squircleSdf(px, py, cx, cy, halfSize, power = 4.6) {
  const dx = Math.abs(px - cx) / halfSize;
  const dy = Math.abs(py - cy) / halfSize;
  const norm = Math.pow(Math.pow(dx, power) + Math.pow(dy, power), 1 / power);
  return (norm - 1) * halfSize;
}

function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const half = size * 0.402;
  const aa = Math.max(0.75, size / 768);

  const ringR = size * 0.205;
  const ringStroke = Math.max(1.5, size * 0.036);
  const dotCx = cx + size * 0.068;
  const dotCy = cy - size * 0.056;
  const dotR = Math.max(1.3, size * 0.058);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const px = x + 0.5;
      const py = y + 0.5;

      const shDist = squircleSdf(px, py - size * 0.016, cx, cy, half * 1.005);
      if (shDist < size * 0.055) {
        const shAlpha = (1 - smoothstep(-size * 0.01, size * 0.052, shDist)) * 0.32;
        blendOver(buf, idx, 0, 0, 0, shAlpha);
      }

      const d = squircleSdf(px, py, cx, cy, half);
      const bodyMask = 1 - smoothstep(-aa, aa, d);
      if (bodyMask > 0) {
        const ty = Math.max(0, Math.min(1, (py - (cy - half)) / (half * 2)));
        const radial = Math.hypot((px - cx) / half, (py - (cy - half * 0.35)) / half);
        const glow = Math.max(0, 1 - radial * 0.85);
        const bgR = 39 - ty * 15 + glow * 10;
        const bgG = 42 - ty * 17 + glow * 12;
        const bgB = 50 - ty * 19 + glow * 18;
        blendOver(buf, idx, bgR, bgG, bgB, bodyMask);

        const rim = (1 - smoothstep(-size * 0.004, aa, d)) * smoothstep(-Math.max(1.4, size * 0.013), -size * 0.002, d);
        if (rim > 0) {
          const rimBright = (1 - ty * 0.65) * 0.24;
          blendOver(buf, idx, 225, 232, 248, rim * rimBright * bodyMask);
        }

        const ambDist = Math.hypot(px - dotCx, py - dotCy);
        const amb = Math.max(0, 1 - ambDist / (size * 0.34));
        if (amb > 0) {
          blendOver(buf, idx, 108, 146, 255, amb * amb * 0.16 * bodyMask);
        }

        const distC = Math.hypot(px - cx, py - cy);
        const ringDist = Math.abs(distC - ringR) - ringStroke / 2;
        const ringMask = 1 - smoothstep(-aa, aa, ringDist);
        if (ringMask > 0) {
          const rShade = 1 - ((py - (cy - ringR)) / (ringR * 2)) * 0.1;
          blendOver(buf, idx, 242 * rShade, 245 * rShade, 252 * rShade, ringMask * 0.96 * bodyMask);
        }

        const dotDist = Math.hypot(px - dotCx, py - dotCy) - dotR;
        const dotMask = 1 - smoothstep(-aa, aa, dotDist);
        if (dotMask > 0) {
          const hl = Math.max(0, 1 - Math.hypot(px - (dotCx - dotR * 0.28), py - (dotCy - dotR * 0.28)) / (dotR * 1.1));
          blendOver(buf, idx, 118 + hl * 85, 152 + hl * 75, 255, dotMask * bodyMask);
        }
      }
    }
  }
  return buf;
}

function encodeIcns(entries) {
  const chunks = entries.map(([ostype, pngBuf]) => {
    const header = Buffer.alloc(8);
    header.write(ostype, 0, 4, "ascii");
    header.writeUInt32BE(pngBuf.length + 8, 4);
    return Buffer.concat([header, pngBuf]);
  });
  const totalSize = 8 + chunks.reduce((sum, c) => sum + c.length, 0);
  const top = Buffer.alloc(8);
  top.write("icns", 0, 4, "ascii");
  top.writeUInt32BE(totalSize, 4);
  return Buffer.concat([top, ...chunks]);
}

function main() {
  const pngBySize = new Map();
  for (const px of [16, 32, 64, 128, 256, 512, 1024]) {
    pngBySize.set(px, encodeRgbaPng(px, px, renderIconRgba(px)));
  }
  fs.writeFileSync(OUT_PNG, pngBySize.get(1024));
  fs.writeFileSync(OUT_DOCK_PNG, pngBySize.get(512));
  for (const px of [256, 512]) {
    fs.writeFileSync(path.join(ROOT, "assets", "icons", px + "x" + px + ".png"), pngBySize.get(px));
  }

  // PNG-in-ICO and monochrome menu-bar glyphs from the same circular mark.
  const header = Buffer.alloc(22);
  for (const offset of [2, 4, 10]) header.writeUInt16LE(1, offset);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(pngBySize.get(256).length, 14);
  header.writeUInt32LE(22, 18);
  fs.writeFileSync(OUT_PNG.replace(".png", ".ico"), Buffer.concat([header, pngBySize.get(256)]));
  for (const size of [16, 32]) for (const mark of ["tray", "flash"]) {
    const pixels = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const r = Math.hypot(i % size + 0.5 - size / 2, Math.floor(i / size) + 0.5 - size / 2) / size;
      if (r < 0.44 && (r > 0.32 || r < 0.15 || mark === "flash")) pixels[i * 4 + 3] = 255;
    }
    const suffix = size === 32 ? "@2x" : "";
    fs.writeFileSync(path.join(ROOT, "assets", "character-os-" + mark + "Template" + suffix + ".png"), encodeRgbaPng(size, size, pixels));
  }

  // Modern Apple ICNS container supporting macOS 10.12+ through Tahoe (all Retina scales)
  const icns = encodeIcns([
    ["icp4", pngBySize.get(16)],
    ["icp5", pngBySize.get(32)],
    ["icp6", pngBySize.get(64)],
    ["ic07", pngBySize.get(128)],
    ["ic08", pngBySize.get(256)],
    ["ic09", pngBySize.get(512)],
    ["ic10", pngBySize.get(1024)],
    ["ic11", pngBySize.get(32)],
    ["ic12", pngBySize.get(64)],
    ["ic13", pngBySize.get(256)],
    ["ic14", pngBySize.get(512)],
  ]);
  fs.writeFileSync(OUT_ICNS, icns);
  console.log("Generated Character OS icons:", OUT_PNG, OUT_DOCK_PNG, OUT_ICNS);
}

main();
