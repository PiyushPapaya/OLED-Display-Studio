import {
  WIDTH, HEIGHT, MAX_FRAMES, createBitmap, drawEllipse, drawLine, drawRect, drawText,
  floodFill, getPixel, invert, shift, textWidth,
} from './bitmap.js';
import { DEFAULTS, dither, suggestSettings, toGray } from './dither.js';
import { encodeGif, parseGif, renderGif } from './gif.js';
import { toHeader, toSketch } from './export.js';
import { decodeProject, encodeProject } from './share.js';
import {
  BOARD_PACE, SIMULATOR_PACE, BluetoothDevice, SimulatedDevice, bluetoothAvailable, clearDisplay, sendAnimation, sendSpeed,
} from './device.js';
import { EXAMPLES } from './examples.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const icon = (name) => `<svg aria-hidden="true"><use href="assets/icons.svg#i-${name}"/></svg>`;

const COLORS = {
  white: { name: 'White', top: '#eef3ff', rest: '#eef3ff' },
  blue: { name: 'Blue', top: '#4fb4ff', rest: '#4fb4ff' },
  dual: { name: 'Yellow and blue', top: '#ffd21f', rest: '#4fb4ff' },
};
const TOOLS = [
  ['pencil', 'Pencil', 'B'], ['eraser', 'Eraser', 'E'], ['line', 'Line', 'L'], ['rect', 'Rectangle', 'R'],
  ['ellipse', 'Ellipse', 'C'], ['fill', 'Fill', 'F'], ['text', 'Text', 'T'],
];
const STORAGE_KEY = 'oled-studio-project';

// ---------- State ----------

// A project is { frames, delay }. A frame is { bits, source? }: imported frames keep their
// picture and settings in source, so shading can still be changed later. Projects and
// frames are never modified in place, which makes undo a list of old projects.
let project = { frames: [{ bits: createBitmap() }], delay: 100 };
let index = 0;
let past = [];
let future = [];
let lastChange = null; // Changes with the same key, such as dragging a slider, undo as one.

let tool = 'pencil';
let brush = 1;
let textSize = 2;
let color = 'dual';
let onion = false;
let playing = false;
let playedAt = 0;
let stroke = null; // { start, last, base, bits } while the pointer is down
let hover = null;
let sending = false;

const simulator = new SimulatedDevice();
const board = new BluetoothDevice(onBoardState);
let connected = false;

const frame = () => project.frames[index];
const bitmaps = () => project.frames.map((f) => f.bits);

function change(next, { at = index, key = null, keep = true } = {}) {
  if (!key || key !== lastChange) {
    past.push({ project, index });
    if (past.length > 200) past.shift();
  }
  lastChange = key;
  future = [];
  show(next, at);
  if (keep) save();
}

function show(next, at) {
  project = next;
  index = clamp(at, 0, next.frames.length - 1);
  renderAll();
}

function travel(from, to) {
  if (!from.length) return;
  to.push({ project, index });
  const state = from.pop();
  lastChange = null;
  show(state.project, state.index);
  save();
}

function replaceFrame(bits) {
  setPlaying(false);
  change({ ...project, frames: project.frames.with(index, { bits }) });
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  const current = { frames: bitmaps(), delay: project.delay };
  saveTimer = setTimeout(async () => {
    try {
      localStorage.setItem(STORAGE_KEY, await encodeProject(current));
    } catch {
      // Storage can be full or blocked. The studio works without it.
    }
  }, 400);
}

// ---------- Drawing on screen ----------

function paint(canvas, bits, cell, { under, colors = COLORS[color] } = {}) {
  if (canvas.width !== WIDTH * cell) {
    canvas.width = WIDTH * cell;
    canvas.height = HEIGHT * cell;
  }
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#07090d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const gap = cell >= 4 ? Math.max(1, Math.round(cell / 9)) : 0; // The dark lines between real OLED pixels
  const dot = cell - gap;
  const layer = (picture, alpha) => {
    ctx.globalAlpha = alpha;
    for (let y = 0; y < HEIGHT; y++) {
      ctx.fillStyle = y < 16 ? colors.top : colors.rest;
      for (let x = 0; x < WIDTH; x++) if (getPixel(picture, x, y)) ctx.fillRect(x * cell, y * cell, dot, dot);
    }
    ctx.globalAlpha = 1;
  };
  if (gap && canvas === $('stage')) {
    ctx.fillStyle = '#12151b';
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) ctx.fillRect(x * cell, y * cell, dot, dot);
  }
  if (under) layer(under, 0.28);
  layer(bits, 1);
}

let stageCell = 6;
function fitStage() {
  const area = $('canvasArea');
  const ratio = devicePixelRatio || 1;
  const width = area.clientWidth - 24;
  const height = matchMedia('(max-width: 900px)').matches ? Infinity : area.clientHeight - 48;
  stageCell = Math.max(2, Math.floor(Math.min(width / WIDTH, height / HEIGHT) * ratio));
  $('stage').style.width = `${(stageCell * WIDTH) / ratio}px`;
  $('stage').style.height = `${(stageCell * HEIGHT) / ratio}px`;
  renderStage();
}

function renderStage() {
  let bits = stroke?.bits ?? frame().bits;
  if (tool === 'text' && hover && !playing) {
    bits = bits.slice();
    stampText(bits, hover);
  }
  const under = onion && !playing && index > 0 ? project.frames[index - 1].bits : null;
  paint($('stage'), bits, stageCell, { under });
}

const thumbs = [];
function renderStrip() {
  const strip = $('strip');
  while (thumbs.length > project.frames.length) thumbs.pop().button.remove();
  while (thumbs.length < project.frames.length) {
    const i = thumbs.length;
    const button = document.createElement('button');
    button.className = 'thumb';
    button.draggable = true;
    button.setAttribute('role', 'option');
    button.setAttribute('aria-label', `Frame ${i + 1}`);
    button.dataset.index = i;
    const canvas = document.createElement('canvas');
    const number = document.createElement('span');
    number.textContent = i + 1;
    button.append(canvas, number);
    strip.append(button);
    thumbs.push({ button, canvas });
  }
  project.frames.forEach(({ bits }, i) => {
    const thumb = thumbs[i];
    if (thumb.bits === bits && thumb.color === color) return;
    paint(thumb.canvas, bits, 2);
    Object.assign(thumb, { bits, color });
  });
  renderSelection();
}

function renderSelection() {
  thumbs.forEach(({ button }, i) => {
    button.setAttribute('aria-selected', i === index);
    button.tabIndex = i === index ? 0 : -1;
  });
  const { button } = thumbs[index];
  const strip = $('strip');
  const left = button.offsetLeft - strip.offsetLeft;
  if (left < strip.scrollLeft || left + button.offsetWidth > strip.scrollLeft + strip.clientWidth) {
    strip.scrollLeft = left - strip.clientWidth / 2;
  }
  $('frameLabel').textContent = `Frame ${index + 1} of ${project.frames.length}`;
}

function renderControls() {
  $('undoBtn').disabled = !past.length;
  $('redoBtn').disabled = !future.length;
  $('moveLeftBtn').disabled = index === 0;
  $('moveRightBtn').disabled = index === project.frames.length - 1;
  $('deleteBtn').disabled = project.frames.length === 1;
  $('addBtn').disabled = $('copyBtn').disabled = project.frames.length >= MAX_FRAMES;
  $('playBtn').disabled = project.frames.length === 1;
  $('speedRange').value = project.delay;
  if (document.activeElement !== $('speedInput')) $('speedInput').value = project.delay;
  $('fps').textContent = `${Number((1000 / project.delay).toFixed(1))} fps`;
  const kb = project.frames.length;
  $('exportHint').textContent = kb > 23
    ? `${kb} frames need ${kb} KB of flash. That is too much for an Arduino Uno, which holds 23. ESP boards have plenty of room.`
    : `${kb === 1 ? 'One frame needs' : `${kb} frames need`} ${kb} KB of flash.`;
}

function renderImagePanel() {
  const settings = frame().source?.settings;
  $('imageSettings').hidden = !settings;
  if (!settings) return;
  for (const name of ['mode', 'fit', 'background']) $(name).value = settings[name];
  for (const name of ['threshold', 'brightness', 'contrast']) {
    $(name).value = settings[name];
    $(`${name}Out`).textContent = settings[name] + (name === 'contrast' ? ' %' : '');
  }
  $('invertImage').checked = settings.invert;
  const count = project.frames.filter((f) => f.source?.batch === frame().source.batch).length;
  $('imageHint').textContent = `Applies to ${count === 1 ? 'this frame' : `all ${count} frames of this import`}. Drawing on a frame fixes its look.`;
}

function renderAll() {
  renderStage();
  renderStrip();
  renderControls();
  renderImagePanel();
}

function renderTools() {
  document.querySelectorAll('.tool').forEach((b) => {
    b.setAttribute('aria-checked', b.dataset.tool === tool);
    b.tabIndex = b.dataset.tool === tool ? 0 : -1;
  });
  const isText = tool === 'text';
  $('sizeGroup').hidden = tool === 'fill';
  $('filledOption').hidden = tool !== 'rect' && tool !== 'ellipse';
  $('textOption').hidden = !isText;
  buildSegmented($('sizes'), (isText ? [1, 2, 3, 4] : [1, 2, 3, 5]).map((n) => [n, n]), isText ? textSize : brush, (n) => {
    if (isText) textSize = n;
    else brush = n;
    renderTools();
  });
  renderStage();
}

function buildSegmented(root, entries, selected, onPick) {
  const hadFocus = root.contains(document.activeElement);
  root.replaceChildren(...entries.map(([value, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', value === selected);
    button.tabIndex = value === selected ? 0 : -1;
    button.onclick = () => onPick(value);
    return button;
  }));
  if (hadFocus) root.querySelector('[aria-checked="true"]').focus();
}

function pickColor(next) {
  color = next;
  localStorage.setItem('oled-studio-color', next);
  buildSegmented($('colors'), Object.entries(COLORS).map(([id, c]) => [id, c.name]), color, pickColor);
  renderStage();
  renderStrip();
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4000);
}

// ---------- Drawing tools ----------

function stampText(bits, [x, y]) {
  drawText(bits, $('textInput').value, x, y - 4 * textSize, { scale: textSize });
}

function pointerPixel(event) {
  const box = $('stage').getBoundingClientRect();
  return [
    Math.floor(((event.clientX - box.left) / box.width) * WIDTH),
    Math.floor(((event.clientY - box.top) / box.height) * HEIGHT),
  ];
}

function continueStroke(point, square) {
  const { start, last, base } = stroke;
  const options = { size: brush, fill: $('filled').checked };
  if (tool === 'pencil' || tool === 'eraser') {
    drawLine(stroke.bits, ...last, ...point, tool === 'pencil' ? 1 : 0, brush);
  } else {
    stroke.bits = base.slice();
    let [x, y] = point;
    if (square) {
      const dx = x - start[0];
      const dy = y - start[1];
      if (tool === 'line') {
        if (Math.abs(dx) > Math.abs(dy)) y = start[1];
        else x = start[0];
      } else {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        x = start[0] + side * (dx < 0 ? -1 : 1);
        y = start[1] + side * (dy < 0 ? -1 : 1);
      }
    }
    if (tool === 'line') drawLine(stroke.bits, ...start, x, y, 1, brush);
    else if (tool === 'rect') drawRect(stroke.bits, ...start, x, y, options);
    else drawEllipse(stroke.bits, ...start, x, y, options);
  }
  stroke.last = point;
}

$('stage').addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  setPlaying(false);
  const point = pointerPixel(event);
  if (tool === 'fill' || tool === 'text') {
    const bits = frame().bits.slice();
    if (tool === 'text') stampText(bits, point);
    else floodFill(bits, ...point, getPixel(bits, ...point) ? 0 : 1);
    replaceFrame(bits);
    return;
  }
  $('stage').setPointerCapture(event.pointerId);
  stroke = { start: point, last: point, base: frame().bits, bits: frame().bits.slice() };
  continueStroke(point, event.shiftKey);
  renderStage();
});

$('stage').addEventListener('pointermove', (event) => {
  hover = pointerPixel(event);
  $('readout').textContent = `x ${clamp(hover[0], 0, WIDTH - 1)}, y ${clamp(hover[1], 0, HEIGHT - 1)}`;
  if (stroke) for (const e of event.getCoalescedEvents?.() ?? [event]) continueStroke(pointerPixel(e), event.shiftKey);
  if (stroke || tool === 'text') renderStage();
});

$('stage').addEventListener('pointerup', () => {
  if (!stroke) return;
  const { bits } = stroke;
  stroke = null;
  replaceFrame(bits);
});

$('stage').addEventListener('pointercancel', () => {
  stroke = null;
  renderStage();
});

$('stage').addEventListener('pointerleave', () => {
  hover = null;
  $('readout').textContent = `${WIDTH} × ${HEIGHT}`;
  renderStage();
});

$('stage').addEventListener('keydown', (event) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  setPlaying(false);
  change({ ...project, frames: project.frames.with(index, { bits: shift(frame().bits, ...step) }) }, { key: `shift${index}` });
});

$('tools').innerHTML = TOOLS.map(([id, name, key]) =>
  `<button class="tool" role="radio" data-tool="${id}" title="${name} (${key})" aria-label="${name}">${icon(id)}</button>`).join('');
$('tools').addEventListener('click', (event) => {
  const button = event.target.closest('.tool');
  if (button) pickTool(button.dataset.tool);
});

function pickTool(id) {
  tool = id;
  renderTools();
}

// Arrow keys move inside a group of radio buttons, as people know it from native ones.
document.addEventListener('keydown', (event) => {
  const group = event.target.closest?.('[role="radiogroup"]');
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (!group || !step) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const buttons = [...group.querySelectorAll('[role="radio"]')];
  const next = (buttons.indexOf(event.target) + step + buttons.length) % buttons.length;
  buttons[next].focus();
  buttons[next].click();
});

$('textInput').addEventListener('input', renderStage);
$('centerText').onclick = () => {
  const bits = frame().bits.slice();
  stampText(bits, [Math.round((WIDTH - textWidth($('textInput').value, textSize)) / 2), HEIGHT / 2]);
  replaceFrame(bits);
};
$('undoBtn').onclick = () => travel(past, future);
$('redoBtn').onclick = () => travel(future, past);
$('invertBtn').onclick = () => replaceFrame(invert(frame().bits));
$('eraseBtn').onclick = () => replaceFrame(createBitmap());
$('onionBtn').onclick = () => {
  onion = !onion;
  $('onionBtn').setAttribute('aria-pressed', onion);
  renderStage();
};

// ---------- Frames ----------

function selectFrame(i) {
  setPlaying(false);
  index = clamp(i, 0, project.frames.length - 1);
  renderStage();
  renderSelection();
  renderControls();
  renderImagePanel();
}

function insertFrame(newFrame) {
  if (project.frames.length >= MAX_FRAMES) return toast(`The board holds ${MAX_FRAMES} frames at most.`);
  setPlaying(false);
  change({ ...project, frames: project.frames.toSpliced(index + 1, 0, newFrame) }, { at: index + 1 });
}

function deleteFrame() {
  if (project.frames.length === 1) return;
  setPlaying(false);
  change({ ...project, frames: project.frames.toSpliced(index, 1) });
}

function moveFrame(from, to) {
  if (to < 0 || to >= project.frames.length || from === to) return;
  setPlaying(false);
  const frames = project.frames.toSpliced(from, 1);
  frames.splice(to, 0, project.frames[from]);
  change({ ...project, frames }, { at: to });
}

function setPlaying(on) {
  if (playing === on) return;
  playing = on && project.frames.length > 1;
  playedAt = performance.now();
  $('playBtn').classList.toggle('playing', playing);
  $('playBtn').querySelector('span').textContent = playing ? 'Pause' : 'Play';
  renderStage();
  renderControls();
  renderImagePanel();
}

function setDelay(value) {
  const delay = clamp(Math.round(value) || 100, 10, 60000);
  if (delay !== project.delay) change({ ...project, delay }, { key: 'delay' });
}

$('addBtn').onclick = () => insertFrame({ bits: createBitmap() });
$('copyBtn').onclick = () => insertFrame(frame());
$('deleteBtn').onclick = deleteFrame;
$('moveLeftBtn').onclick = () => moveFrame(index, index - 1);
$('moveRightBtn').onclick = () => moveFrame(index, index + 1);
$('playBtn').onclick = () => setPlaying(!playing);
$('speedRange').oninput = (event) => setDelay(Number(event.target.value));
$('speedInput').onchange = (event) => {
  setDelay(Number(event.target.value));
  event.target.value = project.delay;
};
for (const id of ['speedRange', 'speedInput']) $(id).addEventListener('change', pushSpeed);

const thumbIndex = (event) => {
  const thumb = event.target.closest('.thumb');
  return thumb ? Number(thumb.dataset.index) : -1;
};
let dragged = -1;
const markDrop = (i) => thumbs.forEach(({ button }, n) => button.classList.toggle('drop-target', n === i));
$('strip').addEventListener('click', (event) => {
  if (thumbIndex(event) >= 0) selectFrame(thumbIndex(event));
});
$('strip').addEventListener('dragstart', (event) => {
  dragged = thumbIndex(event);
  event.dataTransfer.effectAllowed = 'move';
});
$('strip').addEventListener('dragover', (event) => {
  if (dragged < 0) return;
  event.preventDefault();
  markDrop(thumbIndex(event));
});
$('strip').addEventListener('drop', (event) => {
  const to = thumbIndex(event);
  if (dragged >= 0 && to >= 0) moveFrame(dragged, to > dragged ? to - 1 : to);
});
$('strip').addEventListener('dragend', () => {
  dragged = -1;
  markDrop(-1);
});

// ---------- Pictures and GIFs ----------

// Keeps enough pixels for a sharp result in every size mode, and no more than that.
function shrink(image, width, height) {
  const scale = Math.min(1, Math.max((WIDTH * 2) / width, (HEIGHT * 2) / height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const scratch = document.createElement('canvas');
scratch.width = WIDTH;
scratch.height = HEIGHT;
const scratchCtx = scratch.getContext('2d', { willReadFrequently: true });

function grayPixels(picture, { fit, background }) {
  scratchCtx.fillStyle = background;
  scratchCtx.fillRect(0, 0, WIDTH, HEIGHT);
  scratchCtx.imageSmoothingQuality = 'high';
  const sx = WIDTH / picture.width;
  const sy = HEIGHT / picture.height;
  const scale = fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const w = fit === 'fill' ? WIDTH : picture.width * scale;
  const h = fit === 'fill' ? HEIGHT : picture.height * scale;
  scratchCtx.drawImage(picture, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  return toGray(scratchCtx.getImageData(0, 0, WIDTH, HEIGHT).data);
}

const convert = (picture, batch, settings) => ({
  bits: dither(grayPixels(picture, settings), settings),
  source: { picture, batch, settings },
});

async function readPictures(file) {
  if (file.type !== 'image/gif') {
    const image = await createImageBitmap(file);
    return { pictures: [shrink(image, image.width, image.height)] };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const gif = parseGif(bytes);
  const total = gif.frames.length;
  // Long GIFs are thinned out evenly and slowed down to match, so the loop stays complete.
  const kept = Math.min(total, MAX_FRAMES);
  const wanted = new Set(Array.from({ length: kept }, (_, i) => Math.floor((i * total) / kept)));
  const canvas = document.createElement('canvas');
  canvas.width = gif.width;
  canvas.height = gif.height;
  const pictures = [];
  let n = 0;
  for (const rgba of renderGif(bytes, gif)) {
    if (wanted.has(n++)) {
      canvas.getContext('2d').putImageData(new ImageData(rgba, gif.width, gif.height), 0, 0);
      pictures.push(shrink(canvas, gif.width, gif.height));
    }
  }
  const duration = gif.frames.reduce((sum, f) => sum + f.delay, 0);
  return { pictures, delay: Math.round(duration / kept), skipped: total - kept };
}

async function importFiles(files) {
  const images = [...files].filter((file) => file.type.startsWith('image/'));
  if (!images.length) return toast('Choose a picture or a GIF. Other files cannot be shown.');
  setPlaying(false);
  const pictures = [];
  let delay;
  let skipped = 0;
  for (const file of images) {
    try {
      const result = await readPictures(file);
      pictures.push(...result.pictures);
      delay ??= result.delay;
      skipped += result.skipped ?? 0;
    } catch (error) {
      toast(`${file.name} could not be read. ${error.message}`);
    }
  }
  if (!pictures.length) return;
  // An untouched project is replaced, otherwise the pictures go behind the current frame.
  const isEmpty = project.frames.length === 1 && project.frames[0].bits.every((byte) => byte === 0);
  const room = MAX_FRAMES - (isEmpty ? 0 : project.frames.length);
  if (!room) return toast(`The board holds ${MAX_FRAMES} frames at most. Delete some first.`);
  const settings = suggestSettings(grayPixels(pictures[0], DEFAULTS), pictures.length > 1);
  const batch = Symbol('import');
  const added = pictures.slice(0, room).map((picture) => convert(picture, batch, settings));
  change({
    frames: isEmpty ? added : project.frames.toSpliced(index + 1, 0, ...added),
    delay: isEmpty && delay ? delay : project.delay,
  }, { at: isEmpty ? 0 : index + 1 });
  if (isEmpty && added.length > 1) setPlaying(true);
  if (pictures.length > room) toast(`Only ${room} of ${pictures.length} pictures fit.`);
  else if (skipped) toast(`The GIF had ${skipped + MAX_FRAMES} frames. ${MAX_FRAMES} evenly spaced ones were kept.`);
}

function changeImage(patch, key) {
  const { batch, settings } = frame().source;
  const next = { ...settings, ...patch };
  change({
    ...project,
    frames: project.frames.map((f) => (f.source?.batch === batch ? convert(f.source.picture, batch, next) : f)),
  }, { key });
}

for (const name of ['threshold', 'brightness', 'contrast']) {
  $(name).oninput = (event) => changeImage({ [name]: Number(event.target.value) }, name);
  $(name).onchange = () => { lastChange = null; };
}
for (const name of ['mode', 'fit', 'background']) $(name).onchange = (event) => changeImage({ [name]: event.target.value });
$('invertImage').onchange = (event) => changeImage({ invert: event.target.checked });

$('importBtn').onclick = $('dropzone').onclick = () => $('fileInput').click();
$('fileInput').onchange = async (event) => {
  await importFiles(event.target.files);
  event.target.value = '';
};
const hasFiles = (event) => event.dataTransfer?.types.includes('Files');
const markDropArea = (on) => ['canvasArea', 'dropzone'].forEach((id) => $(id).classList.toggle('dropping', on));
addEventListener('dragover', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  markDropArea(true);
});
addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) markDropArea(false);
});
addEventListener('drop', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  markDropArea(false);
  importFiles(event.dataTransfer.files);
});
addEventListener('paste', (event) => {
  if (event.clipboardData.files.length) importFiles(event.clipboardData.files);
});

// ---------- Display ----------

// While a board is connected the simulator gets the same bytes and mirrors it.
const link = {
  async write(name, bytes) {
    if (connected) await board.write(name, bytes);
    await simulator.write(name, bytes);
  },
};

function onBoardState(state) {
  connected = state === 'connected';
  const label = { connected: 'Connected', reconnecting: 'Reconnecting', disconnected: 'Simulated' }[state];
  $('status').textContent = label;
  $('status').dataset.state = state;
  $('sendLabel').textContent = connected ? 'Send to display' : 'Send to simulated display';
  $('connectBtn').querySelector('span').textContent = state === 'disconnected' ? 'Connect Nano 33 BLE' : 'Disconnect';
  $('connectBtn').dataset.active = state !== 'disconnected';
  $('deviceHint').textContent = {
    connected: 'Your board is connected. The picture above mirrors what it was sent.',
    reconnecting: 'The connection was lost. Trying again for 15 seconds.',
    disconnected: bluetoothAvailable()
      ? 'This display is simulated. Connect a board to use a real one.'
      : 'This display is simulated. Bluetooth needs Chrome or Edge on a computer or Android. Drawing and exporting work here too.',
  }[state];
}

async function send() {
  sending = true;
  $('sendBtn').disabled = $('clearBtn').disabled = true;
  $('progress').hidden = false;
  $('progress').value = 0;
  try {
    await sendAnimation(link, bitmaps(), project.delay, {
      pace: connected ? BOARD_PACE : SIMULATOR_PACE,
      onProgress: (n, total) => { $('progress').value = n / total; },
    });
  } catch (error) {
    toast(`Sending stopped: ${error.message} Connect again and resend.`);
  }
  sending = false;
  $('progress').hidden = true;
  $('sendBtn').disabled = $('clearBtn').disabled = false;
}

async function pushSpeed() {
  lastChange = null;
  if (sending || !simulator.playing) return;
  await sendSpeed(link, project.delay).catch((error) => toast(error.message));
}

$('sendBtn').onclick = send;
$('clearBtn').onclick = () => clearDisplay(link).catch((error) => toast(error.message));
$('connectBtn').disabled = !bluetoothAvailable();
$('connectBtn').onclick = async () => {
  if ($('connectBtn').dataset.active === 'true') return board.disconnect();
  try {
    await board.connect();
  } catch (error) {
    // NotFoundError means that the user closed the browser's device list.
    if (error.name !== 'NotFoundError') toast(`The board did not connect. Switch it off and on, then try again. (${error.message})`);
  }
};

// ---------- Examples, export, links ----------

let examples;
$('examplesPopover').addEventListener('beforetoggle', (event) => {
  if (event.newState !== 'open' || examples) return;
  examples = Object.entries(EXAMPLES).map(([id, { name, delay, make }]) => {
    const button = document.createElement('button');
    button.className = 'example';
    const canvas = document.createElement('canvas');
    button.append(canvas, name);
    button.onclick = () => {
      $('examplesPopover').hidePopover();
      loadExample(id);
    };
    $('exampleGrid').append(button);
    return { canvas, delay, frames: make() };
  });
});

function loadExample(id, options) {
  const { delay, make } = EXAMPLES[id];
  open({ frames: make(), delay }, options);
}

function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const EXPORTS = {
  sketch: () => download('oled_animation.ino', toSketch(bitmaps(), project.delay, $('controller').value), 'text/plain'),
  header: () => download('frames.h', toHeader(bitmaps(), project.delay), 'text/plain'),
  gif: () => {
    const colorAt = (y) => rgb(y < 16 ? COLORS[color].top : COLORS[color].rest);
    download('oled-animation.gif', encodeGif(bitmaps(), project.delay, { colorAt }), 'image/gif');
  },
  png: () => {
    const canvas = document.createElement('canvas');
    paint(canvas, frame().bits, 8);
    canvas.toBlob((blob) => download('oled-frame.png', blob));
  },
};
$('exportPopover').addEventListener('click', (event) => {
  const item = event.target.closest('[data-export]');
  if (!item) return;
  EXPORTS[item.dataset.export]();
  $('exportPopover').hidePopover();
});

$('shareBtn').onclick = async () => {
  const text = await encodeProject({ frames: bitmaps(), delay: project.delay });
  // Longer links get cut off by many chat apps.
  if (text.length > 16000) return toast('This animation is too detailed for a link. Export it as a GIF or sketch instead.');
  try {
    await navigator.clipboard.writeText(`${location.origin}${location.pathname}#a=${text}`);
    toast('Link copied. The whole animation is inside the link, nothing was uploaded.');
  } catch {
    toast('The browser did not allow copying. Click into the page and try again.');
  }
};

// What a link opens is not saved until it is edited, so it cannot overwrite the user's own drawing.
async function openFromAddress() {
  const params = new URLSearchParams(location.hash.slice(1));
  const example = params.get('example');
  if (Object.hasOwn(EXAMPLES, example ?? '')) {
    loadExample(example, { keep: false });
    return true;
  }
  if (!params.has('a')) return false;
  try {
    open(await decodeProject(params.get('a')), { keep: false });
    return true;
  } catch {
    toast('This link is damaged or incomplete. Ask for it again.');
    return false;
  }
}

function open({ frames, delay }, options) {
  change({ frames: frames.map((bits) => ({ bits })), delay }, { at: 0, ...options });
  setPlaying(true);
}

addEventListener('hashchange', openFromAddress);

// ---------- Keyboard and clock ----------

const SHORTCUTS = {
  ' ': () => setPlaying(!playing),
  ArrowLeft: () => selectFrame(index - 1),
  ArrowRight: () => selectFrame(index + 1),
  Delete: deleteFrame,
  n: () => $('addBtn').click(),
  d: () => $('copyBtn').click(),
  i: () => $('invertBtn').click(),
  o: () => $('onionBtn').click(),
  ...Object.fromEntries(TOOLS.map(([id, , key]) => [key.toLowerCase(), () => pickTool(id)])),
};

addEventListener('keydown', (event) => {
  if (event.target.matches('input:not([type="checkbox"]), select, textarea')) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.metaKey) {
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) travel(future, past);
    else travel(past, future);
    return;
  }
  if (event.altKey || !SHORTCUTS[key] || (key === ' ' && event.target.matches('button, input'))) return;
  event.preventDefault();
  SHORTCUTS[key]();
  if (event.target.matches('.thumb')) thumbs[index].button.focus();
});

let shownOnDevice;
let shownColor;
function tick(now) {
  if (playing && now - playedAt >= project.delay) {
    const steps = Math.floor((now - playedAt) / project.delay);
    playedAt += steps * project.delay;
    index = (index + steps) % project.frames.length;
    renderStage();
    renderSelection();
  }
  const screen = simulator.screen();
  if (screen !== shownOnDevice || color !== shownColor) {
    const canvas = $('device');
    paint(canvas, screen, Math.max(2, Math.round(((canvas.clientWidth - 12) * devicePixelRatio) / WIDTH)));
    shownOnDevice = screen;
    shownColor = color;
  }
  if (examples && $('examplesPopover').matches(':popover-open')) {
    for (const example of examples) {
      const bits = example.frames[Math.floor(now / example.delay) % example.frames.length];
      if (bits !== example.shown) paint(example.canvas, bits, 3);
      example.shown = bits;
    }
  }
  requestAnimationFrame(tick);
}

async function start() {
  const savedColor = localStorage.getItem('oled-studio-color');
  onBoardState('disconnected');
  renderTools();
  renderAll();
  pickColor(COLORS[savedColor] ? savedColor : color);
  new ResizeObserver(fitStage).observe($('canvasArea'));
  const saved = await decodeProject(localStorage.getItem(STORAGE_KEY) ?? '').catch(() => null);
  if (saved) open(saved, { keep: false });
  past = []; // Undo goes back to the saved drawing, but not to the empty one before it.
  const opened = await openFromAddress();
  if (!saved) {
    if (!opened) loadExample('eyes', { keep: false });
    past = [];
  }
  renderControls();
  requestAnimationFrame(tick);
  send();
}

start();
