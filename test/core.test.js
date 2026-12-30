import test from 'node:test';
import assert from 'node:assert/strict';
import { createBitmap, drawText, floodFill, drawRect, getPixel, invert, setPixel, shift, textWidth, FRAME_BYTES, MAX_FRAMES } from '../src/bitmap.js';
import { dither, otsu, suggestSettings } from '../src/dither.js';
import { encodeGif, parseGif, renderGif } from '../src/gif.js';
import { decodeProject, encodeProject } from '../src/share.js';
import { SimulatedDevice, clearDisplay, sendAnimation, sendSpeed } from '../src/device.js';
import { toHeader } from '../src/export.js';
import { EXAMPLES } from '../src/examples.js';

const count = (bits) => bits.reduce((n, byte) => n + byte.toString(2).replaceAll('0', '').length, 0);
const noPause = { pace: { chunk: 0, frame: 0, command: 0 } };
const noise = (seed) => Uint8Array.from({ length: FRAME_BYTES }, (_, i) => (i * seed * 2654435761) >>> 24);

test('pixels are stored in XBM order', () => {
  const bits = createBitmap();
  setPixel(bits, 0, 0);
  setPixel(bits, 9, 1);
  setPixel(bits, 200, 0); // outside, ignored
  assert.equal(bits[0], 0b1);
  assert.equal(bits[17], 0b10);
  assert.equal(count(bits), 2);
});

test('flood fill stays inside an outline', () => {
  const bits = createBitmap();
  drawRect(bits, 10, 10, 19, 19);
  floodFill(bits, 15, 15);
  assert.equal(count(bits), 100);
});

test('shift wraps around and invert flips every pixel', () => {
  const bits = noise(3);
  assert.deepEqual(shift(shift(bits, 5, -7), -5, 7), bits);
  assert.equal(count(bits) + count(invert(bits)), 8192);
});

test('text fits its measured width, umlauts included', () => {
  const bits = createBitmap();
  drawText(bits, 'Grüße', 0, 0, { scale: 2 });
  for (let y = 0; y < 16; y++) assert.equal(getPixel(bits, textWidth('Grüße', 2), y), 0);
  assert.ok(count(bits) > 100);
});

test('every dithering mode keeps the average brightness of a gray area', () => {
  const gray = new Float32Array(8192).fill(64);
  for (const mode of ['floyd', 'bayer']) {
    assert.ok(Math.abs(count(dither(gray, { mode })) / 8192 - 0.25) < 0.02, mode);
  }
  assert.equal(count(dither(gray, { mode: 'threshold' })), 0);
  assert.equal(count(dither(gray, { mode: 'threshold', invert: true })), 8192);
});

test('a two-tone picture gets a threshold between its tones', () => {
  const gray = Float32Array.from({ length: 8192 }, (_, i) => (i % 3 ? 20 : 230));
  assert.ok(otsu(gray) > 20 && otsu(gray) <= 230);
  assert.equal(suggestSettings(gray, false).mode, 'threshold');
  assert.equal(suggestSettings(new Float32Array(8192).fill(120), true).mode, 'bayer');
});

test('an exported GIF reads back as the same frames', () => {
  const frames = [noise(5), noise(11), EXAMPLES.cube.make()[0]];
  const bytes = encodeGif(frames, 60, { scale: 2 });
  const gif = parseGif(bytes);
  assert.deepEqual([gif.width, gif.height, gif.frames.length, gif.frames[0].delay], [256, 128, 3, 60]);
  let n = 0;
  for (const rgba of renderGif(bytes, gif)) {
    const bits = createBitmap();
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) if (rgba[(y * 2 * 256 + x * 2) * 4]) setPixel(bits, x, y);
    assert.deepEqual(bits, frames[n++]);
  }
});

test('broken GIFs give an error', () => {
  assert.throws(() => parseGif(new Uint8Array(20)), /not a GIF/);
  const huge = encodeGif([noise(5)], 60);
  huge.fill(255, 6, 10);
  assert.throws(() => parseGif(huge), /too large/);
});

test('a share link brings back the project, and a damaged one is refused', async () => {
  const project = { frames: [noise(5), noise(7)], delay: 1234 };
  const text = await encodeProject(project);
  assert.match(text, /^[\w-]+$/);
  assert.deepEqual(await decodeProject(text), project);
  await assert.rejects(decodeProject(text.slice(0, 40)));
});

test('a link that unpacks to far too much is refused', async () => {
  const stream = new Blob([new Uint8Array(5_000_000)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bomb = Buffer.from(await new Response(stream).arrayBuffer()).toString('base64url');
  await assert.rejects(decodeProject(bomb), /too much/);
});

test('the simulated board plays what was sent', async () => {
  let now = 0;
  const device = new SimulatedDevice(() => now);
  const frames = [noise(5), noise(7), noise(9)];
  const progress = [];
  await sendAnimation(device, frames, 50, { ...noPause, onProgress: (n) => progress.push(n) });
  assert.deepEqual(progress, [1, 2, 3]);
  assert.deepEqual(device.frames, frames);
  assert.deepEqual(device.screen(), frames[0]);
  now = 60;
  assert.deepEqual(device.screen(), frames[1]);
  await sendSpeed(device, 100);
  assert.deepEqual(device.screen(), frames[1]);
  now = 160;
  assert.deepEqual(device.screen(), frames[2]);
  await clearDisplay(device);
  assert.equal(device.frames.length, 0);
});

test('the simulated board ignores frames nobody announced', async () => {
  const device = new SimulatedDevice(() => 0);
  await device.write('data', new Uint8Array(512));
  await device.write('data', new Uint8Array(512));
  assert.equal(device.frames.length, 0);
});

test('the C header holds every byte', () => {
  const frames = [noise(5), noise(7)];
  const bytes = toHeader(frames, 80).match(/0x[0-9A-F]{2}/g).map(Number);
  assert.deepEqual(bytes, [...frames[0], ...frames[1]]);
});

test('examples fit on the board and move', () => {
  for (const { name, make } of Object.values(EXAMPLES)) {
    const frames = make();
    assert.ok(frames.length > 1 && frames.length <= MAX_FRAMES, name);
    assert.ok(frames.every((bits) => bits.length === FRAME_BYTES && count(bits) > 50), name);
    assert.ok(frames.some((bits) => count(bits) !== count(frames[0])), name);
  }
});
