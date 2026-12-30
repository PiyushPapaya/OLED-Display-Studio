import { FRAME_BYTES } from './bitmap.js';

const hex = (byte) => '0x' + byte.toString(16).padStart(2, '0').toUpperCase();

function frameArray(frames) {
  const body = frames.map((bits, i) => {
    const lines = [];
    for (let at = 0; at < FRAME_BYTES; at += 16) lines.push('    ' + Array.from(bits.subarray(at, at + 16), hex).join(', '));
    return `  { // frame ${i + 1}\n${lines.join(',\n')}\n  }`;
  });
  return `const uint8_t frames[FRAME_COUNT][${FRAME_BYTES}] PROGMEM = {\n${body.join(',\n')}\n};\n`;
}

const constants = (frames, delay) => `const uint8_t FRAME_COUNT = ${frames.length};
const uint16_t FRAME_DELAY = ${delay}; // milliseconds per frame
`;

export function toHeader(frames, delay) {
  return `// ${frames.length} frame(s), 128x64 pixels, made with OLED Display Studio
// https://github.com/PiyushPapaya/OLED-Display-Studio
// XBM byte order. With U8g2: u8g2.drawXBMP(0, 0, 128, 64, frames[i]);
#pragma once
#include <Arduino.h>

${constants(frames, delay)}
${frameArray(frames)}`;
}

// A complete sketch for any board that U8g2 supports. The page buffer (_1_) needs
// so little memory that it also fits on an Arduino Uno.
export function toSketch(frames, delay, controller = 'SH1106') {
  return `// ${frames.length} frame(s), made with OLED Display Studio
// https://github.com/PiyushPapaya/OLED-Display-Studio
//
// Needs the U8g2 library. Wiring: VCC, GND, and SDA/SCL on the I2C pins of your board.
#include <Arduino.h>
#include <U8g2lib.h>
#include <Wire.h>

U8G2_${controller}_128X64_NONAME_1_HW_I2C u8g2(U8G2_R0);

${constants(frames, delay)}
${frameArray(frames)}
void setup() {
  u8g2.begin();
}

void loop() {
  static uint8_t frame = 0;
  const unsigned long start = millis();

  u8g2.firstPage();
  do {
    u8g2.drawXBMP(0, 0, 128, 64, frames[frame]);
  } while (u8g2.nextPage());

  frame = (frame + 1) % FRAME_COUNT;
  while (millis() - start < FRAME_DELAY) yield();
}
`;
}
