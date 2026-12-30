import { WIDTH, HEIGHT, createBitmap, setPixel } from './bitmap.js';

export const DEFAULTS = { mode: 'floyd', threshold: 128, brightness: 0, contrast: 100, invert: false, fit: 'contain', background: 'black' };

const BAYER = [
  [0, 32, 8, 40, 2, 34, 10, 42], [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38], [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41], [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37], [63, 31, 55, 23, 61, 29, 53, 21],
];

// Error diffusion: [dx, dy, share of the error]
const KERNELS = {
  floyd: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
  atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]],
};

export function toGray(rgba) {
  const gray = new Float32Array(rgba.length / 4);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }
  return gray;
}

// Turns 128x64 gray values (0 to 255) into a bitmap.
export function dither(gray, options = {}) {
  const { mode, threshold, brightness, contrast, invert } = { ...DEFAULTS, ...options };
  const values = Float32Array.from(gray, (v) =>
    Math.min(255, Math.max(0, (v + brightness - 128) * (contrast / 100) + 128)));
  const kernel = KERNELS[mode];
  const bits = createBitmap();
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const value = values[y * WIDTH + x];
      const limit = mode === 'bayer' ? threshold + (BAYER[y & 7][x & 7] + 0.5) * 4 - 128 : threshold;
      const on = value >= limit;
      if (on !== invert) setPixel(bits, x, y);
      if (!kernel) continue;
      const error = value - (on ? 255 : 0);
      for (const [dx, dy, share] of kernel) {
        const i = x + dx;
        const j = y + dy;
        if (i >= 0 && i < WIDTH && j < HEIGHT) values[j * WIDTH + i] += error * share;
      }
    }
  }
  return bits;
}

// Otsu's method: the threshold that separates dark and bright pixels best.
export function otsu(gray) {
  const histogram = new Array(256).fill(0);
  let sum = 0;
  for (const v of gray) {
    const level = Math.round(v);
    histogram[level]++;
    sum += level;
  }
  let below = 0;
  let sumBelow = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    below += histogram[t];
    sumBelow += t * histogram[t];
    const above = gray.length - below;
    if (!below || !above) continue;
    const variance = below * above * (sumBelow / below - (sum - sumBelow) / above) ** 2;
    if (variance > best) {
      best = variance;
      threshold = t + 1;
    }
  }
  return threshold;
}

// Logos and line art look best with a hard threshold. Photos need dithering, and in
// animations the fixed Bayer pattern flickers less than error diffusion.
export function suggestSettings(gray, animated) {
  const extremes = gray.reduce((n, v) => n + (v < 40 || v > 215), 0) / gray.length;
  if (extremes > 0.85) return { ...DEFAULTS, mode: 'threshold', threshold: otsu(gray) };
  return { ...DEFAULTS, mode: animated ? 'bayer' : 'floyd' };
}
