import { FRAME_BYTES, MAX_FRAMES } from './bitmap.js';

const VERSION = 1;

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

// Animations become short enough for a link because each frame is stored as the
// difference to the one before, and those differences compress well.
export async function encodeProject({ frames, delay }) {
  const raw = new Uint8Array(4 + frames.length * FRAME_BYTES);
  raw.set([VERSION, delay & 255, delay >> 8, frames.length]);
  frames.forEach((bits, n) => {
    for (let i = 0; i < FRAME_BYTES; i++) raw[4 + n * FRAME_BYTES + i] = bits[i] ^ (n ? frames[n - 1][i] : 0);
  });
  const packed = await pipe(raw, new CompressionStream('deflate-raw'));
  let text = '';
  for (const byte of packed) text += String.fromCharCode(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export async function decodeProject(text) {
  const packed = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  const raw = await pipe(packed, new DecompressionStream('deflate-raw'));
  const count = raw[3];
  if (raw[0] !== VERSION || !count || count > MAX_FRAMES || raw.length !== 4 + count * FRAME_BYTES) {
    throw new Error('This link is damaged or incomplete.');
  }
  const frames = [];
  for (let n = 0; n < count; n++) {
    const bits = raw.slice(4 + n * FRAME_BYTES, 4 + (n + 1) * FRAME_BYTES);
    if (n) for (let i = 0; i < FRAME_BYTES; i++) bits[i] ^= frames[n - 1][i];
    frames.push(bits);
  }
  return { frames, delay: Math.max(10, raw[1] | (raw[2] << 8)) };
}
