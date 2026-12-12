# AstroCoder Mission Control Dashboard

Mission control telemetry, 3D attitude, Ras Sanad drop-zone mapping, downward mangrove imagery comparison, and atmospheric science dashboard for the **University of Bahrain AstroCoder** team (**CanSat Bahrain 2026 — Revision D.1**).

## Features

- **Live Flight HUD:** Synchronized barometric altitude, descent rate, Arden Buck (1981) water vapour pressure ($e_a$), Vapour Pressure Deficit (VPD), DHT11/BMP180 temperatures, 9 V rail, and LoRa RSSI/SNR telemetry.
- **3D Attitude & Bahrain Drop Map:** Real-time Three.js Revision D.1 CanSat model with downward camera FOV cone + Leaflet Ras Sanad / Tubli Bay map (Dark Telemetry & Coastal Satellite).
- **Mangrove Imagery & Gap Flagger:** Reference-vs-flight split slider, side-by-side, overlay blend, 3 mm landing-foam corner vignette inspector, and interactive `B1–B12` planting-position gap flagger with CSV export.
- **Water Vapour & ERA5 Science:** Vertical atmospheric profiles with DHT11 RSS uncertainty bands and regional ERA5 baseline comparison.
- The dashboard opens on a fixed **Bahrain Bay simulated drop** dated 12 December 2026. Its 121 example packets use 19.0 °C and 63.85% relative humidity from the 08:00 UTC Bahrain airport report. Three packets have blank sensor fields. Use **Packets & Export** to inspect them or **Connect / Import** to switch to live simulation, USB, WebSocket or a recorded flight. [Station archive](https://mesonet.agron.iastate.edu/sites/site.php?station=OBBI&network=BH__ASOS)

## Open a Hexstar recording

Under **Connect / Import → File Import & Calibration**, choose **Hexstar session folder** and select the extracted folder containing `telemetry.csv` and `session.json`. You can also choose `telemetry.csv` by itself under **Telemetry CSV / JSON**. With the local development server, recordings in an `HS-*` project folder also appear as one-click links in the import dialog.

**Packets & Export** shows every recorded row with its original timestamp and sensor fields. Empty cells display a dash. Rows with complete, valid flight telemetry also feed the other views and the regional weather comparison. For diagnostics such as missing humidity or pressure outside the accepted sensor range, the original readings remain available in the table and CSV export.

## Compare a flight with regional weather

Hexstar recordings also show a nearby surface observation from Bahrain International Airport (OBBI), referenced to the Ras Sanad study site. The dashboard uses the latest report at or before the first packet, up to 30 minutes earlier. If the recording has no valid flight packets, **Water Vapour & ERA5** uses the airport temperature and relative humidity for its labeled surface comparison and vapour calculations. The station observation is included in the mission JSON. Original sensor columns and the telemetry CSV retain the recorded values. [Iowa Environmental Mesonet station archive](https://mesonet.agron.iastate.edu/sites/site.php?station=OBBI&network=BH__ASOS)

Open **Water Vapour & ERA5** for a side-by-side comparison of CanSat air temperature, relative humidity, and pressure with regional weather at Ras Sanad (26.1885° N, 50.5628° E). The CanSat column averages samples from 0–50 m above launch up to the replay cursor. The difference columns subtract each provider’s daily mean from the CanSat mean. A flight and a regional UTC day cover different times and areas.

The dashboard looks back 30 days through yesterday and shows the newest complete UTC day for each provider. It averages 24 hourly ECMWF ERA5 records from Open-Meteo’s nearest ERA5 grid cell and reads NASA POWER’s daily point values, converting surface pressure from kPa to hPa. Each column shows its own date and links to its data. Opening the view checks the sources once per UTC day per session. **Refresh weather data** checks again. Saved, dated readings remain available offline. [Open-Meteo ERA5 archive](https://open-meteo.com/en/docs/historical-weather-api) · [NASA POWER daily API](https://power.larc.nasa.gov/docs/services/api/temporal/daily/)

The vertical charts use the ERA5 daily surface values with an assumed temperature lapse rate and constant relative humidity. Importing or editing a profile selects that custom reference for the charts. **Use latest ERA5** restores the daily ERA5 reference.

## Live Ground-Station Bridge (Sensors + ESP32-CAM Images)

`scripts/hexstar-bridge.mjs` runs locally on the ground-station laptop and streams **both** live Hexstar sensor telemetry and ESP32-CAM photos into the dashboard over `ws://localhost:8765`. It uses only Node.js built-ins (**Node.js 18+**, no `npm install` required).

### Prerequisites & Network Setup

To receive **both** live Hexstar telemetry (internet) and ESP32-CAM images (Wi-Fi) on the same laptop at the same time, use one of these setups:

- **Option A — ESP32-CAM AP + Phone USB Tethering (easiest):** Connect the laptop's Wi-Fi to the ESP32-CAM hotspot (`192.168.4.1`), and plug a phone into the laptop via USB with **USB Tethering** enabled for internet access to Hexstar.
- **Option B — Same Hotspot / Router (Station mode):** Connect both the laptop and the ESP32-CAM to the same Wi-Fi hotspot/router, and use the ESP32-CAM's assigned IP in `ESP32_CAM_URL` (or have the ESP32-CAM push to the printed `POST /upload-frame` URL).

> **Firewall note:** When starting the bridge for the first time on Windows or macOS, click **Allow** if prompted for Node.js network access on port `8765`.

### Step 1 — Get Your Hexstar Session Cookie

1. Sign in to `https://cansatbahrain.hexstaruniverse.com` in Chrome/Edge.
2. Open **DevTools (`F12`) → Network**, click any `live?after=...` request, and copy the `Cookie` request header value (looks like `hs_token=eyJhbGci...`).
3. Save it in a file named `.hexstar-cookie` in the project root (already git-ignored):

```text
hs_token=eyJhbGci...
```

*(Alternatively, pass it inline via `HEXSTAR_COOKIE` as shown below.)*

### Step 2 — Start the Bridge (Sensors + Images Together)

> **Important:** `ESP32_CAM_URL` **must** include `http://` (e.g. `http://192.168.4.1/capture`). Adjust `ESP32_CAM_POLL_MS` (default `3000` ms) to change the capture interval.

#### macOS / Linux (zsh / bash)

If you created `.hexstar-cookie`:

```bash
ESP32_CAM_URL='http://192.168.4.1/capture' \
ESP32_CAM_POLL_MS='1000' \
node scripts/hexstar-bridge.mjs
```

Or passing the cookie inline without `.hexstar-cookie`:

```bash
HEXSTAR_COOKIE='hs_token=PASTE_YOUR_TOKEN_HERE' \
ESP32_CAM_URL='http://192.168.4.1/capture' \
ESP32_CAM_POLL_MS='1000' \
node scripts/hexstar-bridge.mjs
```

#### Windows (PowerShell)

If you created `.hexstar-cookie`:

```powershell
$env:ESP32_CAM_URL = 'http://192.168.4.1/capture'
$env:ESP32_CAM_POLL_MS = '1000'
node .\scripts\hexstar-bridge.mjs
```

Or passing the cookie inline (use **single quotes** in PowerShell):

```powershell
$env:HEXSTAR_COOKIE = 'hs_token=PASTE_YOUR_TOKEN_HERE'
$env:ESP32_CAM_URL = 'http://192.168.4.1/capture'
$env:ESP32_CAM_POLL_MS = '1000'
node .\scripts\hexstar-bridge.mjs
```

*(Optional: set `HEXSTAR_RUN` to pin a specific Hexstar run ID, or omit `ESP32_CAM_URL` if your ESP32-CAM firmware pushes JPEGs directly via `POST http://<laptop-ip>:8765/upload-frame` using `firmware/esp32_cam_uploader.ino`.)*

### Step 3 — Connect the Dashboard

1. Open the live dashboard at **https://cansat-sable.vercel.app** (or run locally with `npm install && npm run dev` at `http://localhost:5173`).
2. Click **Connect / Import** (top-right) → **WebSocket & ESP32-CAM** → verify URL is `ws://localhost:8765` → click **Connect WebSocket**.
3. Live sensor packets will stream immediately into **Overview**, **3D & Drop Map**, and **Water Vapour & ERA5**.
4. Open **Mangrove Imagery & Gaps** to view live ESP32-CAM frames automatically paired with the current altitude, GPS, and descent rate.

### Single-Mode Shortcuts

- **Camera-only bench test (no Hexstar cookie):**
  - macOS / Linux:
    ```bash
    CAM_ONLY=1 ESP32_CAM_URL='http://192.168.4.1/capture' ESP32_CAM_POLL_MS='1000' node scripts/hexstar-bridge.mjs
    ```
  - Windows PowerShell:
    ```powershell
    $env:CAM_ONLY = '1'
    $env:ESP32_CAM_URL = 'http://192.168.4.1/capture'
    $env:ESP32_CAM_POLL_MS = '1000'
    node .\scripts\hexstar-bridge.mjs
    ```
- **Sensors-only (no camera polling):**
  - Omit `ESP32_CAM_URL` (and unset `$env:CAM_ONLY` / `$env:ESP32_CAM_URL` in PowerShell with `Remove-Item Env:CAM_ONLY, Env:ESP32_CAM_URL -ErrorAction SilentlyContinue`), then run `node scripts/hexstar-bridge.mjs`.

### Logs, Saved Images & Health Check

- **Saved ESP32-CAM photos:** `logs/frames/IMG_<missionMs>ms_<seq>.jpg` (git-ignored)
- **Raw telemetry archive:** `logs/hexstar-run-<runId>-<timestamp>.jsonl` (git-ignored)
- **Bridge status endpoint:** `http://localhost:8765/health`

## Development

```bash
npm install
npm run dev
```

## Verification

```bash
npm run typecheck
npm test
npm run build
```

## License

This project is proprietary. The code is publicly visible for portfolio and viewing purposes only. No unauthorized copying, modification, or distribution is permitted. See [License](LICENSE) for details.
