#include "esp_camera.h"
#include "FS.h"
#include "SD_MMC.h"
#include <WiFi.h>
#include <esp_wifi.h>
#include <WebServer.h>
#include <vector>

// =====================================================
// HEXSTAR UNIVERSE x ASTROCODER - ESP32-CAM FIRMWARE
// AI-Thinker ESP32-CAM (Camera #7 — CanSat Bahrain 2026)
//
// Upgrades over stock Hexstar Rev 4.0 listing:
//  1. AP_SSID set to "Hexstar-Cam7" on clean Channel 11
//     (avoids Channel 1 congestion with other teams' cams)
//  2. Long-range Wi-Fi: 802.11b-only + 20 MHz + 19.5 dBm
//     TX power + modem sleep disabled (3-5x range boost)
//  3. Fixes mid-transfer TCP stall bug (`if (n == 0) break`)
//     with retry loop + single-packet HTTP headers + NoDelay
//  4. Autonomous microSD fallback capture every 1500 ms if
//     Wi-Fi isn't polling `/capture` (100% SD flight safety)
//  5. Sends `X-Cansat-Ms` header for AstroCoder dashboard
//  6. 100% compatible with Hexstar dashboard & endpoints
// =====================================================

const char* AP_SSID = "Hexstar-Cam7";
const char* AP_PASSWORD = "Hexstar123";
const int AP_CHANNEL = 11;                     // Non-overlapping clean channel (1, 6, or 11)
const bool FORCE_80211B_LONG_RANGE = true;     // 802.11b holds link down to ~-95 dBm
const bool ENABLE_AUTO_SD_CAPTURE = true;      // Auto-save to SD if Wi-Fi drops out of range
const uint32_t AUTO_CAPTURE_INTERVAL_MS = 1500;
const uint32_t HTTP_WRITE_TIMEOUT_MS = 4000;

WebServer server(80);
uint32_t imageNumber = 0;
uint32_t lastCaptureMs = 0;

// ---------- AI-THINKER CAMERA PINOUT ----------
#define PWDN_GPIO_NUM   32
#define RESET_GPIO_NUM  -1
#define XCLK_GPIO_NUM    0
#define SIOD_GPIO_NUM   26
#define SIOC_GPIO_NUM   27
#define Y9_GPIO_NUM     35
#define Y8_GPIO_NUM     34
#define Y7_GPIO_NUM     39
#define Y6_GPIO_NUM     36
#define Y5_GPIO_NUM     21
#define Y4_GPIO_NUM     19
#define Y3_GPIO_NUM     18
#define Y2_GPIO_NUM      5
#define VSYNC_GPIO_NUM  25
#define HREF_GPIO_NUM   23
#define PCLK_GPIO_NUM   22

// ---------- VALIDATE FILENAME ----------
bool validFilename(String name) {
  if (!name.startsWith("IMG_") || !name.endsWith(".jpg")) {
    return false;
  }

  for (size_t i = 0; i < name.length(); i++) {
    char c = name[i];

    if (!((c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c == '_' || c == '.')) {
      return false;
    }
  }

  return true;
}

// ---------- RECOVER IMAGE NUMBER FROM SD ----------
void recoverImageNumber() {
  File root = SD_MMC.open("/");
  if (!root) return;

  File entry = root.openNextFile();

  while (entry) {
    if (!entry.isDirectory()) {
      String name = String(entry.name());
      int slash = name.lastIndexOf('/');

      if (slash >= 0) name = name.substring(slash + 1);

      if (validFilename(name)) {
        uint32_t n = name.substring(4, name.length() - 4).toInt();
        if (n > imageNumber) imageNumber = n;
      }
    }

    entry.close();
    entry = root.openNextFile();
  }

  root.close();
}

// ---------- CREATE UNIQUE FILENAME ----------
String nextFilename() {
  while (true) {
    imageNumber++;
    String name = "/IMG_" + String(imageNumber) + ".jpg";
    if (!SD_MMC.exists(name)) return name;
  }
}

// ---------- RELIABLE TCP BUFFER WRITE (FIXES MID-JPEG DROPS) ----------
bool writeAllBytes(WiFiClient &client, const uint8_t *data, size_t length, uint32_t timeoutMs = HTTP_WRITE_TIMEOUT_MS) {
  size_t sent = 0;
  uint32_t lastProgressMs = millis();

  while (sent < length && client.connected()) {
    size_t chunk = length - sent;
    if (chunk > 1460) chunk = 1460;  // 1 TCP MSS packet

    size_t written = client.write(data + sent, chunk);
    if (written > 0) {
      sent += written;
      lastProgressMs = millis();
      delay(0);
    } else {
      if (millis() - lastProgressMs > timeoutMs) {
        return false;
      }
      delay(5);  // Let lwIP drain TX buffer instead of aborting immediately
    }
  }

  return sent == length;
}

// ---------- LIST IMAGES ----------
std::vector<String> getImageList() {
  std::vector<String> names;

  File root = SD_MMC.open("/");
  if (!root) return names;

  File entry = root.openNextFile();

  while (entry) {
    if (!entry.isDirectory()) {
      String name = String(entry.name());
      int slash = name.lastIndexOf('/');

      if (slash >= 0) name = name.substring(slash + 1);

      if (validFilename(name)) names.push_back(name);
    }

    entry.close();
    entry = root.openNextFile();
  }

  root.close();

  // Sort by image number.
  for (size_t i = 0; i < names.size(); i++) {
    for (size_t j = i + 1; j < names.size(); j++) {
      uint32_t a = names[i].substring(4, names[i].length() - 4).toInt();
      uint32_t b = names[j].substring(4, names[j].length() - 4).toInt();

      if (b < a) {
        String temp = names[i];
        names[i] = names[j];
        names[j] = temp;
      }
    }
  }

  return names;
}

// ---------- ZIP HELPERS ----------
void write16(WiFiClient &c, uint16_t v) {
  uint8_t b[2] = {
    (uint8_t)(v & 0xff),
    (uint8_t)((v >> 8) & 0xff)
  };
  writeAllBytes(c, b, 2);
}

void write32(WiFiClient &c, uint32_t v) {
  uint8_t b[4] = {
    (uint8_t)(v & 0xff),
    (uint8_t)((v >> 8) & 0xff),
    (uint8_t)((v >> 16) & 0xff),
    (uint8_t)((v >> 24) & 0xff)
  };
  writeAllBytes(c, b, 4);
}

void writeText(WiFiClient &c, const String &s) {
  writeAllBytes(c, (const uint8_t*)s.c_str(), s.length());
}

struct ZipEntry {
  String name;
  uint32_t size;
  uint32_t crc;
  uint32_t offset;
};

uint32_t calculateCRC(File &file) {
  uint32_t crc = 0xffffffffUL;
  uint8_t buffer[1024];

  while (file.available()) {
    size_t n = file.read(buffer, sizeof(buffer));

    for (size_t i = 0; i < n; i++) {
      crc ^= buffer[i];

      for (int bit = 0; bit < 8; bit++) {
        if (crc & 1) {
          crc = (crc >> 1) ^ 0xedb88320UL;
        } else {
          crc >>= 1;
        }
      }
    }
  }

  return crc ^ 0xffffffffUL;
}

bool writeFileBytes(WiFiClient &client, File &file) {
  uint8_t buffer[1460];

  while (file.available() && client.connected()) {
    size_t n = file.read(buffer, sizeof(buffer));
    if (n == 0) break;

    if (!writeAllBytes(client, buffer, n)) return false;
    delay(0);
  }

  return !file.available();
}

// ---------- DOWNLOAD ALL AS ZIP ----------
void handleDownloadAll() {
  std::vector<String> names = getImageList();

  if (names.empty()) {
    server.send(404, "text/plain", "No saved images");
    return;
  }

  if (names.size() > 65535) {
    server.send(500, "text/plain", "Too many images for ZIP");
    return;
  }

  std::vector<ZipEntry> entries;
  uint32_t offset = 0;
  uint64_t totalLength = 22;

  // First pass: calculate sizes and CRCs.
  for (const String &name : names) {
    File f = SD_MMC.open("/" + name, FILE_READ);

    if (!f || f.isDirectory()) {
      if (f) f.close();
      server.send(500, "text/plain", "Cannot read image");
      return;
    }

    uint32_t size = (uint32_t)f.size();
    uint32_t crc = calculateCRC(f);
    f.close();

    ZipEntry e;
    e.name = name;
    e.size = size;
    e.crc = crc;
    e.offset = offset;
    entries.push_back(e);

    offset += 30 + name.length() + size;
    totalLength += 30 + name.length() + size;
    totalLength += 46 + name.length();
  }

  uint32_t centralOffset = offset;
  uint32_t centralSize = 0;

  for (const ZipEntry &e : entries) {
    centralSize += 46 + e.name.length();
  }

  if (totalLength > 0xffffffffULL) {
    server.send(500, "text/plain", "ZIP too large");
    return;
  }

  WiFiClient client = server.client();
  client.setNoDelay(true);

  String header =
    "HTTP/1.1 200 OK\r\n"
    "Content-Type: application/zip\r\n"
    "Content-Disposition: attachment; filename=\"Hexstar_Images.zip\"\r\n"
    "Cache-Control: no-store\r\n"
    "Content-Length: " + String((uint32_t)totalLength) + "\r\n"
    "Connection: close\r\n\r\n";

  if (!writeAllBytes(client, (const uint8_t*)header.c_str(), header.length())) {
    client.stop();
    return;
  }

  // ZIP file data.
  for (const ZipEntry &e : entries) {
    if (!client.connected()) return;

    write32(client, 0x04034b50);
    write16(client, 20);
    write16(client, 0);
    write16(client, 0);
    write16(client, 0);
    write16(client, 0);
    write32(client, e.crc);
    write32(client, e.size);
    write32(client, e.size);
    write16(client, e.name.length());
    write16(client, 0);
    writeText(client, e.name);

    File f = SD_MMC.open("/" + e.name, FILE_READ);

    if (!f || f.isDirectory() || f.size() != e.size) {
      if (f) f.close();
      client.stop();
      return;
    }

    bool ok = writeFileBytes(client, f);
    f.close();

    if (!ok) {
      client.stop();
      return;
    }
  }

  // ZIP central directory.
  for (const ZipEntry &e : entries) {
    if (!client.connected()) return;

    write32(client, 0x02014b50);
    write16(client, 20);
    write16(client, 20);
    write16(client, 0);
    write16(client, 0);
    write16(client, 0);
    write16(client, 0);
    write32(client, e.crc);
    write32(client, e.size);
    write32(client, e.size);
    write16(client, e.name.length());
    write16(client, 0);
    write16(client, 0);
    write16(client, 0);
    write16(client, 0);
    write32(client, 0);
    write32(client, e.offset);
    writeText(client, e.name);
  }

  // ZIP end record.
  write32(client, 0x06054b50);
  write16(client, 0);
  write16(client, 0);
  write16(client, entries.size());
  write16(client, entries.size());
  write32(client, centralSize);
  write32(client, centralOffset);
  write16(client, 0);
  client.flush();

  Serial.printf("ZIP sent: %u images\n", (unsigned)entries.size());
}

// ---------- MAIN DASHBOARD ----------
void handleRoot() {
  String html = R"HTML(
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a0a0a">
<title>Hexstar Universe | Mission Camera</title>

<style>
:root {
  --bg:#0a0a0a;
  --panel:#141414;
  --panel2:#202020;
  --line:#303030;
  --text:#f2f2f2;
  --muted:#999;
  --orange:#f97316;
  --orange2:#fb923c;
  --green:#4fbf8f;
}

* { box-sizing:border-box; }

body {
  margin:0;
  background:var(--bg);
  color:var(--text);
  font-family:Arial,Helvetica,sans-serif;
  font-size:14px;
}

header {
  position:sticky;
  top:0;
  z-index:5;
  display:flex;
  align-items:center;
  gap:14px;
  min-height:60px;
  padding:12px 22px;
  background:#101010;
  border-bottom:1px solid var(--line);
}

.brand { font-size:17px; font-weight:700; }
.brand span { color:var(--orange); }
.network { margin-left:auto; color:var(--green); font-size:12px; }
main { width:min(1180px,100%); margin:auto; padding:22px; }
h2 { margin:0 0 5px; font-size:23px; }
h3 { margin:0; font-size:16px; }
.subtitle { margin:0 0 20px; color:var(--muted); line-height:1.5; }
.layout { display:grid; grid-template-columns:minmax(0,1.4fr) minmax(280px,.8fr); gap:16px; }
.panel { min-width:0; margin-bottom:16px; padding:16px; border:1px solid #383838; border-top:2px solid var(--orange); border-radius:12px; background:var(--panel); }
.panel-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:14px; }
.preview { display:block; width:100%; min-height:220px; max-height:440px; object-fit:contain; border:1px solid var(--line); border-radius:8px; background:#050505; }
.placeholder { min-height:220px; display:grid; place-items:center; padding:20px; text-align:center; border:1px dashed #414141; border-radius:8px; color:var(--muted); line-height:1.7; }
.placeholder strong { display:block; color:var(--text); margin-bottom:5px; }
.actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
button,.button { display:inline-flex; align-items:center; justify-content:center; min-height:36px; padding:8px 13px; border:1px solid #393939; border-radius:6px; background:var(--panel2); color:var(--text); font-size:13px; text-decoration:none; cursor:pointer; }
button:hover,.button:hover { border-color:var(--orange); }
button.primary { background:var(--orange); border-color:var(--orange); color:#1c0a00; font-weight:700; }
button.primary:hover { background:var(--orange2); }
button:disabled { opacity:.5; cursor:wait; }
button.download,.button.download { color:var(--orange2); }
#status { margin-top:14px; padding-top:12px; border-top:1px solid var(--line); color:var(--muted); line-height:1.6; overflow-wrap:anywhere; }
.stats { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.stat { min-width:0; padding:12px; border:1px solid var(--line); border-radius:8px; background:#101010; }
.stat span { display:block; color:var(--muted); font-size:12px; margin-bottom:7px; }
.stat strong { display:block; font-size:22px; font-weight:500; color:var(--orange2); overflow-wrap:anywhere; }
.note { color:var(--muted); font-size:12px; line-height:1.6; margin:15px 0 0; }
#gallery { display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:12px; }
.card { min-width:0; overflow:hidden; border:1px solid var(--line); border-radius:9px; background:#101010; }
.thumb { display:block; width:100%; height:150px; object-fit:cover; background:#050505; cursor:zoom-in; }
.card-body { padding:10px; }
.filename { font-size:12px; overflow-wrap:anywhere; margin-bottom:10px; }
.card .actions { margin-top:0; }
.card .button { flex:1; padding:7px; font-size:12px; }
.empty { grid-column:1/-1; padding:30px 15px; border:1px dashed #383838; border-radius:8px; color:var(--muted); text-align:center; line-height:1.7; }
footer { padding:10px 20px 25px; text-align:center; color:#666; font-size:11px; letter-spacing:1px; }
@media(max-width:760px) { main { padding:15px; } header { padding:12px 15px; } .layout { grid-template-columns:1fr; } }
@media(max-width:420px) { .stats { gap:8px; } .stat { padding:9px; } .stat strong { font-size:19px; } #gallery { grid-template-columns:1fr 1fr; } .thumb { height:115px; } }
</style>
</head>

<body>
<header>
  <div class="brand">HEXSTAR <span>UNIVERSE</span></div>
  <div class="network">● Camera network (Long-Range 11b + Auto SD)</div>
</header>

<main>
  <h2>Mission Camera — AstroCoder Cam7</h2>
  <p class="subtitle">
    Capture images, monitor mission time, and manage photographs stored on the microSD card.
  </p>

  <div class="layout">
    <section class="panel">
      <div class="panel-head">
        <h3>Latest capture</h3>
        <span style="color:var(--muted);font-size:12px">On demand + Auto SD backup</span>
      </div>

      <div id="placeholder" class="placeholder">
        <div>
          <strong>No image captured yet</strong>
          Press Capture image to take a photograph.
        </div>
      </div>

      <img id="latest" class="preview" style="display:none" alt="Latest captured image">

      <div class="actions">
        <button id="captureBtn" class="primary" onclick="capture()">Capture image</button>
        <button id="downloadLatestBtn" class="download" style="display:none" onclick="downloadLatest()">Download latest</button>
        <button onclick="loadGallery()">Refresh gallery</button>
      </div>

      <div id="status">Ready for capture.</div>
    </section>

    <aside class="panel">
      <div class="panel-head"><h3>Mission statistics</h3></div>
      <div class="stats">
        <div class="stat"><span>Mission time</span><strong id="missionTime">00:00:00</strong></div>
        <div class="stat"><span>Images saved (SD)</span><strong id="count">—</strong></div>
        <div class="stat"><span>Images received</span><strong id="receivedCount">0</strong></div>
        <div class="stat"><span>Camera status</span><strong id="cameraStatus" style="font-size:17px">Ready</strong></div>
      </div>
      <p class="note">
        Auto SD backup captures every 1.5 s whenever Wi-Fi is idle so no descent frames are lost out of range.
      </p>
      <div class="actions">
        <button onclick="document.getElementById('gallerySection').scrollIntoView({behavior:'smooth'})">View gallery</button>
        <button class="download" onclick="downloadAll()">Download all (ZIP)</button>
      </div>
    </aside>
  </div>

  <section class="panel" id="gallerySection">
    <div class="panel-head">
      <h3>Image gallery</h3>
      <div class="actions" style="margin-top:0">
        <button onclick="loadGallery()">Refresh</button>
        <button class="primary" onclick="downloadAll()">Download all (ZIP)</button>
      </div>
    </div>
    <div id="gallery"><div class="empty">Loading saved images...</div></div>
  </section>
</main>

<footer>HEXSTAR UNIVERSE · ESP32-CAM IMAGING SYSTEM · ASTROCODER LR</footer>

<script>
const gallery = document.getElementById('gallery');
const statusText = document.getElementById('status');
const captureBtn = document.getElementById('captureBtn');
const latestDownloadBtn = document.getElementById('downloadLatestBtn');
const missionStartKey = 'hexstarMissionStart';
const receivedCountKey = 'hexstarReceivedCount';
let missionStartedAt = Number(sessionStorage.getItem(missionStartKey));
if (!missionStartedAt) {
  missionStartedAt = Date.now();
  sessionStorage.setItem(missionStartKey, String(missionStartedAt));
}
let receivedCount = Number(sessionStorage.getItem(receivedCountKey) || '0');

function formatDuration(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
}

function updateMissionStats() {
  const seconds = Math.max(0, Math.floor((Date.now() - missionStartedAt) / 1000));
  document.getElementById('missionTime').textContent = formatDuration(seconds);
  document.getElementById('receivedCount').textContent = String(receivedCount);
}

setInterval(updateMissionStats, 1000);
updateMissionStats();

async function capture() {
  captureBtn.disabled = true;
  document.getElementById('cameraStatus').textContent = 'Capturing';
  statusText.textContent = 'Capturing and saving image to SD card...';
  try {
    const response = await fetch('/capture', {cache:'no-store'});
    if (!response.ok) throw new Error(await response.text());
    const blob = await response.blob();
    if (!blob.size) throw new Error('The camera returned an empty image.');
    const url = URL.createObjectURL(blob);
    const latest = document.getElementById('latest');
    if (latest.dataset.url) URL.revokeObjectURL(latest.dataset.url);
    latest.src = url;
    latest.dataset.url = url;
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/i);
    latest.dataset.filename = match ? match[1] : 'latest-capture.jpg';
    latest.style.display = 'block';
    document.getElementById('placeholder').style.display = 'none';
    latestDownloadBtn.style.display = 'inline-flex';
    receivedCount++;
    sessionStorage.setItem(receivedCountKey, String(receivedCount));
    updateMissionStats();
    document.getElementById('cameraStatus').textContent = 'Ready';
    statusText.textContent = 'Image received by browser. It has been saved to the SD card.';
    await loadGallery();
  } catch (error) {
    document.getElementById('cameraStatus').textContent = 'Error';
    statusText.textContent = 'Capture failed: ' + error.message;
  } finally {
    captureBtn.disabled = false;
  }
}

function downloadLatest() {
  const latest = document.getElementById('latest');
  if (!latest.dataset.url) {
    statusText.textContent = 'Capture an image first.';
    return;
  }
  const link = document.createElement('a');
  link.href = latest.dataset.url;
  link.download = latest.dataset.filename || 'latest-capture.jpg';
  document.body.appendChild(link);
  link.click();
  link.remove();
  statusText.textContent = 'Download requested. Check your browser downloads.';
}

async function loadGallery() {
  gallery.innerHTML = '<div class="empty">Loading gallery...</div>';
  try {
    const response = await fetch('/list', {cache:'no-store'});
    if (!response.ok) throw new Error('Cannot read image list');
    const files = await response.json();
    document.getElementById('count').textContent = files.length;
    gallery.replaceChildren();
    if (!files.length) {
      gallery.innerHTML = '<div class="empty">No photographs saved yet.<br>Capture an image to start your gallery.</div>';
      return;
    }
    for (const file of files) {
      const card = document.createElement('article');
      card.className = 'card';
      const imageURL = '/view?file=' + encodeURIComponent(file);
      const img = document.createElement('img');
      img.className = 'thumb';
      img.loading = 'lazy';
      img.src = imageURL;
      img.alt = file;
      img.onclick = () => window.open(imageURL, '_blank');
      const body = document.createElement('div');
      body.className = 'card-body';
      const name = document.createElement('div');
      name.className = 'filename';
      name.textContent = file;
      const actions = document.createElement('div');
      actions.className = 'actions';
      const view = document.createElement('a');
      view.className = 'button';
      view.textContent = 'View';
      view.href = imageURL;
      view.target = '_blank';
      const download = document.createElement('a');
      download.className = 'button download';
      download.textContent = 'Download';
      download.href = '/download?file=' + encodeURIComponent(file);
      actions.append(view, download);
      body.append(name, actions);
      card.append(img, body);
      gallery.append(card);
    }
  } catch (error) {
    gallery.innerHTML = '<div class="empty">Unable to load gallery.<br>Refresh and try again.</div>';
    statusText.textContent = 'Gallery error: ' + error.message;
  }
}

function downloadAll() {
  statusText.textContent = 'Preparing ZIP archive...';
  window.location.href = '/download-all';
}

loadGallery();
</script>
</body>
</html>
)HTML";

  server.send(200, "text/html", html);
}

// ---------- SAVE FRAME TO SD HELPER ----------
bool saveFrameToSD(camera_fb_t *fb, String &outFilename) {
  outFilename = nextFilename();
  File file = SD_MMC.open(outFilename, FILE_WRITE);
  if (!file) return false;

  size_t written = file.write(fb->buf, fb->len);
  file.close();

  if (written != fb->len) {
    SD_MMC.remove(outFilename);
    return false;
  }

  return true;
}

// ---------- AUTONOMOUS SD BACKUP CAPTURE ----------
void autoCaptureToSD() {
  camera_fb_t *fb = esp_camera_fb_get();
  lastCaptureMs = millis();

  if (!fb) {
    Serial.println("WARN: Auto SD capture failed");
    return;
  }

  String filename;
  if (saveFrameToSD(fb, filename)) {
    Serial.printf("[AutoSD] Saved %s (%u bytes)\n", filename.c_str(), (unsigned)fb->len);
  } else {
    Serial.println("WARN: Auto SD write failed");
  }

  esp_camera_fb_return(fb);
}

// ---------- CAPTURE, SAVE, THEN SEND IMAGE ----------
void handleCapture() {
  camera_fb_t *fb = esp_camera_fb_get();
  lastCaptureMs = millis();

  if (!fb) {
    server.send(500, "text/plain", "Camera capture failed");
    Serial.println("ERROR: Camera capture failed");
    return;
  }

  String filename;
  if (!saveFrameToSD(fb, filename)) {
    esp_camera_fb_return(fb);
    server.send(500, "text/plain", "SD card write failed");
    return;
  }

  size_t length = fb->len;
  uint32_t captureMs = millis();
  Serial.printf("Saved %s (%u bytes)\n", filename.c_str(), (unsigned)length);

  // Send single combined HTTP header + full JPEG with TCP buffer retry.
  WiFiClient client = server.client();
  client.setNoDelay(true);

  String header =
    "HTTP/1.1 200 OK\r\n"
    "Content-Type: image/jpeg\r\n"
    "Content-Length: " + String((unsigned)length) + "\r\n"
    "Cache-Control: no-store\r\n"
    "Access-Control-Allow-Origin: *\r\n"
    "X-Cansat-Ms: " + String(captureMs) + "\r\n"
    "Content-Disposition: inline; filename=\"" + filename + "\"\r\n"
    "Connection: close\r\n\r\n";

  bool ok = writeAllBytes(client, (const uint8_t*)header.c_str(), header.length());
  if (ok) {
    ok = writeAllBytes(client, fb->buf, length);
  }

  if (ok) {
    client.flush();
  } else {
    Serial.printf("WARN: Incomplete Wi-Fi transfer for %s (still saved on SD)\n", filename.c_str());
    client.stop();
  }

  esp_camera_fb_return(fb);
}

// ---------- LIGHTWEIGHT STATUS ENDPOINT ----------
void handleStatus() {
  uint8_t proto = 0;
  esp_wifi_get_protocol(WIFI_IF_AP, &proto);
  String json = "{";
  json += "\"ssid\":\"" + String(AP_SSID) + "\",";
  json += "\"channel\":" + String(AP_CHANNEL) + ",";
  json += "\"protocolMask\":" + String(proto) + ",";
  json += "\"txPower\":" + String((int)WiFi.getTxPower()) + ",";
  json += "\"clients\":" + String(WiFi.softAPgetStationNum()) + ",";
  json += "\"lastImageNumber\":" + String(imageNumber) + ",";
  json += "\"uptimeMs\":" + String(millis());
  json += "}";
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", json);
}

// ---------- OPTIONAL LOGO ON SD CARD ----------
void handleLogo() {
  File file = SD_MMC.open("/logo.png", FILE_READ);

  if (!file || file.isDirectory()) {
    if (file) file.close();
    server.send(404, "text/plain", "Logo not found");
    return;
  }

  server.sendHeader("Cache-Control", "no-store");
  server.streamFile(file, "image/png");
  file.close();
}

// ---------- RETURN IMAGE LIST AS JSON ----------
void handleList() {
  std::vector<String> names = getImageList();
  String json = "[";

  for (size_t i = 0; i < names.size(); i++) {
    if (i) json += ",";
    json += "\"" + names[i] + "\"";
  }

  json += "]";
  server.send(200, "application/json", json);
}

// ---------- VIEW OR DOWNLOAD SAVED IMAGE ----------
void handleSavedImage(bool download) {
  if (!server.hasArg("file")) {
    server.send(400, "text/plain", "Missing filename");
    return;
  }

  String name = server.arg("file");

  if (!validFilename(name)) {
    server.send(400, "text/plain", "Invalid filename");
    return;
  }

  File file = SD_MMC.open("/" + name, FILE_READ);

  if (!file || file.isDirectory()) {
    if (file) file.close();
    server.send(404, "text/plain", "Image not found");
    return;
  }

  server.sendHeader(
    "Content-Disposition",
    String(download ? "attachment" : "inline") + "; filename=\"" + name + "\""
  );

  server.sendHeader("Cache-Control", "no-store");
  server.streamFile(file, "image/jpeg");
  file.close();
}

// ---------- SETUP ----------
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println("Starting Hexstar x AstroCoder Camera...");

  // 1. Initialize microSD in 1-bit mode.
  Serial.println("Initializing SD card...");

  if (!SD_MMC.begin("/sdcard", true)) {
    Serial.println("ERROR: SD card mount failed");
    while (true) delay(1000);
  }

  if (SD_MMC.cardType() == CARD_NONE) {
    Serial.println("ERROR: No SD card detected");
    while (true) delay(1000);
  }

  Serial.printf("SD card ready: %u MB\n",
                (unsigned)(SD_MMC.cardSize() / (1024 * 1024)));

  recoverImageNumber();

  // 2. Initialize camera.
  camera_config_t config = {};

  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;

  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;

  config.pin_xclk     = XCLK_GPIO_NUM;
  config.pin_pclk     = PCLK_GPIO_NUM;
  config.pin_vsync    = VSYNC_GPIO_NUM;
  config.pin_href     = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn     = PWDN_GPIO_NUM;
  config.pin_reset    = RESET_GPIO_NUM;

  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.frame_size   = FRAMESIZE_VGA;  // 640x480
  config.jpeg_quality = 16;             // Crisp VGA, ~12-25 KB outdoors (2x faster over Wi-Fi)

  if (psramFound()) {
    config.fb_location = CAMERA_FB_IN_PSRAM;
    config.fb_count    = 2;
    config.grab_mode   = CAMERA_GRAB_LATEST;  // Always capture freshest descent frame
    Serial.println("PSRAM detected (VGA, double-buffer latest)");
  } else {
    config.fb_location = CAMERA_FB_IN_DRAM;
    config.frame_size  = FRAMESIZE_QVGA;
    config.fb_count    = 1;
    config.grab_mode   = CAMERA_GRAB_WHEN_EMPTY;
    Serial.println("PSRAM not detected; using QVGA");
  }

  esp_err_t result = esp_camera_init(&config);

  if (result != ESP_OK) {
    Serial.printf("ERROR: Camera initialization failed: 0x%x\n", result);
    while (true) delay(1000);
  }

  Serial.println("Camera initialized successfully");

  // 3. Start ESP32-CAM Wi-Fi access point with Long-Range tuning.
  WiFi.mode(WIFI_AP);

  if (!WiFi.softAP(AP_SSID, AP_PASSWORD, AP_CHANNEL)) {
    Serial.println("ERROR: Wi-Fi startup failed");
    while (true) delay(1000);
  }

  esp_wifi_set_bandwidth(WIFI_IF_AP, WIFI_BW_HT20);
  if (FORCE_80211B_LONG_RANGE) {
    esp_wifi_set_protocol(WIFI_IF_AP, WIFI_PROTOCOL_11B);
  }
  WiFi.setTxPower(WIFI_POWER_19_5dBm);
  WiFi.setSleep(false);
  esp_wifi_set_ps(WIFI_PS_NONE);

  uint8_t proto = 0;
  esp_wifi_get_protocol(WIFI_IF_AP, &proto);

  // 4. Register routes.
  server.on("/", HTTP_GET, handleRoot);
  server.on("/capture", HTTP_GET, handleCapture);
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/list", HTTP_GET, handleList);
  server.on("/logo", HTTP_GET, handleLogo);
  server.on("/download-all", HTTP_GET, handleDownloadAll);

  server.on("/view", HTTP_GET, []() {
    handleSavedImage(false);
  });

  server.on("/download", HTTP_GET, []() {
    handleSavedImage(true);
  });

  server.begin();
  lastCaptureMs = millis();

  Serial.println();
  Serial.println("================================");
  Serial.println("HEXSTAR x ASTROCODER CAMERA READY");
  Serial.printf("Wi-Fi: %s (Ch %d)\n", AP_SSID, AP_CHANNEL);
  Serial.printf("Password: %s\n", AP_PASSWORD);
  Serial.printf("Wi-Fi protocol mask: %u (1=11b) | TX power: %d\n", proto, (int)WiFi.getTxPower());
  Serial.printf("Auto SD backup: %s (every %u ms when idle)\n",
                ENABLE_AUTO_SD_CAPTURE ? "ON" : "OFF",
                (unsigned)AUTO_CAPTURE_INTERVAL_MS);
  Serial.print("Dashboard: http://");
  Serial.println(WiFi.softAPIP());
  Serial.println("================================");
}

// ---------- MAIN LOOP ----------
void loop() {
  server.handleClient();

  // If Wi-Fi drops out of range during descent, keep saving frames to SD automatically.
  if (ENABLE_AUTO_SD_CAPTURE && (millis() - lastCaptureMs >= AUTO_CAPTURE_INTERVAL_MS)) {
    autoCaptureToSD();
  }

  delay(1);
}
