#!/usr/bin/env node
/**
 * Generate PNG icons for the DocTyper Chrome extension.
 * Uses raw PNG encoding (no dependencies).
 */

const fs = require('fs');
const zlib = require('zlib');

function createPNG(width, height, drawFn) {
  // Create RGBA pixel buffer
  const pixels = Buffer.alloc(width * height * 4, 0);

  drawFn(pixels, width, height);

  // Build PNG
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;  // bit depth
  ihdrData[9] = 6;  // color type: RGBA
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdr = makeChunk('IHDR', ihdrData);

  // IDAT chunk — raw pixel data with filter bytes
  const rawData = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    rawData[y * (1 + width * 4)] = 0; // filter: None
    pixels.copy(rawData, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(rawData);
  const idat = makeChunk('IDAT', compressed);

  // IEND chunk
  const iend = makeChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdr, idat, iend]);
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuffer, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuffer, data, crc]);
}

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function setPixel(pixels, width, x, y, r, g, b, a) {
  if (x < 0 || x >= width || y < 0) return;
  const idx = (y * width + x) * 4;
  if (idx + 3 >= pixels.length) return;
  // Alpha blend
  const srcA = a / 255;
  const dstA = pixels[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA > 0) {
    pixels[idx]     = Math.round((r * srcA + pixels[idx] * dstA * (1 - srcA)) / outA);
    pixels[idx + 1] = Math.round((g * srcA + pixels[idx + 1] * dstA * (1 - srcA)) / outA);
    pixels[idx + 2] = Math.round((b * srcA + pixels[idx + 2] * dstA * (1 - srcA)) / outA);
    pixels[idx + 3] = Math.round(outA * 255);
  }
}

function fillCircle(pixels, width, height, cx, cy, r, red, green, blue, alpha) {
  const r2 = r * r;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(height - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(width - 1, Math.ceil(cx + r)); x++) {
      const dx = x - cx + 0.5;
      const dy = y - cy + 0.5;
      const dist2 = dx * dx + dy * dy;
      if (dist2 <= r2) {
        // Anti-alias edge
        const edge = Math.sqrt(dist2) - r + 1;
        const aa = edge > 0 ? Math.max(0, 1 - edge) : 1;
        setPixel(pixels, width, x, y, red, green, blue, Math.round(alpha * aa));
      }
    }
  }
}

function fillRoundRect(pixels, width, height, x, y, w, h, r, red, green, blue, alpha) {
  for (let py = y; py < y + h && py < height; py++) {
    for (let px = x; px < x + w && px < width; px++) {
      // Check if inside rounded corners
      let inside = true;
      let dist = 0;

      // Top-left corner
      if (px < x + r && py < y + r) {
        const dx = px - (x + r) + 0.5;
        const dy = py - (y + r) + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - r;
        inside = dist <= 0;
      }
      // Top-right corner
      else if (px >= x + w - r && py < y + r) {
        const dx = px - (x + w - r) + 0.5;
        const dy = py - (y + r) + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - r;
        inside = dist <= 0;
      }
      // Bottom-left corner
      else if (px < x + r && py >= y + h - r) {
        const dx = px - (x + r) + 0.5;
        const dy = py - (y + h - r) + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - r;
        inside = dist <= 0;
      }
      // Bottom-right corner
      else if (px >= x + w - r && py >= y + h - r) {
        const dx = px - (x + w - r) + 0.5;
        const dy = py - (y + h - r) + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - r;
        inside = dist <= 0;
      }

      if (inside || dist < 1) {
        const aa = dist > 0 ? Math.max(0, 1 - dist) : 1;
        setPixel(pixels, width, px, py, red, green, blue, Math.round(alpha * aa));
      }
    }
  }
}

function drawIcon(pixels, width, height) {
  const s = width / 128; // Scale factor

  // Background: rounded rectangle with gradient (indigo → purple)
  const cornerR = Math.round(24 * s);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Gradient from top-left (indigo) to bottom-right (purple)
      const t = (x / width + y / height) / 2;
      const r = Math.round(99 + (139 - 99) * t);   // 99→139
      const g = Math.round(102 + (92 - 102) * t);   // 102→92
      const b = Math.round(241 + (246 - 241) * t);   // 241→246

      // Check rounded corners
      let inside = true;
      let dist = 0;

      if (x < cornerR && y < cornerR) {
        const dx = x - cornerR + 0.5;
        const dy = y - cornerR + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - cornerR;
        inside = dist <= 0;
      } else if (x >= width - cornerR && y < cornerR) {
        const dx = x - (width - cornerR) + 0.5;
        const dy = y - cornerR + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - cornerR;
        inside = dist <= 0;
      } else if (x < cornerR && y >= height - cornerR) {
        const dx = x - cornerR + 0.5;
        const dy = y - (height - cornerR) + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - cornerR;
        inside = dist <= 0;
      } else if (x >= width - cornerR && y >= height - cornerR) {
        const dx = x - (width - cornerR) + 0.5;
        const dy = y - (height - cornerR) + 0.5;
        dist = Math.sqrt(dx * dx + dy * dy) - cornerR;
        inside = dist <= 0;
      }

      if (inside || dist < 1) {
        const aa = dist > 0 ? Math.max(0, 1 - dist) : 1;
        setPixel(pixels, width, x, y, r, g, b, Math.round(255 * aa));
      }
    }
  }

  // Draw a stylized "T" cursor in white
  const cx = width / 2;
  const cy = height / 2;

  // Horizontal bar of T
  const barW = Math.round(48 * s);
  const barH = Math.round(10 * s);
  const barR = Math.round(5 * s);
  const barY = Math.round(cy - 28 * s);
  fillRoundRect(pixels, width, height,
    Math.round(cx - barW / 2), barY, barW, barH, barR,
    255, 255, 255, 240);

  // Vertical stroke of T
  const strokeW = Math.round(12 * s);
  const strokeH = Math.round(52 * s);
  const strokeR = Math.round(6 * s);
  const strokeY = barY + barH - Math.round(2 * s);
  fillRoundRect(pixels, width, height,
    Math.round(cx - strokeW / 2), strokeY, strokeW, strokeH, strokeR,
    255, 255, 255, 240);

  // Blinking cursor line at bottom
  const cursorW = Math.round(3 * s);
  const cursorH = Math.round(16 * s);
  const cursorX = Math.round(cx + 20 * s);
  const cursorY = Math.round(cy + 10 * s);
  fillRoundRect(pixels, width, height,
    cursorX, cursorY, cursorW, cursorH, Math.round(1.5 * s),
    255, 255, 255, 180);

  // Subtle inner glow at top
  for (let y = 0; y < Math.round(40 * s); y++) {
    const alpha = Math.round(25 * (1 - y / (40 * s)));
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (pixels[idx + 3] > 0) {
        setPixel(pixels, width, x, y, 255, 255, 255, alpha);
      }
    }
  }
}

// Generate icons at 16, 48, and 128 px
const sizes = [16, 48, 128];
for (const size of sizes) {
  const png = createPNG(size, size, drawIcon);
  const path = `icons/icon${size}.png`;
  fs.writeFileSync(path, png);
  console.log(`Created ${path} (${png.length} bytes)`);
}

console.log('All icons generated.');
