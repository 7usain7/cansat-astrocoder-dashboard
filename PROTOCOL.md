# AstroCoder Revision D.1 — Telemetry & Imagery Protocol

This document defines the canonical data contract between the **AstroCoder CanSat (Arduino Nano + LoRa + ESP32-CAM)** and the **Mission Control Dashboard**.

---

## 1. LoRa Telemetry Line Format (USB Serial / WebSocket)

The dashboard accepts newline-terminated (`\n` or `\r\n`) **CSV** lines prefixed with `AST,` or **JSON** objects.

### Canonical CSV Columns (`AST,...`)

```text
AST,<seq>,<cansatMs>,<tDht>,<rh>,<pHpa>,<tBmp>,<lat>,<lon>,<gpsAlt>,<sats>,<ax>,<ay>,<az>,<gx>,<gy>,<gz>,<vbat>,<rssi>,<snr>,<camState>,<camPct>[*<xorCrc>]
```

| Index | Field | Unit / Format | Sensor Source |
| :--- | :--- | :--- | :--- |
| `0` | Header | Literal `AST` | Firmware |
| `1` | `seq` | Integer packet counter (`0, 1, 2, ...`) | Nano |
| `2` | `cansatMs` | `millis()` since boot (`ms`) | Nano |
| `3` | `tDht` | Air temperature (`°C`) | DHT11 |
| `4` | `rh` | Relative humidity (`0–100 %`) | DHT11 |
| `5` | `pHpa` | Barometric pressure (`hPa`, e.g. `1016.20`) | BMP180 |
| `6` | `tBmp` | Internal board temperature (`°C`) | BMP180 |
| `7` | `lat` | Latitude (`decimal degrees`, e.g. `26.188500`) | GPS Patch |
| `8` | `lon` | Longitude (`decimal degrees`, e.g. `50.562800`) | GPS Patch |
| `9` | `gpsAlt` | GPS altitude (`m`) | GPS Patch |
| `10` | `sats` | Satellite lock count | GPS Patch |
| `11–13` | `ax, ay, az` | Linear acceleration (`g`) | MPU6050 |
| `14–16` | `gx, gy, gz` | Angular rate (`°/s`) | MPU6050 |
| `17` | `vbat` | 9 V battery voltage (`V`) | Divider |
| `18` | `rssi` | LoRa signal strength (`dBm`) | Ground Rx |
| `19` | `snr` | LoRa SNR (`dB`) | Ground Rx |
| `20` | `camState` | `IDLE \| CAPTURING \| TX_WIFI \| SAVED_SD \| ERROR` | ESP32-CAM |
| `21` | `camPct` | Wi-Fi image transfer progress (`0–100`) | ESP32-CAM |
| `*XX` | Optional CRC | 2-digit uppercase hex XOR of all characters before `*` | Ground Rx |

### Example Packet

```text
AST,42,45200,20.85,68.4,958.42,22.10,26.189240,50.561920,491.0,9,0.032,-0.018,0.998,1.4,-0.8,3.2,8.74,-78,8.5,TX_WIFI,62*3A
```

### Arduino XOR Checksum Helper

```cpp
void printWithChecksum(const String& body) {
  uint8_t x = 0;
  for (size_t i = 0; i < body.length(); i++) x ^= static_cast<uint8_t>(body[i]);
  Serial.print(body);
  Serial.print('*');
  if (x < 16) Serial.print('0');
  Serial.println(x, HEX);
}
```

---

## 2. WebSocket Bridge JSON (Telemetry + Wi-Fi Image Frames)

Connect the ground-station script (Python/Node) to the dashboard via `ws://localhost:8765`:

- **Telemetry message:** Either a raw `AST,...` string or JSON object (`{ "seq": 42, "cansatMs": 45200, "tempDhtC": 20.85, ... }`).
- **Wi-Fi Image Transfer message:**

```json
{
  "type": "image_complete",
  "id": "wifi-frame-01",
  "cansatMs": 88000,
  "chunksReceived": 16,
  "chunksTotal": 16,
  "crcValid": true,
  "dataUrl": "data:image/jpeg;base64,..."
}
```

---

## 3. ESP32-CAM Live Wi-Fi Integration (Recommended: Via Local Bridge)

Because `https://cansat-sable.vercel.app` is HTTPS, browsers block direct `http://192.168.x.x` fetches (Mixed Content). Route the ESP32-CAM through Laptop A’s local bridge (`scripts/hexstar-bridge.mjs`), which archives every JPEG to `logs/frames/` and pushes `image_complete` frames over `ws://localhost:8765`:

- **Option 1A — ESP32-CAM HTTP Push (Best for Descent):**
  - Flash `firmware/esp32_cam_uploader.ino` (saves every capture to microSD as `/IMG_<millis>ms.jpg` first, then `POST`s the JPEG to `http://<Laptop-A-IP>:8765/upload-frame` with header `X-Cansat-Ms`).
  - The bridge prints Laptop A’s LAN push URL on startup.
- **Option 1B — Bridge Polls ESP32-CAM `/capture` (Works with standard `CameraWebServer`):**
  ```powershell
  $env:ESP32_CAM_URL = 'http://192.168.4.1/capture'
  node scripts/hexstar-bridge.mjs
  ```
- **Camera-Only Bench Test (no Hexstar cookie required):**
  ```powershell
  $env:CAM_ONLY = '1'
  node scripts/hexstar-bridge.mjs
  ```

*(If running the dashboard locally on `http://localhost:5173`, you can also pull `GET http://192.168.4.1/capture` directly from **Connect / Import** with `Access-Control-Allow-Origin: *` enabled on the ESP32-CAM.)*

---

## 4. Post-Flight microSD & ERA5 File Import

- **microSD Photos:** Name files `IMG_<cansatMs>ms.jpg` (e.g., `IMG_88500ms.jpg`) or import any `.jpg/.png` batch — the dashboard matches each image to the nearest telemetry packet using `cansatMs + clockOffsetMs`.
- **ERA5 Weather Baseline:** Import `.json` or `.csv` with fields `tempC, rhPercent, pressureHpa, windSpeedMs, windDirDeg, lapseRateCPerKm`.

---

## 5. Hexstar Ground-Station Live API & 13-Column Kit Format

The dashboard natively ingests both the Hexstar cloud JSON envelope (`/api/ground-station/live?after=<seq>`) and the kit’s raw 13-column CSV (`record.raw`):

### 13-Column Raw CSV Order
```text
tempC,pressureHpa,altitudeM,gx,gy,gz,ax,ay,az,latitude,longitude,humidityPct,batteryVoltage
```
Example:
```text
23.50,1012.85,3.92,0.00,0.00,0.00,0.00,0.00,0.00,0.000000,0.000000,49.00,4.59
```

### Hexstar Calibration Rules Applied Automatically
- **5 V Nominal Battery Rail:** Switches automatically to the `5v-hexstar` profile (`4.40 V` warn, `4.10 V` critical) and tracks `batteryPercent` + `captureAllowed`.
- **GPS `(0, 0)` Guard:** Coordinates near `(0, 0)` are held as `GPS: Acquiring fix` without plotting off West Africa.
- **IMU `(0, 0, 0)` Guard:** Zero-vector accelerometer readings (`|a| < 0.05 g`) report `IMU: Standby` instead of a false `90°` tilt alarm.
- **Nullable Radio Metrics:** `rssi: null` / `snr: null` display cleanly as `Direct / N/A`.

### Laptop A Live Bridge
Run alongside the signed-in Hexstar browser tab on Laptop A to stream packets to `ws://127.0.0.1:8765` and archive every run to `logs/hexstar-run-*.jsonl`:

```bash
HEXSTAR_COOKIE="paste-cookie-header-here" npm run bridge
```

