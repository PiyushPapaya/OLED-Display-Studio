import { WIDTH, HEIGHT, createBitmap, drawLine, drawText, fillRect, setPixel } from './bitmap.js';
import { dither } from './dither.js';

const TAU = Math.PI * 2;
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

function roundedBox(bits, cx, cy, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  for (let y = Math.round(cy - h / 2); y < cy + h / 2; y++) {
    for (let x = Math.round(cx - w / 2); x < cx + w / 2; x++) {
      const dx = Math.max(0, Math.abs(x + 0.5 - cx) - (w / 2 - r));
      const dy = Math.max(0, Math.abs(y + 0.5 - cy) - (h / 2 - r));
      if (dx * dx + dy * dy <= r * r) setPixel(bits, x, y);
    }
  }
}

// Straight glances, a blink, a look to each side. Values between the keys are eased.
function eyes() {
  const keys = [ // frame, x, y, openness
    [0, 0, 0, 1], [8, 0, 0, 1], [10, 0, 0, 0.06], [13, 0, 0, 1], [18, 0, 0, 1], [21, -18, -3, 1],
    [29, -18, -3, 1], [33, 18, -3, 1], [38, 18, -3, 1], [40, 18, 2, 0.06], [43, 18, 2, 1], [47, 0, 0, 1], [50, 0, 0, 1],
  ];
  return times(50, (i) => {
    const k = keys.findLastIndex(([at]) => at <= i);
    const [from, to] = [keys[k], keys[k + 1]];
    const t = (i - from[0]) / (to[0] - from[0]);
    const ease = t * t * (3 - 2 * t);
    const [x, y, open] = [1, 2, 3].map((n) => from[n] + (to[n] - from[n]) * ease);
    const bits = createBitmap();
    for (const side of [-1, 1]) {
      // The eye on the side it looks to grows a little, which gives depth.
      const grow = 1 + (side * x) / 150;
      roundedBox(bits, 64 + side * 22 + x, 32 + y, 30 * grow, Math.max(3, 38 * open * grow), 9);
    }
    return bits;
  });
}

function donut() {
  const n = 40;
  return times(n, (i) => {
    // Half a turn maps the ring onto itself, so the loop has no seam.
    const a = (Math.PI * i) / n;
    const [sinA, cosA, sinB, cosB] = [Math.sin(a), Math.cos(a), Math.sin(0.5), Math.cos(0.5)];
    const light = new Float32Array(WIDTH * HEIGHT);
    const depth = new Float32Array(WIDTH * HEIGHT);
    for (let u = 0; u < TAU; u += 0.03) {
      for (let v = 0; v < TAU; v += 0.012) {
        const turn = (px, py, pz) => {
          const y = py * cosA - pz * sinA;
          const z = py * sinA + pz * cosA;
          return [px * cosB - y * sinB, px * sinB + y * cosB, z];
        };
        const ring = 2 + Math.cos(u);
        const [x, y, z] = turn(ring * Math.cos(v), ring * Math.sin(v), Math.sin(u));
        const [nx, ny, nz] = turn(Math.cos(u) * Math.cos(v), Math.cos(u) * Math.sin(v), Math.sin(u));
        const near = 1 / (z + 7);
        const at = Math.round(32 + y * near * 60) * WIDTH + Math.round(64 + x * near * 60);
        if (near <= depth[at]) continue;
        depth[at] = near;
        light[at] = 30 + 225 * Math.max(0, (-nx * 0.4 - ny * 0.6 - nz * 0.7));
      }
    }
    return dither(light, { mode: 'bayer' });
  });
}

function cube() {
  const n = 30;
  const corners = times(8, (i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
  return times(n, (i) => {
    const a = (Math.PI / 2) * (i / n); // A quarter turn looks like the start again.
    const points = corners.map(([x, y, z]) => {
      const rx = x * Math.cos(a) - z * Math.sin(a);
      const rz = x * Math.sin(a) + z * Math.cos(a);
      const ry = y * Math.cos(0.5) - rz * Math.sin(0.5);
      const near = 88 / (y * Math.sin(0.5) + rz * Math.cos(0.5) + 5);
      return [Math.round(64 + rx * near), Math.round(32 + ry * near)];
    });
    const bits = createBitmap();
    corners.forEach((_, p) => {
      for (const bit of [1, 2, 4]) if (!(p & bit)) drawLine(bits, ...points[p], ...points[p | bit]);
    });
    points.forEach(([x, y]) => fillRect(bits, x - 1, y - 1, 3, 3));
    return bits;
  });
}

function stars() {
  const n = 40;
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const field = times(90, () => ({ angle: random() * TAU, radius: 4 + random() * 22, z: random() }));
  return times(n, (i) => {
    const bits = createBitmap();
    for (const { angle, radius, z } of field) {
      const at = (depth) => [Math.round(64 + (Math.cos(angle) * radius) / depth), Math.round(32 + (Math.sin(angle) * radius) / depth)];
      const depth = 1 - ((z + i / n) % 1) + 0.04;
      drawLine(bits, ...at(depth), ...at(Math.min(1.04, depth + 0.045)));
    }
    return bits;
  });
}

function scope() {
  const n = 48;
  return times(n, (i) => {
    const bits = createBitmap();
    for (let x = 0; x < WIDTH; x += 16) for (let y = 0; y < HEIGHT; y += 4) setPixel(bits, x, y);
    for (let y = 0; y < HEIGHT; y += 16) for (let x = 0; x < WIDTH; x += 4) setPixel(bits, x, y);
    const point = (t) => [Math.round(64 + 52 * Math.sin(3 * t + (TAU * i) / n)), Math.round(32 + 28 * Math.sin(2 * t))];
    for (let s = 0; s < 240; s++) drawLine(bits, ...point((TAU * s) / 240), ...point((TAU * (s + 1)) / 240));
    return bits;
  });
}

function marquee() {
  const text = 'HELLO WORLD! ';
  const width = text.length * 18;
  const step = 6;
  return times(width / step, (i) => {
    const bits = createBitmap();
    [...text, ...text].forEach((char, c) => {
      const wave = Math.round(9 * Math.sin((c / text.length) * TAU * 2 + (i * step * TAU) / width));
      drawText(bits, char, c * 18 - i * step, 20 + wave, { scale: 3 });
    });
    return bits;
  });
}

export const EXAMPLES = {
  eyes: { name: 'Robot eyes', delay: 60, make: eyes },
  donut: { name: 'Donut', delay: 60, make: donut },
  cube: { name: 'Cube', delay: 50, make: cube },
  stars: { name: 'Warp speed', delay: 50, make: stars },
  scope: { name: 'Oscilloscope', delay: 60, make: scope },
  marquee: { name: 'Hello world', delay: 60, make: marquee },
};
