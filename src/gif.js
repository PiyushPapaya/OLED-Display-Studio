import { WIDTH, HEIGHT, getPixel } from './bitmap.js';

const MAX_PIXELS = 4096 * 4096;

// Reads the structure of a GIF without unpacking the pixels yet.
export function parseGif(bytes) {
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  if (header !== 'GIF87a' && header !== 'GIF89a') throw new Error('This is not a GIF file.');
  const u16 = (i) => bytes[i] | (bytes[i + 1] << 8);
  const gif = { width: u16(6), height: u16(8), frames: [] };
  const checkSize = ({ width, height }) => {
    if (width * height > MAX_PIXELS) throw new Error('This GIF is too large.');
  };
  checkSize(gif);
  let pos = 13;
  const readPalette = (flags) => {
    if (!(flags & 0x80)) return null;
    const size = 3 * (2 << (flags & 7));
    pos += size;
    return bytes.subarray(pos - size, pos);
  };
  const skipBlocks = () => {
    while (bytes[pos]) pos += bytes[pos] + 1;
    pos++;
  };
  const globalPalette = readPalette(bytes[10]);
  let control = {};
  while (pos < bytes.length && bytes[pos] !== 0x3b) {
    const type = bytes[pos++];
    if (type === 0x21) {
      if (bytes[pos++] === 0xf9) {
        const flags = bytes[pos + 1];
        control = {
          disposal: (flags >> 2) & 7,
          delay: u16(pos + 2) * 10,
          transparent: flags & 1 ? bytes[pos + 4] : -1,
        };
      }
      skipBlocks();
    } else if (type === 0x2c) {
      const frame = { x: u16(pos), y: u16(pos + 2), width: u16(pos + 4), height: u16(pos + 6), ...control };
      checkSize(frame);
      const flags = bytes[pos + 8];
      pos += 9;
      frame.interlaced = Boolean(flags & 0x40);
      frame.palette = readPalette(flags) ?? globalPalette;
      if (!frame.palette) throw new Error('This GIF has no colour table.');
      frame.codeSize = bytes[pos++];
      frame.start = pos;
      skipBlocks();
      // Browsers play delays of 0 and 10 ms as 100 ms.
      frame.delay = frame.delay > 10 ? frame.delay : 100;
      gif.frames.push(frame);
      control = {};
    } else {
      break; // Trailing garbage. The frames before it are still fine.
    }
  }
  if (!gif.frames.length) throw new Error('This GIF has no frames.');
  return gif;
}

function unpackLzw(bytes, pos, codeSize, length) {
  const out = new Uint8Array(length);
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  const clear = 1 << codeSize;
  for (let i = 0; i < clear; i++) suffix[i] = i;
  let size = codeSize + 1;
  let next = clear + 2;
  let previous = -1;
  let first = 0;
  let buffer = 0;
  let bitCount = 0;
  let left = 0;
  let written = 0;
  while (written < length) {
    while (bitCount < size) {
      if (!left) {
        left = bytes[pos++];
        if (!left) return out;
      }
      buffer |= bytes[pos++] << bitCount;
      bitCount += 8;
      left--;
    }
    let code = buffer & ((1 << size) - 1);
    buffer >>= size;
    bitCount -= size;
    if (code === clear) {
      size = codeSize + 1;
      next = clear + 2;
      previous = -1;
      continue;
    }
    if (code === clear + 1 || code > next || (previous < 0 && code >= clear)) return out;
    const current = code;
    let depth = 0;
    if (code === next) {
      stack[depth++] = first;
      code = previous;
    }
    while (code > clear) {
      stack[depth++] = suffix[code];
      code = prefix[code];
    }
    first = suffix[code];
    stack[depth++] = first;
    while (depth && written < length) out[written++] = stack[--depth];
    if (previous >= 0 && next < 4096) {
      prefix[next] = previous;
      suffix[next++] = first;
      if (next === 1 << size && size < 12) size++;
    }
    previous = current;
  }
  return out;
}

// Yields each finished picture as RGBA. The buffer is reused, so copy it if you keep it.
export function* renderGif(bytes, gif = parseGif(bytes)) {
  const canvas = new Uint8ClampedArray(gif.width * gif.height * 4);
  for (const frame of gif.frames) {
    const before = frame.disposal === 3 ? canvas.slice() : null;
    const pixels = unpackLzw(bytes, frame.start, frame.codeSize, frame.width * frame.height);
    const rows = [];
    if (frame.interlaced) {
      for (const [from, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
        for (let y = from; y < frame.height; y += step) rows.push(y);
      }
    }
    const eachPixel = (draw) => {
      for (let j = 0; j < frame.height; j++) {
        const y = frame.y + (rows[j] ?? j);
        if (y >= gif.height) continue;
        for (let i = 0; i < frame.width && frame.x + i < gif.width; i++) {
          draw((y * gif.width + frame.x + i) * 4, pixels[j * frame.width + i]);
        }
      }
    };
    eachPixel((at, color) => {
      if (color === frame.transparent) return;
      canvas.set(frame.palette.subarray(color * 3, color * 3 + 3), at);
      canvas[at + 3] = 255;
    });
    yield canvas;
    if (frame.disposal === 2) eachPixel((at) => canvas.fill(0, at, at + 4));
    if (before) canvas.set(before);
  }
}

function packLzw(pixels, codeSize) {
  const out = [];
  const clear = 1 << codeSize;
  let buffer = 0;
  let bitCount = 0;
  let size;
  let next;
  let table;
  const emit = (code) => {
    buffer |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      out.push(buffer & 255);
      buffer >>= 8;
      bitCount -= 8;
    }
  };
  const reset = () => {
    size = codeSize + 1;
    next = clear + 2;
    table = new Map();
  };
  reset();
  emit(clear);
  let current = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const key = (current << 8) | pixels[i];
    if (table.has(key)) {
      current = table.get(key);
      continue;
    }
    emit(current);
    if (next === 4096) {
      emit(clear);
      reset();
    } else {
      if (next === 1 << size) size++;
      table.set(key, next++);
    }
    current = pixels[i];
  }
  emit(current);
  emit(clear + 1);
  if (bitCount) out.push(buffer & 255);
  return out;
}

// colorAt(y) returns the [r, g, b] of a lit pixel in that row, so two-colour displays work too.
export function encodeGif(frames, delay, { scale = 4, colorAt = () => [255, 255, 255] } = {}) {
  const width = WIDTH * scale;
  const height = HEIGHT * scale;
  const palette = [[0, 0, 0], colorAt(0), colorAt(HEIGHT - 1), [0, 0, 0]];
  const u16 = (n) => [n & 255, n >> 8];
  const chunks = [
    [...'GIF89a'].map((c) => c.charCodeAt(0)),
    [...u16(width), ...u16(height), 0xf1, 0, 0],
    palette.flat(),
    [0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0],
  ];
  const split = Array.from({ length: HEIGHT }, (_, y) => (String(colorAt(y)) === String(palette[1]) ? 1 : 2));
  for (const bits of frames) {
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const row = Math.floor(y / scale);
      for (let x = 0; x < width; x++) {
        if (getPixel(bits, Math.floor(x / scale), row)) pixels[y * width + x] = split[row];
      }
    }
    chunks.push([0x21, 0xf9, 4, 4, ...u16(Math.max(2, Math.round(delay / 10))), 0, 0]);
    chunks.push([0x2c, 0, 0, 0, 0, ...u16(width), ...u16(height), 0, 2]);
    const data = packLzw(pixels, 2);
    for (let i = 0; i < data.length; i += 255) {
      const block = data.slice(i, i + 255);
      chunks.push([block.length, ...block]);
    }
    chunks.push([0]);
  }
  chunks.push([0x3b]);
  return Uint8Array.from(chunks.flat());
}
