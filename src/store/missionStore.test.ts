import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTelemetryCsvLine } from '../protocol/parser';
import type { RawTelemetryPacket } from '../protocol/types';
import {
  getBedCoverageStats,
  selectActiveSample,
  useMissionStore,
} from './missionStore';

function makePacket(seq: number, pHpa = 1016.2): RawTelemetryPacket {
  return {
    seq,
    cansatMs: 10000 + seq * 500,
    groundRxMs: 1700000000000 + seq * 500,
    tempDhtC: 23.0,
    rhPercent: 68.0,
    pressureHpa: pHpa,
    tempBmpC: 23.5,
    lat: 26.1885,
    lon: 50.5628,
    gpsAltM: 2,
    gpsSats: 9,
    gpsHdop: 1.0,
    axG: 0,
    ayG: 0,
    azG: 1,
    gxDps: 0,
    gyDps: 0,
    gzDps: 0,
    vbatV: 8.8,
    v5RailV: 5.0,
    rssiDbm: -70,
    snrDb: 9.0,
    camState: 'IDLE',
    camTransferPct: 0,
  };
}

describe('Zustand Mission Store', () => {
  beforeEach(() => {
    useMissionStore.getState().resetMissionData();
    useMissionStore.getState().setReferenceP0Hpa(1016.2);
  });

  it('refreshes ERA5 independently of POWER while preserving an edited chart profile', async () => {
    const store = useMissionStore.getState();
    const day = store.era5Day.date;
    const time = Array.from({ length: 24 }, (_, i) => `${day}T${String(i).padStart(2, '0')}:00`);
    const original = useMissionStore.getState();
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('nasa.gov')) return new Response(null, { status: 503 });
      return Response.json({ hourly: {
        time, temperature_2m: time.map(() => 21), relative_humidity_2m: time.map(() => 70),
        surface_pressure: time.map(() => 1013), wind_speed_10m: time.map(() => 5),
        wind_direction_10m: time.map(() => 90),
      } });
    });
    try {
      store.setEra5({ ...store.era5, surfaceTempC: 30, sourceLabel: 'Imported profile' });
      await Promise.all([store.refreshWeather('era5', true), store.refreshWeather('power', true)]);
      const refreshed = useMissionStore.getState();
      expect(refreshed.weatherChecks.era5.status).toBe('ready');
      expect(refreshed.weatherChecks.power.status).toBe('error');
      expect(refreshed.powerDay).toEqual(original.powerDay);
      expect(refreshed.era5Day.surfaceTempC).toBe(21);
      expect(refreshed.era5.surfaceTempC).toBe(30);
      refreshed.useLatestEra5();
      expect(useMissionStore.getState().era5.surfaceTempC).toBe(21);
    } finally {
      request.mockRestore();
      useMissionStore.setState(original);
    }
  });

  it('tracks packet loss gaps and supports live-safe replay scrubbing', () => {
    const store = useMissionStore.getState();
    store.ingestRawLines([
      { line: formatTelemetryCsvLine(makePacket(1)), rxMs: 1000 },
      { line: formatTelemetryCsvLine(makePacket(2)), rxMs: 1500 },
      { line: formatTelemetryCsvLine(makePacket(5)), rxMs: 3000 },
    ]);

    expect(useMissionStore.getState().samples).toHaveLength(3);
    expect(useMissionStore.getState().packetStats.dropped).toBe(2);

    // Lock replay cursor at index 0 while a new live packet arrives
    useMissionStore.getState().setCursorIndex(0);
    useMissionStore.getState().ingestRawLines([
      { line: formatTelemetryCsvLine(makePacket(6)), rxMs: 3500 },
    ]);

    const nextState = useMissionStore.getState();
    expect(nextState.samples).toHaveLength(4);
    expect(selectActiveSample(nextState)?.seq).toBe(1);

    // Jump back to live
    nextState.setCursorIndex(null);
    expect(selectActiveSample(useMissionStore.getState())?.seq).toBe(6);
  });

  it('recomputes altitudes on QNH calibration and updates mangrove cover stats', () => {
    const store = useMissionStore.getState();
    store.ingestRawLines([
      { line: formatTelemetryCsvLine(makePacket(1, 1000.0)), rxMs: 1000 },
    ]);
    const altBefore = useMissionStore.getState().samples[0].altitudeM;
    store.setReferenceP0Hpa(1000.0);
    const altAfter = useMissionStore.getState().samples[0].altitudeM;
    expect(altBefore).toBeGreaterThan(100);
    expect(altAfter).toBeCloseTo(0, 2);

    const beforeStats = getBedCoverageStats(useMissionStore.getState().bedPositions);
    useMissionStore.getState().updateBedPosition('B4', {
      status: 'healthy',
      flaggedForGroundVisit: false,
      canopyScorePct: 92,
    });
    const afterStats = getBedCoverageStats(useMissionStore.getState().bedPositions);
    expect(afterStats.coverPct).toBeGreaterThan(beforeStats.coverPct);
    expect(afterStats.bareGapCount).toBe(beforeStats.bareGapCount - 1);
  });

  it('auto-calibrates 5v-hexstar profile, tracks runId, and tares ground QNH to 0 m', () => {
    const hexstarEnvelope = JSON.stringify({
      run: '6717eb73',
      seq: 1675,
      events: [
        {
          type: 'telemetry',
          record: {
            time: 1796575757671,
            temperature: 23.5,
            pressure: 1012.85,
            altitude: 3.92,
            gx: 0,
            gy: 0,
            gz: 0,
            ax: 0,
            ay: 0,
            az: 0,
            latitude: 0,
            longitude: 0,
            humidity: 49,
            batteryVoltage: 4.59,
            rssi: null,
            snr: null,
          },
          battery: { voltage: 4.59, percentOfNominal: 91.8, captureAllowed: true },
          seq: 1675,
        },
      ],
    });

    const res = useMissionStore.getState().ingestRawLines([
      { line: hexstarEnvelope, rxMs: 1796575758000 },
    ]);
    expect(res.accepted).toBe(1);

    const state = useMissionStore.getState();
    expect(state.batteryProfile).toBe('5v-hexstar');
    expect(state.activeRunId).toBe('6717eb73');
    expect(state.alerts.some((a) => a.code === 'LOW_VBAT_CRIT')).toBe(false);

    const newP0 = state.tareGroundQnh();
    expect(newP0).toBeCloseTo(1012.85, 2);
    expect(useMissionStore.getState().samples[0].altitudeM).toBeCloseTo(0, 3);
  });

  it('auto-pairs incoming ESP32-CAM Wi-Fi frames with telemetry and allows custom reference photo', () => {
    const store = useMissionStore.getState();
    store.ingestRawLines([
      { line: formatTelemetryCsvLine(makePacket(10, 1004.2)), rxMs: 1700000005000 },
    ]);

    store.addFrame({
      id: 'esp32-live-1',
      label: 'ESP32-CAM Wi-Fi #1',
      source: 'wifi-live',
      cansatMs: 15000,
      missionTimeSec: 0,
      matchedSeq: null,
      altitudeM: 0,
      nadirTiltDeg: 0,
      footprintWidthM: 0,
      footprintHeightM: 0,
      chunksReceived: 1,
      chunksTotal: 1,
      crcValid: true,
      assessable: true,
      imageUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      capturedAtIso: new Date().toISOString(),
    });

    const next = useMissionStore.getState();
    expect(next.selectedFrameId).toBe('esp32-live-1');
    expect(next.frames[0].matchedSeq).toBe(10);
    expect(next.frames[0].altitudeM).toBeGreaterThan(90);
    expect(next.frames[0].footprintWidthM).toBeGreaterThan(90);

    next.setReferenceImageUrl('data:image/png;base64,custom-ref');
    expect(useMissionStore.getState().referenceImageUrl).toBe('data:image/png;base64,custom-ref');
  });
});
