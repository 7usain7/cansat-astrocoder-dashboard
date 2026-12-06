# AstroCoder Mission Control Dashboard

Mission control telemetry, 3D attitude, Ras Sanad drop-zone mapping, downward mangrove imagery comparison, and atmospheric science dashboard for the **University of Bahrain AstroCoder** team (**CanSat Bahrain 2026 — Revision D.1**).

## Features

- **Live Flight HUD:** Synchronized barometric altitude, descent rate, Arden Buck (1981) water vapour pressure ($e_a$), Vapour Pressure Deficit (VPD), DHT11/BMP180 temperatures, 9 V rail, and LoRa RSSI/SNR telemetry.
- **3D Attitude & Bahrain Drop Map:** Real-time Three.js Revision D.1 CanSat model with downward camera FOV cone + Leaflet Ras Sanad / Tubli Bay map (Dark Telemetry & Coastal Satellite).
- **Mangrove Imagery & Gap Flagger:** Reference-vs-flight split slider, side-by-side, overlay blend, 3 mm landing-foam corner vignette inspector, and interactive `B1–B12` planting-position gap flagger with CSV export.
- **Water Vapour & ERA5 Science:** Vertical atmospheric profiles with DHT11 RSS uncertainty bands and regional ERA5 baseline comparison.
- **Pluggable Real-Hardware Ingestion:** Starts in physics simulation mode and connects via **USB Serial (Web Serial API)**, **WebSocket bridge**, **ESP32-CAM Wi-Fi**, or **post-flight microSD & ERA5 file import** (see [PROTOCOL.md](./PROTOCOL.md)).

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
