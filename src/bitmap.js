import { FONT } from './font.js';

export const WIDTH = 128;
export const HEIGHT = 64;
export const FRAME_BYTES = (WIDTH * HEIGHT) / 8;
export const MAX_FRAMES = 60;

// A bitmap is 1024 bytes in XBM order: row by row, leftmost pixel in the lowest bit.
// That is what U8g2's drawXBMP expects, so the same bytes go to the display unchanged.
export const createBitmap = () => new Uint8Array(FRAME_BYTES);

export function getPixel(bits, x, y) {
  return (bits[y * 16 + (x >> 3)] >> (x & 7)) & 1;
}

export function setPixel(bits, x, y, on = 1) {
  if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
  const i = y * 16 + (x >> 3);
  if (on) bits[i] |= 1 << (x & 7);
  else bits[i] &= ~(1 << (x & 7));
}

export function fillRect(bits, x, y, w, h, on = 1) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) setPixel(bits, i, j, on);
}

function dot(bits, x, y, size, on) {
  const o = (size - 1) >> 1;
  fillRect(bits, x - o, y - o, size, size, on);
}

export function drawLine(bits, x0, y0, x1, y1, on = 1, size = 1) {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    dot(bits, x0, y0, size, on);
    if (x0 === x1 && y0 === y1) return;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

export function drawRect(bits, x0, y0, x1, y1, { on = 1, size = 1, fill = false } = {}) {
  const [l, r] = x0 < x1 ? [x0, x1] : [x1, x0];
  const [t, b] = y0 < y1 ? [y0, y1] : [y1, y0];
  if (fill) return fillRect(bits, l, t, r - l + 1, b - t + 1, on);
  drawLine(bits, l, t, r, t, on, size);
  drawLine(bits, l, b, r, b, on, size);
  drawLine(bits, l, t, l, b, on, size);
  drawLine(bits, r, t, r, b, on, size);
}

export function drawEllipse(bits, x0, y0, x1, y1, { on = 1, size = 1, fill = false } = {}) {
  const [l, r] = x0 < x1 ? [x0, x1] : [x1, x0];
  const [t, b] = y0 < y1 ? [y0, y1] : [y1, y0];
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  const rx = (r - l + 1) / 2;
  const ry = (b - t + 1) / 2;
  const inside = (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let y = t; y <= b; y++) {
    for (let x = l; x <= r; x++) {
      if (!inside(x, y)) continue;
      if (fill) setPixel(bits, x, y, on);
      else if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) dot(bits, x, y, size, on);
    }
  }
}

export function floodFill(bits, x, y, on = 1) {
  if (getPixel(bits, x, y) === on) return;
  const stack = [[x, y]];
  while (stack.length) {
    const [i, j] = stack.pop();
    if (i < 0 || j < 0 || i >= WIDTH || j >= HEIGHT || getPixel(bits, i, j) === on) continue;
    setPixel(bits, i, j, on);
    stack.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
}

// Every character is five pixels wide plus one pixel of space.
export const textWidth = (text, scale = 1) => Math.max(0, [...text].length * 6 - 1) * scale;

export function drawText(bits, text, x, y, { scale = 1, on = 1 } = {}) {
  for (const char of text) {
    const glyph = FONT[char] ?? FONT['?'];
    glyph.forEach((column, i) => {
      for (let row = 0; row < 8; row++) {
        if ((column >> row) & 1) fillRect(bits, x + i * scale, y + row * scale, scale, scale, on);
      }
    });
    x += 6 * scale;
  }
}

export const invert = (bits) => bits.map((byte) => ~byte);

// Moves the picture and wraps it around the edges.
export function shift(bits, dx, dy) {
  const out = createBitmap();
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (getPixel(bits, x, y)) setPixel(out, (x + dx + WIDTH) % WIDTH, (y + dy + HEIGHT) % HEIGHT);
    }
  }
  return out;
}
