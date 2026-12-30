// Prints the largest sketch that should fit on an Arduino Uno, for the compile check in CI.
import { EXAMPLES } from '../src/examples.js';
import { toSketch } from '../src/export.js';

console.log(toSketch(EXAMPLES.donut.make().slice(0, 23), 60, 'SSD1306'));
