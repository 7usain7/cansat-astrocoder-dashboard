import { beforeEach, describe, expect, it } from 'vitest';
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
});
