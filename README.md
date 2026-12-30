<p align="center"><img src="logo.svg" width="96" height="96" alt=""></p>
<h1 align="center">OLED Display Studio</h1>

<p align="center">
  <b>Draw and animate for 128×64 OLED displays in your browser, then send it to your Arduino.</b><br>
  Over Bluetooth to a Nano 33 BLE, or as a finished sketch for any board that U8g2 supports.
</p>

<p align="center">
  <a href="https://github.com/PiyushPapaya/OLED-Display-Studio/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/PiyushPapaya/OLED-Display-Studio/actions/workflows/test.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="SH1106 and SSD1306" src="https://img.shields.io/badge/display-SH1106%20%7C%20SSD1306-17418f">
  <img alt="No dependencies" src="https://img.shields.io/badge/dependencies-none-1c7a43">
</p>

<p align="center">
  <a href="https://oled-display-studio.vercel.app/"><b>Open the studio</b></a> ·
  <a href="#what-you-can-do">What you can do</a> ·
  <a href="#put-it-on-a-real-display">Put it on a real display</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#questions">Questions</a>
</p>

![Screen recording: the donut example is opened and sent to the simulated display, which starts to play it](docs/images/demo.gif)

These small displays cost a few euros and sit in a lot of drawers, because getting a picture onto one usually means
converting it to a C array, pasting it into a sketch and uploading again after every change. Here you see the result while you draw.

You need no hardware to try it. The blue board on the right is a simulated display that receives the same bytes as a real one.

## Start with an example

Click one to open it in the studio, change it and send it.

| | | |
| --- | --- | --- |
| [![Two robot eyes look around and blink](docs/images/example-eyes.gif)](https://oled-display-studio.vercel.app/#example=eyes) | [![A shaded donut turns](docs/images/example-donut.gif)](https://oled-display-studio.vercel.app/#example=donut) | [![Stars fly past](docs/images/example-stars.gif)](https://oled-display-studio.vercel.app/#example=stars) |
| [![A wireframe cube turns](docs/images/example-cube.gif)](https://oled-display-studio.vercel.app/#example=cube) | [![A Lissajous figure on an oscilloscope grid](docs/images/example-scope.gif)](https://oled-display-studio.vercel.app/#example=scope) | [![The words Hello World move in a wave](docs/images/example-marquee.gif)](https://oled-display-studio.vercel.app/#example=marquee) |

## What you can do

### Draw frame by frame

Pencil, eraser, lines, shapes, fill and pixel text. Duplicate a frame, change a little, press play. The previous frame can
shine through while you draw, and everything can be undone.

![Screen recording: a smiley is drawn, the frame is duplicated, one eye is closed, and it winks on the display](docs/images/demo-draw.gif)

### Turn pictures and GIFs into pixels

Drop a file, paste a screenshot or choose a photo. The studio picks a way of shading that suits the picture, and you can
change it at any time. GIFs with more than 60 frames are thinned out evenly, so the loop stays complete.

![Screen recording: a photo of the Earth is imported, enlarged and made brighter, then sent to the display](docs/images/demo-import.gif)

The same photo with each kind of shading:

![The Earth in four versions: Floyd-Steinberg, Atkinson, Bayer pattern and plain threshold](docs/images/shading.png)

### Take it with you

| Export | What you get |
| --- | --- |
| Arduino sketch | A complete `.ino` for SH1106 or SSD1306. Install U8g2, upload, done. |
| C header | All frames as one array, for your own project |
| GIF, PNG | The animation or one frame, enlarged and in the colours of your display |
| Link | The whole animation packed into the address. Nothing is uploaded. |

It also runs on a phone, where you draw with your finger.

<p align="center"><img src="docs/images/phone.png" width="300" alt="The studio on a phone"></p>

## Put it on a real display

### Any board, with a sketch

1. Click Export, choose the chip of your display and download the Arduino sketch.
2. Install the U8g2 library in the Arduino IDE.
3. Connect VCC, GND, SDA and SCL to the I²C pins of your board, and upload.

Each frame takes 1 KB of flash. An Arduino Uno holds 23 frames, an ESP8266 or ESP32 far more than the 60 you can make here.

### Arduino Nano 33 BLE, without a cable

You flash the board once. After that, animations arrive over Bluetooth.

| Nano 33 BLE | Display |
| --- | --- |
| 3.3V | VCC |
| GND | GND |
| A4 | SDA |
| A5 | SCL |

1. Install the libraries ArduinoBLE and U8g2 in the Arduino IDE.
2. Open [`oled_display_studio.ino`](oled_display_studio/oled_display_studio.ino). If your display has an SSD1306, activate the line `#define USE_SSD1306`.
3. Upload it. The display says "Ready!".
4. Open the [studio](https://oled-display-studio.vercel.app/) in Chrome or Edge, click Connect Nano 33 BLE and pick `Nano33_OLED_Pro`.
5. Click Send to display.

| Problem | What to do |
| --- | --- |
| The display stays black, or the picture is shifted by two pixels | It has the other chip. Change `USE_SSD1306`. |
| Still black | Check whether SDA and SCL are swapped. |
| The board is not in the list | It may still be connected to another tab or device. Press its reset button. |
| The connect button is gray | Your browser has no Web Bluetooth. Use Chrome or Edge on a computer or on Android. |

## How it works

```mermaid
flowchart LR
  A[Drawing, picture<br>or GIF] --> B[Frames<br>1024 bytes each]
  B -->|Bluetooth| C[Nano 33 BLE]
  B -->|same bytes| D[Simulated display]
  B --> E[Sketch, header,<br>GIF or link]
```

A frame is 128 × 64 pixels with one bit each, which makes 1024 bytes. They are stored in XBM order, the format that U8g2 draws
directly, so nothing has to be converted on the board.

Over Bluetooth the studio announces the number of frames, sends each one in two halves and then gives the start signal:

| Characteristic | Bytes | Meaning |
| --- | --- | --- |
| `…4321` data | 512 | Half a frame |
| `…4322` control | 1 | `1` to `60`: that many frames follow. `255`: play. `0`: stop. `254`: clear. |
| `…4323` speed | 2 | Milliseconds per frame, low byte first |

The simulated display runs a JavaScript copy of the firmware's logic. While a real board is connected, it mirrors what the board was sent.

## Run it yourself

The studio is plain HTML, CSS and JavaScript, without a build step or packages.

```bash
git clone https://github.com/PiyushPapaya/OLED-Display-Studio.git
cd OLED-Display-Studio
npx serve .
```

`npm test` checks the drawing, shading, GIF, link and transfer code. It needs Node.js 22 or newer.

| Path | |
| --- | --- |
| `src/app.js` | The interface |
| `src/bitmap.js`, `src/font.js` | Drawing and pixel text |
| `src/dither.js`, `src/gif.js` | Pictures and GIFs |
| `src/device.js` | Bluetooth, the transfer and the simulated display |
| `src/export.js`, `src/share.js` | Sketches, headers and links |
| `src/examples.js` | The six examples |
| `oled_display_studio/` | Firmware for the Nano 33 BLE |

## Good to know

- Version 2 of the studio and firmware compiles and passes its tests against the simulated board. A test on a real Nano 33 BLE is still open.
- The board keeps frames in RAM, so they are gone after a restart. An exported sketch stores them for good.
- Sending takes about half a second per frame.
- All frames of an animation have the same duration.
- Only 128×64 displays are supported.

## Questions

**Does it work with an ESP32, ESP8266 or Arduino Uno?** Yes, through the exported sketch. Sending over Bluetooth needs the Nano 33 BLE.

**Which chip does my display have?** 0.96-inch displays mostly use the SSD1306, 1.3-inch ones the SH1106. If the picture is shifted by two
pixels, it is the other one.

**Why is the top of my display yellow?** Many 0.96-inch displays have 16 yellow rows above 48 blue ones. The studio can show your drawing in
these colours, so you can plan for the line between them.

**Are my pictures uploaded?** No. Everything happens in your browser.

**Can I use it on an iPhone?** Drawing, importing and exporting should work, but Bluetooth does not, because Safari has no Web Bluetooth.

**Is there a finished project for such a display?** [Claude Usage Display](https://github.com/PiyushPapaya/Claude-Usage-Display) is a desk gadget
that shows Claude usage limits on one.

## Contributing

Bug reports, new examples and pull requests are welcome. An example is one function in `src/examples.js` that returns up to 60 frames.

## Credits and license

[MIT](LICENSE) © PiyushPapaya. The pixel font comes from the Adafruit GFX Library, the interface uses Archivo and Lucide icons, and the photo of
the Earth is from NASA. [NOTICE](NOTICE) has the details.
