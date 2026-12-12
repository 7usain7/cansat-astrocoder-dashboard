import { useMemo } from 'react';
import { create } from 'zustand';
import type { AnomalyType } from '../adapters/SimulationAdapter';
import type { HexstarRecording } from '../adapters/hexstarRecording';
import {
  dailyEra5Profile, fetchLatestEra5, fetchLatestPower,
  type Era5Day, type SurfaceDay, type WeatherSource,
} from '../adapters/weatherReference';
import weatherSnapshot from '../adapters/weatherSnapshot.json';
import {
  DEFAULT_MANGROVE_BED_POSITIONS,
  generateMangroveBedImage,
} from '../simulation/mangroveFrameGenerator';
import {
  DEFAULT_REFERENCE_P0_HPA,
  BAHRAIN_BAY_COORDS,
  GROUND_STATION_COORDS,
  calcBarometricAltitudeM,
  calcCameraFootprintM,
  deriveTelemetrySample,
} from '../physics/atmosphere';
import {
  advancePhaseTracker,
  createPhaseTrackerState,
  evaluateSampleAlerts,
  type PhaseTrackerState,
} from '../physics/phaseDetector';
import { parseTelemetryPayload } from '../protocol/parser';
import type {
  AdapterMode,
  BatteryProfile,
  CameraFrame,
  ConnectionStatus,
  DerivedTelemetrySample,
  Era5ReferenceProfile,
  FlightAlert,
  MangroveBedPosition,
  MangrovePositionStatus,
  PacketStats,
  RawLogEntry,
  ViewId,
} from '../protocol/types';

const MAX_SAMPLES = 10000;
const MAX_RAW_LINES = 500;

interface WeatherCheck {
  status: 'saved' | 'loading' | 'ready' | 'error';
  checkedOn?: string;
}

export interface MissionState {
  activeView: ViewId;
  adapterMode: AdapterMode;
  connectionStatus: ConnectionStatus;
  simPlaying: boolean;
  simSpeed: 1 | 2 | 5;
  batteryProfile: BatteryProfile;
  activeRunId: string | null;
  recording: HexstarRecording | null;
  referenceP0Hpa: number;
  clockOffsetMs: number;
  missionStartCansatMs: number | null;
  phaseTracker: PhaseTrackerState;
  samples: DerivedTelemetrySample[];
  cursorIndex: number | null;
  frames: CameraFrame[];
  selectedFrameId: string | null;
  referenceImageUrl: string;
  bedPositions: MangroveBedPosition[];
  era5: Era5ReferenceProfile;
  era5Day: Era5Day;
  powerDay: SurfaceDay;
  followLatestEra5: boolean;
  weatherChecks: Record<WeatherSource, WeatherCheck>;
  refreshWeather: (source: WeatherSource, force?: boolean) => Promise<void>;
  useLatestEra5: () => void;
  alerts: FlightAlert[];
  rawLines: RawLogEntry[];
  packetStats: PacketStats;
  lastSeq: number | null;
  lastAnnouncement: string;
  criticalAnnouncement: string;

  setActiveView: (view: ViewId) => void;
  setAdapterMode: (mode: AdapterMode) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setSimPlaying: (playing: boolean) => void;
  setSimSpeed: (speed: 1 | 2 | 5) => void;
  setBatteryProfile: (profile: BatteryProfile) => void;
  tareGroundQnh: () => number | null;
  setCursorIndex: (index: number | null) => void;
  stepCursor: (delta: number) => void;
  setSelectedFrameId: (id: string | null) => void;
  setReferenceImageUrl: (url: string) => void;
  setReferenceP0Hpa: (p0: number) => void;
  setClockOffsetMs: (offsetMs: number) => void;
  setEra5: (era5: Era5ReferenceProfile) => void;
  updateBedPosition: (
    id: string,
    patch: Partial<Pick<MangroveBedPosition, 'status' | 'notes' | 'flaggedForGroundVisit' | 'canopyScorePct'>>,
  ) => void;
  cycleBedPositionStatus: (id: string) => void;
  acknowledgeAlert: (id: string) => void;
  ingestRawLines: (entries: Array<{ line: string; rxMs: number }>) => {
    accepted: number;
    rejected: number;
  };
  addFrame: (frame: CameraFrame) => void;
  addFrames: (frames: CameraFrame[]) => void;
  resetMissionData: (keepReference?: boolean) => void;
  recomputeDerivedWithP0: (p0: number) => void;
}

const initialReferenceUrl = generateMangroveBedImage({
  altitudeM: 95,
  tiltDeg: 0,
  label: 'Reference Orthophoto (Pre-Drop)',
  showGaps: false,
  seedOffset: 0,
});

const INITIAL_PACKET_STATS: PacketStats = {
  received: 0,
  dropped: 0,
  parseErrors: 0,
  checksumErrors: 0,
  lastRxAtMs: null,
  packetRateHz: 0,
};

const STATUS_CYCLE: MangrovePositionStatus[] = [
  'healthy',
  'sparse',
  'bare-gap',
  'unassessable',
];

function nextCanopyScore(status: MangrovePositionStatus): number {
  switch (status) {
    case 'healthy':
      return 90;
    case 'sparse':
      return 50;
    case 'bare-gap':
      return 8;
    case 'unassessable':
      return 0;
  }
}

export const useMissionStore = create<MissionState>((set, get) => ({
  activeView: 'overview',
  adapterMode: 'simulation',
  connectionStatus: { state: 'disconnected', detail: 'Initializing...' },
  simPlaying: true,
  simSpeed: 2,
  batteryProfile: '9v-raw',
  activeRunId: null,
  recording: null,
  referenceP0Hpa: DEFAULT_REFERENCE_P0_HPA,
  clockOffsetMs: 0,
  missionStartCansatMs: null,
  phaseTracker: createPhaseTrackerState(),
  samples: [],
  cursorIndex: null,
  frames: [],
  selectedFrameId: null,
  referenceImageUrl: initialReferenceUrl,
  bedPositions: DEFAULT_MANGROVE_BED_POSITIONS.map((b) => ({ ...b })),
  era5: dailyEra5Profile(weatherSnapshot.era5),
  era5Day: weatherSnapshot.era5,
  powerDay: weatherSnapshot.power,
  followLatestEra5: true,
  weatherChecks: { era5: { status: 'saved' }, power: { status: 'saved' } },
  alerts: [],
  rawLines: [],
  packetStats: { ...INITIAL_PACKET_STATS },
  lastSeq: null,
  lastAnnouncement: '',
  criticalAnnouncement: '',

  setActiveView: (activeView) => set({ activeView }),
  setAdapterMode: (adapterMode) =>
    set({
      adapterMode,
      ...(adapterMode === 'simulation' ? { batteryProfile: '9v-raw' as const } : {}),
    }),
  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
  setSimPlaying: (simPlaying) => set({ simPlaying }),
  setSimSpeed: (simSpeed) => set({ simSpeed }),
  setBatteryProfile: (batteryProfile) => set({ batteryProfile }),
  tareGroundQnh: () => {
    const active = selectActiveSample(get());
    if (!active) return null;
    get().recomputeDerivedWithP0(active.pressureHpa);
    return active.pressureHpa;
  },

  setCursorIndex: (index) => {
    const total = get().samples.length;
    if (index === null || total === 0) {
      set({ cursorIndex: null });
      return;
    }
    const clamped = Math.max(0, Math.min(total - 1, index));
    set({ cursorIndex: clamped });
  },

  stepCursor: (delta) => {
    const { samples, cursorIndex } = get();
    if (samples.length === 0) return;
    const base = cursorIndex ?? samples.length - 1;
    const next = Math.max(0, Math.min(samples.length - 1, base + delta));
    set({ cursorIndex: next });
  },

  setSelectedFrameId: (selectedFrameId) => set({ selectedFrameId }),
  setReferenceImageUrl: (referenceImageUrl) => set({ referenceImageUrl }),
  setReferenceP0Hpa: (p0) => {
    if (Number.isFinite(p0) && p0 > 800 && p0 < 1100) {
      get().recomputeDerivedWithP0(p0);
    }
  },
  setClockOffsetMs: (clockOffsetMs) => set({ clockOffsetMs }),
  setEra5: (era5) => set({ era5, followLatestEra5: false }),
  useLatestEra5: () => set({ era5: dailyEra5Profile(get().era5Day), followLatestEra5: true }),
  refreshWeather: async (source, force = false) => {
    const check = get().weatherChecks[source];
    const today = new Date().toISOString().slice(0, 10);
    if (check.status === 'loading' || (!force && check.checkedOn === today)) return;
    const setCheck = (status: WeatherCheck['status']) => set((state) => ({
      weatherChecks: { ...state.weatherChecks, [source]: { status, checkedOn: today } },
    }));
    setCheck('loading');
    try {
      if (source === 'era5') {
        const day = await fetchLatestEra5();
        if (day.date < get().era5Day.date) throw new Error('Older than the saved ERA5 day');
        set((state) => ({
          era5Day: day,
          ...(state.followLatestEra5 ? { era5: dailyEra5Profile(day) } : {}),
        }));
      } else {
        const day = await fetchLatestPower();
        if (day.date < get().powerDay.date) throw new Error('Older than the saved POWER day');
        set({ powerDay: day });
      }
      setCheck('ready');
    } catch {
      setCheck('error');
    }
  },

  updateBedPosition: (id, patch) =>
    set((state) => ({
      bedPositions: state.bedPositions.map((b) =>
        b.id === id ? { ...b, ...patch } : b,
      ),
    })),

  cycleBedPositionStatus: (id) =>
    set((state) => ({
      bedPositions: state.bedPositions.map((b) => {
        if (b.id !== id) return b;
        const nextIdx = (STATUS_CYCLE.indexOf(b.status) + 1) % STATUS_CYCLE.length;
        const status = STATUS_CYCLE[nextIdx];
        return {
          ...b,
          status,
          canopyScorePct: nextCanopyScore(status),
          flaggedForGroundVisit: status === 'bare-gap' || status === 'sparse',
        };
      }),
    })),

  acknowledgeAlert: (id) =>
    set((state) => ({
      alerts: state.alerts.map((a) => (a.id === id ? { ...a, acknowledged: true } : a)),
    })),

  ingestRawLines: (entries) => {
    if (entries.length === 0) return { accepted: 0, rejected: 0 };

    const state = get();
    let missionStartMs = state.missionStartCansatMs;
    let tracker = state.phaseTracker;
    let lastSeq = state.lastSeq;
    let batteryProfile = state.batteryProfile;
    let activeRunId = state.activeRunId;
    const nextSamples = state.samples.slice();
    const nextRawLines = state.rawLines.slice();
    const nextAlerts = state.alerts.slice();
    const activeCodes = new Set(nextAlerts.map((a) => a.code));
    const stats = { ...state.packetStats };
    let accepted = 0;
    let rejected = 0;
    let announcement = state.lastAnnouncement;
    let criticalAnnouncement = state.criticalAnnouncement;

    for (const entry of entries) {
      const fallbackSeq = (lastSeq ?? 0) + 1;
      const res = parseTelemetryPayload(
        entry.line,
        entry.rxMs,
        state.clockOffsetMs,
        fallbackSeq,
      );

      if (res.runId) {
        activeRunId = res.runId;
      }

      if (res.errors.length > 0 && res.packets.length === 0) {
        rejected += res.errors.length;
        for (const err of res.errors) {
          if (err.kind === 'crc-error') stats.checksumErrors += 1;
          else stats.parseErrors += 1;

          nextRawLines.push({
            id: `raw-${entry.rxMs}-${nextRawLines.length}-${Math.random().toString(36).slice(2, 6)}`,
            timestampMs: entry.rxMs,
            line: entry.line,
            status: err.kind,
            detail: err.reason,
          });
        }
        continue;
      }

      for (const pkt of res.packets) {
        accepted += 1;
        if (missionStartMs === null) {
          missionStartMs = pkt.cansatMs;
        }

        if (
          (pkt.sourceFormat === 'hexstar-api' || pkt.sourceFormat === 'hexstar-csv') &&
          pkt.vbatV <= 5.6
        ) {
          batteryProfile = '5v-hexstar';
        }

        if (lastSeq !== null && pkt.seq > lastSeq + 1) {
          stats.dropped += pkt.seq - lastSeq - 1;
        }
        lastSeq = pkt.seq;
        stats.received += 1;

        const prevSample = nextSamples.length > 0 ? nextSamples[nextSamples.length - 1] : null;
        const derived = deriveTelemetrySample(
          pkt,
          prevSample,
          state.referenceP0Hpa,
          missionStartMs,
          state.recording?.simulatedBahrainBay ? BAHRAIN_BAY_COORDS : GROUND_STATION_COORDS,
        );

        const prevPhase = tracker.phase;
        tracker = advancePhaseTracker(derived, tracker);
        derived.phase = tracker.phase;

        if (prevSample && pkt.cansatMs > prevSample.cansatMs) {
          const dtSec = (pkt.cansatMs - prevSample.cansatMs) / 1000;
          if (dtSec > 0) stats.packetRateHz = Number((1 / dtSec).toFixed(1));
        }
        stats.lastRxAtMs = entry.rxMs;

        const totalExpected = stats.received + stats.dropped;
        const lossPct = totalExpected > 0 ? (stats.dropped / totalExpected) * 100 : 0;

        const newAlerts = evaluateSampleAlerts(
          derived,
          prevPhase,
          lossPct,
          activeCodes,
          batteryProfile,
        );
        for (const a of newAlerts) {
          activeCodes.add(a.code);
          nextAlerts.unshift(a);
          if (a.severity === 'critical') {
            criticalAnnouncement = a.message;
          } else if (a.code.startsWith('PHASE_')) {
            announcement = a.message;
          }
        }

        nextSamples.push(derived);
        nextRawLines.push({
          id: `raw-${pkt.seq}-${entry.rxMs}-${nextRawLines.length}`,
          timestampMs: entry.rxMs,
          line: pkt.rawLine ?? entry.line,
          status: 'ok',
          seq: pkt.seq,
        });
      }
    }

    const boundedSamples =
      nextSamples.length > MAX_SAMPLES
        ? nextSamples.slice(nextSamples.length - MAX_SAMPLES)
        : nextSamples;
    const boundedRaw =
      nextRawLines.length > MAX_RAW_LINES
        ? nextRawLines.slice(nextRawLines.length - MAX_RAW_LINES)
        : nextRawLines;

    set({
      missionStartCansatMs: missionStartMs,
      phaseTracker: tracker,
      lastSeq,
      batteryProfile,
      activeRunId,
      samples: boundedSamples,
      rawLines: boundedRaw,
      alerts: nextAlerts.slice(0, 100),
      packetStats: stats,
      lastAnnouncement: announcement,
      criticalAnnouncement,
    });

    return { accepted, rejected };
  },

  addFrame: (frame) =>
    set((state) => {
      let enriched = frame;
      if (
        frame.matchedSeq === null &&
        frame.altitudeM === 0 &&
        state.samples.length > 0
      ) {
        const latest = state.samples[state.samples.length - 1];
        const sameClockDomain =
          Math.abs(latest.cansatMs - frame.cansatMs) < 3_600_000;
        const matched = sameClockDomain
          ? state.samples.reduce((best, cur) =>
              Math.abs(cur.cansatMs - frame.cansatMs) <
              Math.abs(best.cansatMs - frame.cansatMs)
                ? cur
                : best,
            )
          : latest;
        const fp = calcCameraFootprintM(matched.altitudeM);
        enriched = {
          ...frame,
          matchedSeq: matched.seq,
          missionTimeSec: matched.missionTimeSec,
          altitudeM: Number(matched.altitudeM.toFixed(1)),
          nadirTiltDeg: Number(matched.nadirTiltDeg.toFixed(1)),
          footprintWidthM: fp.widthM,
          footprintHeightM: fp.heightM,
          assessable: matched.hasImuSignal ? matched.nadirTiltDeg <= 15 : true,
        };
      }

      const exists = state.frames.some((f) => f.id === enriched.id);
      const nextFrames = exists
        ? state.frames.map((f) => (f.id === enriched.id ? enriched : f))
        : [...state.frames, enriched];
      return {
        frames: nextFrames,
        selectedFrameId:
          enriched.source === 'wifi-live'
            ? enriched.id
            : (state.selectedFrameId ?? enriched.id),
        lastAnnouncement: `Image received: ${enriched.label} at ${enriched.altitudeM.toFixed(0)} m`,
      };
    }),

  addFrames: (incoming) =>
    set((state) => {
      if (incoming.length === 0) return state;
      const nextFrames = [...state.frames, ...incoming];
      return {
        frames: nextFrames,
        selectedFrameId: incoming[incoming.length - 1].id,
        lastAnnouncement: `Imported ${incoming.length} microSD frame(s).`,
      };
    }),

  resetMissionData: () =>
    set({
      recording: null,
      missionStartCansatMs: null,
      activeRunId: null,
      phaseTracker: createPhaseTrackerState(),
      samples: [],
      cursorIndex: null,
      frames: [],
      selectedFrameId: null,
      alerts: [],
      rawLines: [],
      packetStats: { ...INITIAL_PACKET_STATS },
      lastSeq: null,
      lastAnnouncement: '',
      criticalAnnouncement: '',
    }),

  recomputeDerivedWithP0: (p0) =>
    set((state) => {
      const updatedSamples = state.samples.map((s) => {
        const altitudeM = calcBarometricAltitudeM(s.pressureHpa, p0);
        return {
          ...s,
          altitudeM,
        };
      });
      const updatedFrames = state.frames.map((f) => {
        const matched = updatedSamples.find((s) => s.seq === f.matchedSeq);
        if (!matched) return f;
        const fp = calcCameraFootprintM(matched.altitudeM);
        return {
          ...f,
          altitudeM: Number(matched.altitudeM.toFixed(1)),
          footprintWidthM: fp.widthM,
          footprintHeightM: fp.heightM,
        };
      });
      return {
        referenceP0Hpa: p0,
        samples: updatedSamples,
        frames: updatedFrames,
      };
    }),
}));

export function selectActiveSample(state: MissionState): DerivedTelemetrySample | null {
  if (state.samples.length === 0) return null;
  if (state.cursorIndex !== null && state.samples[state.cursorIndex]) {
    return state.samples[state.cursorIndex];
  }
  return state.samples[state.samples.length - 1];
}

let cachedSamplesRef: DerivedTelemetrySample[] | null = null;
let cachedCursorVal: number | null = null;
let cachedVisibleSlice: DerivedTelemetrySample[] = [];

export function selectVisibleSamples(state: MissionState): DerivedTelemetrySample[] {
  if (state.cursorIndex === null) {
    return state.samples;
  }
  if (cachedSamplesRef === state.samples && cachedCursorVal === state.cursorIndex) {
    return cachedVisibleSlice;
  }
  cachedSamplesRef = state.samples;
  cachedCursorVal = state.cursorIndex;
  cachedVisibleSlice = state.samples.slice(0, state.cursorIndex + 1);
  return cachedVisibleSlice;
}

export function useVisibleSamples(): DerivedTelemetrySample[] {
  const samples = useMissionStore((s) => s.samples);
  const cursorIndex = useMissionStore((s) => s.cursorIndex);
  return useMemo(
    () => (cursorIndex !== null ? samples.slice(0, cursorIndex + 1) : samples),
    [samples, cursorIndex],
  );
}

export function getBedCoverageStats(positions: MangroveBedPosition[]): {
  assessableCount: number;
  healthyCount: number;
  sparseCount: number;
  bareGapCount: number;
  flaggedCount: number;
  coverPct: number;
} {
  const assessable = positions.filter((p) => p.status !== 'unassessable');
  const healthyCount = assessable.filter((p) => p.status === 'healthy').length;
  const sparseCount = assessable.filter((p) => p.status === 'sparse').length;
  const bareGapCount = assessable.filter((p) => p.status === 'bare-gap').length;
  const flaggedCount = positions.filter((p) => p.flaggedForGroundVisit).length;
  const coverPct =
    assessable.length > 0
      ? Number((((healthyCount + sparseCount * 0.5) / assessable.length) * 100).toFixed(1))
      : 0;
  return {
    assessableCount: assessable.length,
    healthyCount,
    sparseCount,
    bareGapCount,
    flaggedCount,
    coverPct,
  };
}

export type { AnomalyType };
