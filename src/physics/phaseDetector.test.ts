import { describe, expect, it } from 'vitest';
import { buildSimulatedFlightPackets } from '../adapters/SimulationAdapter';
import {
  DEFAULT_REFERENCE_P0_HPA,
  GROUND_STATION_COORDS,
  deriveTelemetrySample,
} from './atmosphere';
import {
  advancePhaseTracker,
  createPhaseTrackerState,
  evaluateSampleAlerts,
} from './phaseDetector';
import type { DerivedTelemetrySample, MissionPhase } from '../protocol/types';

describe('Flight Phase State Machine & Alerts', () => {
  it('transitions monotonically through all 6 phases during simulated flight', () => {
    const packets = buildSimulatedFlightPackets();
    let tracker = createPhaseTrackerState();
    let prev: DerivedTelemetrySample | null = null;
    const seenPhases: MissionPhase[] = [];

    for (const pkt of packets) {
      const derived = deriveTelemetrySample(
        pkt,
        prev,
        DEFAULT_REFERENCE_P0_HPA,
        packets[0].cansatMs,
        GROUND_STATION_COORDS,
      );
      tracker = advancePhaseTracker(derived, tracker);
      derived.phase = tracker.phase;
      if (seenPhases[seenPhases.length - 1] !== derived.phase) {
        seenPhases.push(derived.phase);
      }
      prev = derived;
    }

    expect(seenPhases).toEqual([
      'PREFLIGHT',
      'ASCENT',
      'APOGEE',
      'DESCENT',
      'TOUCHDOWN',
      'RECOVERY',
    ]);
  });

  it('fires critical battery and high tilt alerts when thresholds trip', () => {
    const packets = buildSimulatedFlightPackets();
    const base = deriveTelemetrySample(
      { ...packets[150], vbatV: 6.8, axG: 0.5, ayG: 0.2, azG: 0.84 },
      null,
      DEFAULT_REFERENCE_P0_HPA,
      packets[0].cansatMs,
      GROUND_STATION_COORDS,
    );
    base.phase = 'DESCENT';
    base.verticalVelocityMs = -7.2;

    const alerts = evaluateSampleAlerts(base, 'DESCENT', 12.5, new Set());
    const codes = alerts.map((a) => a.code);
    expect(codes).toContain('LOW_VBAT_CRIT');
    expect(codes).toContain('HIGH_NADIR_TILT');
    expect(codes).toContain('HIGH_PACKET_LOSS');
  });
});
