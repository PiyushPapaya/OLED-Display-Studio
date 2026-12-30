import { FRAME_BYTES, MAX_FRAMES, createBitmap, drawText } from './bitmap.js';

const SERVICE = '12345678-1234-1234-1234-1234567890ab';
const CHARACTERISTICS = {
  data: '87654321-4321-4321-4321-ba0987654321',
  control: '87654321-4321-4321-4321-ba0987654322',
  speed: '87654321-4321-4321-4321-ba0987654323',
};
const CHUNK = 512;
const CMD_STOP = 0;
const CMD_CLEAR = 254;
const CMD_START = 255;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const speedBytes = (delay) => new Uint8Array([delay & 255, delay >> 8]);

// Pauses in ms. The board copies each chunk and must keep Bluetooth running meanwhile.
export const BOARD_PACE = { chunk: 150, frame: 200, command: 200 };
export const SIMULATOR_PACE = { chunk: 8, frame: 8, command: 60 };

// A link is anything with write(name, bytes): the real board or the simulated one.
export async function sendAnimation(link, frames, delay, { pace = BOARD_PACE, onProgress = () => {} } = {}) {
  await link.write('control', new Uint8Array([frames.length]));
  await wait(pace.command);
  for (const [i, bits] of frames.entries()) {
    for (let at = 0; at < FRAME_BYTES; at += CHUNK) {
      await link.write('data', bits.slice(at, at + CHUNK));
      await wait(pace.chunk);
    }
    onProgress(i + 1, frames.length);
    await wait(pace.frame);
  }
  await link.write('speed', speedBytes(delay));
  await wait(pace.command);
  await link.write('control', new Uint8Array([CMD_START]));
}

export const sendSpeed = (link, delay) => link.write('speed', speedBytes(delay));
export const clearDisplay = (link) => link.write('control', new Uint8Array([CMD_CLEAR]));

const message = (...lines) => {
  const bits = createBitmap();
  lines.forEach((line, i) => drawText(bits, line, 8, 22 + i * 13));
  return bits;
};

// Does what oled_display_studio.ino does, driven by the same bytes. Keep the two in step.
export class SimulatedDevice {
  frames = [];
  delay = 100;
  playing = false;
  receiving = false;
  #buffer = new Uint8Array(FRAME_BYTES);
  #received = 0;
  #startedAt = 0;
  #screen = message('Ready!', 'Waiting for a', 'connection...');

  constructor(now = () => performance.now()) {
    this.now = now;
  }

  async write(name, bytes) {
    if (name === 'data') this.#onData(bytes);
    else if (name === 'control') this.#onControl(bytes[0]);
    else this.#onSpeed(bytes[0] | (bytes[1] << 8));
  }

  // What the display shows right now.
  screen() {
    if (!this.playing) return this.#screen;
    return this.frames[Math.floor((this.now() - this.#startedAt) / this.delay) % this.frames.length];
  }

  #onData(bytes) {
    if (!this.receiving || this.frames.length >= MAX_FRAMES || this.#received + bytes.length > FRAME_BYTES) return;
    this.#buffer.set(bytes, this.#received);
    this.#received += bytes.length;
    if (this.#received < FRAME_BYTES) return;
    this.frames.push(this.#buffer.slice());
    this.#received = 0;
  }

  #onControl(command) {
    if (command >= 1 && command <= MAX_FRAMES) {
      this.#reset();
      this.receiving = true;
      this.#screen = message('Receiving', 'frames...');
    } else if (command === CMD_CLEAR) {
      this.#reset();
      this.#screen = message('Ready!');
    } else if (command === CMD_START) {
      this.receiving = false;
      this.playing = this.frames.length > 0;
      this.#startedAt = this.now();
    } else if (command === CMD_STOP) {
      this.#screen = this.screen();
      this.playing = false;
    }
  }

  #onSpeed(delay) {
    if (delay < 10 || delay > 60000) return;
    // Keep the current frame on screen when the speed changes.
    const elapsed = this.now() - this.#startedAt;
    this.#startedAt = this.now() - (elapsed / this.delay) * delay;
    this.delay = delay;
  }

  #reset() {
    this.frames = [];
    this.playing = false;
    this.receiving = false;
    this.#received = 0;
  }
}

export const bluetoothAvailable = () => typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);

// The Arduino over Web Bluetooth. onState gets 'connected', 'reconnecting' or 'disconnected'.
export class BluetoothDevice {
  #device;
  #characteristics = {};
  #wanted = false;
  #reconnecting = false;

  constructor(onState) {
    this.onState = onState;
  }

  async connect() {
    this.#device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Nano33' }],
      optionalServices: [SERVICE],
    });
    this.#device.addEventListener('gattserverdisconnected', () => this.#onLost());
    await this.#open();
    this.#wanted = true;
  }

  disconnect() {
    this.#wanted = false;
    this.#device?.gatt.disconnect();
    this.onState('disconnected');
  }

  async write(name, bytes, attempts = 3) {
    for (let attempt = 1; ; attempt++) {
      if (!this.#device?.gatt.connected) throw new Error('The connection to the board was lost.');
      try {
        return await this.#characteristics[name].writeValueWithResponse(bytes);
      } catch (error) {
        if (attempt === attempts) throw error;
        await wait(200 * attempt);
      }
    }
  }

  async #open() {
    const server = await this.#device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    for (const [name, uuid] of Object.entries(CHARACTERISTICS)) {
      this.#characteristics[name] = await service.getCharacteristic(uuid);
    }
    this.onState('connected');
  }

  async #onLost() {
    if (!this.#wanted || this.#reconnecting) return;
    this.#reconnecting = true;
    this.onState('reconnecting');
    for (let attempt = 0; attempt < 5 && this.#wanted && !this.#device.gatt.connected; attempt++) {
      await wait(3000);
      // The user may have pressed Disconnect meanwhile.
      if (this.#wanted) await this.#open().catch(() => {}); // The board may still be restarting.
    }
    this.#reconnecting = false;
    if (this.#wanted && !this.#device.gatt.connected) this.disconnect();
  }
}
