// OLED Display Studio: firmware for the Arduino Nano 33 BLE.
// Receives up to 60 frames over Bluetooth and plays them on a 128x64 OLED.
// Libraries: ArduinoBLE, U8g2

#include <ArduinoBLE.h>
#include <U8g2lib.h>
#include <Wire.h>

// Remove the two slashes if your display has an SSD1306 chip (most 0.96" displays).
// #define USE_SSD1306

#ifdef USE_SSD1306
U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0);
#else
U8G2_SH1106_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0);
#endif

const int MAX_FRAMES = 60;
const int FRAME_SIZE = 1024; // 128 x 64 pixels, XBM order
const int CHUNK_SIZE = 512;

// Control commands. 1 to 60 announces that many frames.
const uint8_t CMD_STOP = 0;
const uint8_t CMD_CLEAR = 254;
const uint8_t CMD_START = 255;

BLEService oledService("12345678-1234-1234-1234-1234567890ab");
BLECharacteristic dataChar("87654321-4321-4321-4321-ba0987654321", BLEWrite, CHUNK_SIZE);
BLECharacteristic controlChar("87654321-4321-4321-4321-ba0987654322", BLEWrite, 1);
BLECharacteristic speedChar("87654321-4321-4321-4321-ba0987654323", BLEWrite, 2);

uint8_t frames[MAX_FRAMES][FRAME_SIZE]; // In RAM, so it is empty after a restart
int frameCount = 0;
int receivedBytes = 0; // Of the frame that is arriving
int currentFrame = 0;
bool playing = false;
bool receiving = false;
uint16_t frameDelay = 100; // ms
unsigned long lastFrameAt = 0;

void showMessage(const char* title, const char* line1 = "", const char* line2 = "") {
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_ncenB10_tr);
  u8g2.drawStr(5, 22, title);
  u8g2.setFont(u8g2_font_ncenB08_tr);
  u8g2.drawStr(5, 42, line1);
  u8g2.drawStr(5, 57, line2);
  u8g2.sendBuffer();
}

void showFrame(int index) {
  u8g2.clearBuffer();
  u8g2.drawXBMP(0, 0, 128, 64, frames[index]);
  u8g2.sendBuffer();
  lastFrameAt = millis();
}

void clearFrames() {
  frameCount = 0;
  receivedBytes = 0;
  playing = false;
  receiving = false;
}

void onData(BLEDevice central, BLECharacteristic characteristic) {
  const int len = characteristic.valueLength();
  if (!receiving || frameCount >= MAX_FRAMES || receivedBytes + len > FRAME_SIZE) return;

  memcpy(frames[frameCount] + receivedBytes, characteristic.value(), len);
  receivedBytes += len;
  if (receivedBytes == FRAME_SIZE) {
    frameCount++;
    receivedBytes = 0;
  }
}

void onControl(BLEDevice central, BLECharacteristic characteristic) {
  const uint8_t cmd = characteristic.value()[0];

  if (cmd >= 1 && cmd <= MAX_FRAMES) {
    clearFrames();
    showMessage("Receiving", "frames...");
    receiving = true;
  } else if (cmd == CMD_CLEAR) {
    clearFrames();
    showMessage("Ready!");
  } else if (cmd == CMD_START) {
    receiving = false;
    playing = frameCount > 0;
    currentFrame = 0;
    if (playing) showFrame(0);
    Serial.print("Playing frames: ");
    Serial.println(frameCount);
  } else if (cmd == CMD_STOP) {
    playing = false;
  }
}

void onSpeed(BLEDevice central, BLECharacteristic characteristic) {
  if (characteristic.valueLength() < 2) return;
  const uint8_t* data = characteristic.value();
  const uint16_t value = data[0] | (data[1] << 8);
  if (value >= 10 && value <= 60000) frameDelay = value;
}

void onConnected(BLEDevice central) {
  Serial.println("Connected");
  if (!playing) showMessage("Connected!", "Send something", "from the browser");
}

void onDisconnected(BLEDevice central) {
  Serial.println("Disconnected");
  if (receiving) clearFrames(); // Half an animation is of no use
  if (!playing) showMessage("Ready!", "Waiting for a", "connection...");
}

void setup() {
  Serial.begin(115200);
  u8g2.begin();
  showMessage("Starting", "Bluetooth...");

  if (!BLE.begin()) {
    Serial.println("Bluetooth did not start");
    showMessage("BLE error!", "Press reset to", "try again");
    while (true) delay(1000);
  }

  BLE.setLocalName("Nano33_OLED_Pro"); // The web app looks for names that start with Nano33
  BLE.setDeviceName("OLED Display Pro");
  BLE.setAdvertisedService(oledService);
  oledService.addCharacteristic(dataChar);
  oledService.addCharacteristic(controlChar);
  oledService.addCharacteristic(speedChar);
  BLE.addService(oledService);

  dataChar.setEventHandler(BLEWritten, onData);
  controlChar.setEventHandler(BLEWritten, onControl);
  speedChar.setEventHandler(BLEWritten, onSpeed);
  BLE.setEventHandler(BLEConnected, onConnected);
  BLE.setEventHandler(BLEDisconnected, onDisconnected);
  BLE.advertise();

  showMessage("Ready!", "Waiting for a", "connection...");
}

void loop() {
  BLE.poll();

  // Drawing takes about 20 ms, so it never happens while frames are arriving.
  // A single frame only has to be drawn once.
  if (playing && frameCount > 1 && millis() - lastFrameAt >= frameDelay) {
    currentFrame = (currentFrame + 1) % frameCount;
    showFrame(currentFrame);
  }
}
