import {
  GROUND_STATION_COORDS,
  calcCameraFootprintM,
  calcHaversineDistanceM,
  calcSlantRangeM,
} from '../physics/atmosphere';
import { formatTelemetryCsvLine } from '../protocol/parser';
import type {
  CameraFrame,
  CameraState,
  Era5ReferenceProfile,
  RawTelemetryPacket,
} from '../protocol/types';
import { generateMangroveBedImage } from '../simulation/mangroveFrameGenerator';
import type { AdapterCallbacks, TelemetryAdapter } from './TelemetryAdapter';

export type AnomalyType = 'packet-drop' | 'high-tilt' | 'low-battery';

export const DEFAULT_ERA5_PROFILE: Era5ReferenceProfile = {
  locationName: 'Ras Sanad / Tubli Bay, Bahrain',
  timestampIso: '2026-12-12T06:00:00Z',
  surfaceTempC: 22.8,
  surfaceRhPercent: 64.0,
  surfacePressureHpa: 1016.2,
  windSpeedMs: 4.2,
  windDirDeg: 315,
  lapseRateCPerKm: 6.5,
  sourceLabel: 'ECMWF ERA5 Hourly Reanalysis (Baseline)',
};

const TOTAL_SIM_SAMPLES = 240; // 120s at 2 Hz
const SIM_DT_MS = 500;

interface ScheduledCaptureSpec {
  sampleIndex: number;
  id: string;
  label: string;
  source: CameraFrame['source'];
  tiltOverrideDeg?: number;
}

const SCHEDULED_CAPTURES: ScheduledCaptureSpec[] = [
  { sampleIndex: 112, id: 'frame-01', label: 'Capture #1 · High Bed Overview', source: 'microsd' },
  { sampleIndex: 146, id: 'frame-02', label: 'Capture #2 · Mid Descent Survey', source: 'microsd' },
  { sampleIndex: 174, id: 'frame-03', label: 'Capture #3 · Sway Rejection Test', source: 'microsd', tiltOverrideDeg: 21.4 },
  { sampleIndex: 196, id: 'frame-04', label: 'Capture #4 · Wi-Fi Downlink Target', source: 'wifi-live' },
  { sampleIndex: 214, id: 'frame-05', label: 'Capture #5 · Low-Altitude Bed Detail', source: 'microsd' },
];

function deterministicNoise(index: number, salt: number): number {
  const x = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function buildAltitudeAtTime(tSec: number): number {
  if (tSec <= 10) {
    return 2.0 + Math.abs(deterministicNoise(tSec, 1)) * 0.25;
  }
  if (tSec <= 45) {
    const u = (tSec - 10) / 35;
    // Smooth S-curve ascent to 502 m
    return 2.0 + 500 * (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
  }
  if (tSec <= 48) {
    const u = (tSec - 45) / 3;
    return 502.0 - 6.0 * u * u;
  }
  if (tSec <= 112) {
    const u = (tSec - 48) / 64;
    // Steady ~7.7 m/s parachute descent settling gently
    return Math.max(2.0, 496.0 * (1 - u) + 2.0 * u + Math.sin(u * Math.PI) * 6);
  }
  return 2.0;
}

export function buildSimulatedFlightPackets(): RawTelemetryPacket[] {
  const baseMs = 10000;
  const packets: RawTelemetryPacket[] = [];

  for (let i = 0; i < TOTAL_SIM_SAMPLES; i += 1) {
    const tSec = i * 0.5;
    const altM = buildAltitudeAtTime(tSec);
    const pressureHpa = 1016.2 * Math.pow(1 - altM / 44330, 5.255);

    // Coastal Ras Sanad temperature lapse + intertidal mangrove vapour plume below 100m
    const mangroveBoundaryFactor =
      tSec > 48 ? Math.max(0, 1 - altM / 110) : 0;
    const tempDhtC =
      23.4 -
      0.0065 * altM +
      mangroveBoundaryFactor * 0.4 +
      deterministicNoise(i, 2) * 0.14;
    const tempBmpC = tempDhtC + 1.15 + deterministicNoise(i, 3) * 0.08;
    const rhPercent = Math.min(
      96,
      Math.max(
        42,
        66.5 -
          0.022 * altM +
          mangroveBoundaryFactor * 11.8 +
          deterministicNoise(i, 4) * 0.8,
      ),
    );

    // Coastal NW wind drift during descent over mangrove beds
    const descentFrac = tSec <= 45 ? 0 : Math.min(1, (tSec - 45) / 67);
    const lat =
      GROUND_STATION_COORDS.lat -
      descentFrac * 0.00145 +
      Math.sin(tSec * 0.08) * 0.00004;
    const lon =
      GROUND_STATION_COORDS.lon +
      descentFrac * 0.00165 +
      Math.cos(tSec * 0.07) * 0.00004;

    // Pendulum dynamics & deployment/touchdown impulses
    let tiltAngleRad = 0.03;
    let azExtra = 0;
    if (tSec >= 45 && tSec <= 48.5) {
      tiltAngleRad = 0.48 * Math.exp(-(tSec - 45) * 0.55);
      azExtra = 1.65 * Math.exp(-Math.pow((tSec - 46.2) / 0.8, 2));
    } else if (tSec > 48.5 && tSec < 112) {
      const damping = Math.exp(-(tSec - 48.5) * 0.035);
      tiltAngleRad = (0.19 * damping + 0.05) * Math.sin(tSec * 1.45);
      if (i >= 172 && i <= 176) {
        // Brief gust matching Capture #3 sway rejection frame
        tiltAngleRad = 0.37;
      }
    } else if (tSec >= 112 && tSec <= 113.5) {
      azExtra = 2.2 * Math.exp(-Math.pow((tSec - 112.4) / 0.35, 2));
      tiltAngleRad = 0.14;
    } else if (tSec > 113.5) {
      tiltAngleRad = 0.09;
    }

    const axG = Math.sin(tiltAngleRad) * Math.cos(tSec * 0.9) + deterministicNoise(i, 5) * 0.015;
    const ayG = Math.sin(tiltAngleRad) * Math.sin(tSec * 0.9) + deterministicNoise(i, 6) * 0.015;
    const azG = Math.cos(tiltAngleRad) + azExtra + deterministicNoise(i, 7) * 0.015;

    const gxDps = Math.cos(tSec * 1.45) * Math.abs(tiltAngleRad) * 42;
    const gyDps = Math.sin(tSec * 1.45) * Math.abs(tiltAngleRad) * 38;
    const gzDps = tSec > 45 && tSec < 112 ? 9.5 + deterministicNoise(i, 8) * 3 : 0.4;

    const vbatV = Math.max(7.95, 8.98 - (i / TOTAL_SIM_SAMPLES) * 0.56 + deterministicNoise(i, 9) * 0.015);
    const groundDist = calcHaversineDistanceM(
      GROUND_STATION_COORDS.lat,
      GROUND_STATION_COORDS.lon,
      lat,
      lon,
    );
    const slant = calcSlantRangeM(groundDist, altM);
    const rssiDbm = Math.round(-61 - 0.048 * slant + deterministicNoise(i, 10) * 1.8);
    const snrDb = Number((10.5 - 0.008 * slant + deterministicNoise(i, 11) * 0.4).toFixed(1));

    let camState: CameraState = 'IDLE';
    let camTransferPct = 0;
    if (i >= 196 && i <= 211) {
      camState = 'TX_WIFI';
      camTransferPct = Math.min(100, Math.round(((i - 195) / 16) * 100));
    } else if (i > 211) {
      camState = 'SAVED_SD';
      camTransferPct = 100;
    } else if (SCHEDULED_CAPTURES.some((c) => Math.abs(c.sampleIndex - i) <= 1)) {
      camState = 'CAPTURING';
    }

    packets.push({
      seq: i + 1,
      cansatMs: baseMs + i * SIM_DT_MS,
      groundRxMs: Date.now(),
      tempDhtC: Number(tempDhtC.toFixed(2)),
      rhPercent: Number(rhPercent.toFixed(1)),
      pressureHpa: Number(pressureHpa.toFixed(2)),
      tempBmpC: Number(tempBmpC.toFixed(2)),
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      gpsAltM: Number((altM + 1.8).toFixed(1)),
      gpsSats: altM > 20 ? 9 : 8,
      gpsHdop: 1.05,
      axG: Number(axG.toFixed(3)),
      ayG: Number(ayG.toFixed(3)),
      azG: Number(azG.toFixed(3)),
      gxDps: Number(gxDps.toFixed(1)),
      gyDps: Number(gyDps.toFixed(1)),
      gzDps: Number(gzDps.toFixed(1)),
      vbatV: Number(vbatV.toFixed(2)),
      v5RailV: 5.01,
      rssiDbm,
      snrDb,
      camState,
      camTransferPct,
    });
  }

  return packets;
}

export class SimulationAdapter implements TelemetryAdapter {
  readonly id = 'simulation' as const;
  readonly label = 'Simulated Ras Sanad 500 m Descent';

  private callbacks: AdapterCallbacks | null = null;
  private timerId: number | null = null;
  private packets: RawTelemetryPacket[] = [];
  private cursor = 0;
  private speed: 1 | 2 | 5 = 2;
  private playing = true;
  private emittedFrames = new Set<string>();
  private anomalyDropsRemaining = 0;
  private anomalyTiltRemaining = 0;
  private anomalyBatterySag = false;

  async connect(callbacks: AdapterCallbacks): Promise<void> {
    this.callbacks = callbacks;
    this.packets = buildSimulatedFlightPackets();
    this.cursor = 0;
    this.emittedFrames.clear();
    this.anomalyDropsRemaining = 0;
    this.anomalyTiltRemaining = 0;
    this.anomalyBatterySag = false;
    this.playing = true;

    callbacks.onStatus({
      state: 'connected',
      detail: 'Simulation active · Ras Sanad 500 m mangrove survey',
    });
    callbacks.onEra5?.(DEFAULT_ERA5_PROFILE);

    // Pre-seed the first 130 samples (~65 s into mid-descent) so dashboard opens rich immediately
    const preseedCount = 130;
    for (let i = 0; i < preseedCount; i += 1) {
      this.emitPacketAt(i);
    }
    this.cursor = preseedCount;
    this.startLoop();
  }

  async disconnect(): Promise<void> {
    this.stopLoop();
    this.callbacks?.onStatus({ state: 'disconnected', detail: 'Simulation stopped' });
    this.callbacks = null;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    if (playing) {
      this.startLoop();
    } else {
      this.stopLoop();
    }
  }

  setSpeed(speed: 1 | 2 | 5): void {
    this.speed = speed;
    if (this.playing) {
      this.startLoop();
    }
  }

  restart(): void {
    this.cursor = 0;
    this.emittedFrames.clear();
    this.anomalyDropsRemaining = 0;
    this.anomalyTiltRemaining = 0;
    this.anomalyBatterySag = false;
    this.playing = true;
    this.startLoop();
  }

  injectAnomaly(type: AnomalyType): void {
    if (type === 'packet-drop') this.anomalyDropsRemaining = 4;
    if (type === 'high-tilt') this.anomalyTiltRemaining = 6;
    if (type === 'low-battery') this.anomalyBatterySag = true;
  }

  private stopLoop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private startLoop(): void {
    this.stopLoop();
    const intervalMs = Math.max(80, Math.round(SIM_DT_MS / this.speed));
    this.timerId = window.setInterval(() => {
      if (!this.playing || !this.callbacks) return;
      if (this.cursor >= this.packets.length) {
        this.stopLoop();
        return;
      }
      this.emitPacketAt(this.cursor);
      this.cursor += 1;
    }, intervalMs);
  }

  private emitPacketAt(index: number): void {
    if (!this.callbacks || index >= this.packets.length) return;
    if (this.anomalyDropsRemaining > 0) {
      this.anomalyDropsRemaining -= 1;
      return;
    }

    const basePacket = { ...this.packets[index], groundRxMs: Date.now() };
    if (this.anomalyTiltRemaining > 0) {
      this.anomalyTiltRemaining -= 1;
      basePacket.axG = 0.42;
      basePacket.ayG = 0.18;
      basePacket.azG = 0.89;
    }
    if (this.anomalyBatterySag) {
      basePacket.vbatV = 6.82;
    }

    const csvLine = formatTelemetryCsvLine(basePacket, true);
    this.callbacks.onRawLine(csvLine, basePacket.groundRxMs);

    const captureSpec = SCHEDULED_CAPTURES.find((c) => c.sampleIndex === index);
    if (captureSpec && !this.emittedFrames.has(captureSpec.id)) {
      this.emittedFrames.add(captureSpec.id);
      const altM = buildAltitudeAtTime(index * 0.5);
      const tiltDeg =
        captureSpec.tiltOverrideDeg ??
        (Math.acos(
          Math.min(
            1,
            Math.abs(basePacket.azG) /
              Math.hypot(basePacket.axG, basePacket.ayG, basePacket.azG),
          ),
        ) *
          180) /
          Math.PI;
      const footprint = calcCameraFootprintM(altM);
      const imageUrl = generateMangroveBedImage({
        altitudeM: altM,
        tiltDeg,
        label: captureSpec.label,
        showGaps: true,
        seedOffset: index,
      });

      this.callbacks.onFrame({
        id: captureSpec.id,
        label: captureSpec.label,
        source: captureSpec.source,
        cansatMs: basePacket.cansatMs,
        missionTimeSec: index * 0.5,
        matchedSeq: basePacket.seq,
        altitudeM: Number(altM.toFixed(1)),
        nadirTiltDeg: Number(tiltDeg.toFixed(1)),
        footprintWidthM: footprint.widthM,
        footprintHeightM: footprint.heightM,
        chunksReceived: 16,
        chunksTotal: 16,
        crcValid: true,
        assessable: tiltDeg <= 15,
        imageUrl,
        capturedAtIso: new Date(basePacket.groundRxMs).toISOString(),
        notes:
          tiltDeg > 15
            ? 'Excluded automatically: nadir tilt > 15°'
            : 'Nadir geometry nominal · Assessable',
      });
    }
  }
}
