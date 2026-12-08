/**
 * AstroCoder Revision D.1 — AI-Thinker ESP32-CAM Downward Survey Firmware
 *
 * Behavior:
 *  1. Saves every downward JPEG capture to microSD FIRST (`/IMG_<millis>ms.jpg`).
 *  2. If Wi-Fi is connected to the field hotspot, HTTP POSTs the raw JPEG bytes
 *     to Laptop A's local bridge (`http://<LAPTOP_A_IP>:8765/upload-frame`)
 *     with `X-Cansat-Ms` for automatic telemetry pairing in AstroCoder Mission Control.
 *
 * Board: AI Thinker ESP32-CAM (OV2640)
 */

#include "esp_camera.h"
#include "FS.h"
#include "SD_MMC.h"
#include <WiFi.h>
#include <HTTPClient.h>

// ---- Field Network Configuration (edit before flashing) ----
const char* WIFI_SSID = "ASTROC0DER_HOTSPOT";
const char* WIFI_PASS = "CHANGE_ME";
// Printed by `node scripts/hexstar-bridge.mjs` on startup (e.g. http://192.168.137.1:8765/upload-frame)
const char* BRIDGE_UPLOAD_URL = "http://192.168.137.1:8765/upload-frame";
const unsigned long CAPTURE_INTERVAL_MS = 3000;

// ---- AI-Thinker ESP32-CAM Pin Map ----
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

bool sdReady = false;
unsigned long frameCounter = 0;
unsigned long lastCaptureMs = 0;

bool initCamera() {
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;
  config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM;
  config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;
  config.pin_reset = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;

  // VGA (640x480) gives fast ~25-45 KB Wi-Fi uploads with clear mangrove bed detail
  if (psramFound()) {
    config.frame_size = FRAMESIZE_VGA;
    config.jpeg_quality = 12;
    config.fb_count = 2;
  } else {
    config.frame_size = FRAMESIZE_CIF;
    config.jpeg_quality = 14;
    config.fb_count = 1;
  }

  return esp_camera_init(&config) == ESP_OK;
}

void saveToMicroSd(camera_fb_t* fb, unsigned long captureMs) {
  if (!sdReady || !fb) return;
  String filePath = "/IMG_" + String(captureMs) + "ms.jpg";
  File file = SD_MMC.open(filePath.c_str(), FILE_WRITE);
  if (!file) {
    Serial.println("[SD] Failed to open " + filePath);
    return;
  }
  file.write(fb->buf, fb->len);
  file.close();
  Serial.printf("[SD] Saved %s (%u bytes)\n", filePath.c_str(), fb->len);
}

void pushToBridge(camera_fb_t* fb, unsigned long captureMs) {
  if (!fb || WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.setTimeout(3500);
  if (!http.begin(BRIDGE_UPLOAD_URL)) return;

  http.addHeader("Content-Type", "image/jpeg");
  http.addHeader("X-Cansat-Ms", String(captureMs));
  http.addHeader("X-Frame-Label", "ESP32-CAM Downward #" + String(frameCounter));

  int code = http.POST(fb->buf, fb->len);
  if (code == 200) {
    Serial.printf("[WiFi] Uploaded frame #%lu (%u bytes)\n", frameCounter, fb->len);
  } else {
    Serial.printf("[WiFi] Upload failed (HTTP %d)\n", code);
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  delay(200);

  if (!initCamera()) {
    Serial.println("[CAM] Init failed!");
    return;
  }

  // 1-bit mode frees GPIO pins & avoids flash LED conflict on AI-Thinker
  sdReady = SD_MMC.begin("/sdcard", true);
  Serial.println(sdReady ? "[SD] microSD ready" : "[SD] microSD mount failed (Wi-Fi only)");

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 8000) {
    delay(250);
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? "\n[WiFi] Connected: " + WiFi.localIP().toString() : "\n[WiFi] Offline — microSD logging active");
}

void loop() {
  unsigned long now = millis();
  if (now - lastCaptureMs < CAPTURE_INTERVAL_MS) {
    delay(50);
    return;
  }
  lastCaptureMs = now;
  frameCounter++;

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("[CAM] Capture failed");
    return;
  }

  // Always archive to microSD first, then attempt Wi-Fi downlink
  saveToMicroSd(fb, now);
  pushToBridge(fb, now);
  esp_camera_fb_return(fb);
}
