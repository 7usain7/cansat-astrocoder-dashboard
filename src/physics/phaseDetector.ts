import type {
  AlertSeverity,
  BatteryProfile,
  DerivedTelemetrySample,
  FlightAlert,
  MissionPhase,
} from '../protocol/types';

export interface PhaseTrackerState {
  phase: MissionPhase;
  maxAltitudeM: number;
  descentStableCount: number;
  touchdownSinceSec: number | null;
}

export function createPhaseTrackerState(): PhaseTrackerState {
  return {
    phase: 'PREFLIGHT',
    maxAltitudeM: 0,
    descentStableCount: 0,
    touchdownSinceSec: null,
  };
}

/**
 * Hysteresis-protected monotonic flight phase state machine.
 */
export function advancePhaseTracker(
  sample: DerivedTelemetrySample,
  tracker: PhaseTrackerState,
): PhaseTrackerState {
  const next: PhaseTrackerState = {
    ...tracker,
    maxAltitudeM: Math.max(tracker.maxAltitudeM, sample.altitudeM),
  };

  switch (tracker.phase) {
    case 'PREFLIGHT': {
      if (sample.altitudeM > 15 && sample.verticalVelocityMs > 1.5) {
        next.phase = 'ASCENT';
      }
      break;
    }
    case 'ASCENT': {
      const droppedFromPeak = next.maxAltitudeM - sample.altitudeM >= 4;
      if (sample.altitudeM > 50 && (sample.verticalVelocityMs < 0.8 || droppedFromPeak)) {
        next.phase = 'APOGEE';
      }
      break;
    }
    case 'APOGEE': {
      if (sample.verticalVelocityMs < -2.0) {
        next.phase = 'DESCENT';
        next.descentStableCount = 0;
      }
      break;
    }
    case 'DESCENT': {
      const nearGround = sample.altitudeM < 12;
      const slowVertical = Math.abs(sample.verticalVelocityMs) < 1.3;
      if (nearGround && slowVertical) {
        next.descentStableCount += 1;
        if (next.descentStableCount >= 2) {
          next.phase = 'TOUCHDOWN';
          next.touchdownSinceSec = sample.missionTimeSec;
        }
      } else {
        next.descentStableCount = 0;
      }
      break;
    }
    case 'TOUCHDOWN': {
      if (
        next.touchdownSinceSec !== null &&
        sample.missionTimeSec - next.touchdownSinceSec >= 4.0 &&
        Math.abs(sample.verticalVelocityMs) < 0.8
      ) {
        next.phase = 'RECOVERY';
      }
      break;
    }
    case 'RECOVERY':
      break;
  }

  return next;
}

function makeAlert(
  severity: AlertSeverity,
  code: string,
  message: string,
  sample: DerivedTelemetrySample,
): FlightAlert {
  return {
    id: `${code}-${sample.seq}-${sample.missionTimeSec.toFixed(1)}`,
    severity,
    code,
    message,
    missionTimeSec: sample.missionTimeSec,
    timestampMs: sample.groundRxMs,
    acknowledged: false,
  };
}

export function evaluateSampleAlerts(
  sample: DerivedTelemetrySample,
  prevPhase: MissionPhase,
  packetLossPct: number,
  activeCodes: ReadonlySet<string>,
  batteryProfile: BatteryProfile = '9v-raw',
): FlightAlert[] {
  const created: FlightAlert[] = [];

  if (sample.phase !== prevPhase) {
    created.push(
      makeAlert(
        'info',
        `PHASE_${sample.phase}`,
        `Flight phase transitioned to ${sample.phase} at ${sample.altitudeM.toFixed(1)} m AGL.`,
        sample,
      ),
    );
  }

  if (batteryProfile === '5v-hexstar') {
    if (sample.vbatV < 4.1 && !activeCodes.has('LOW_VBAT_CRIT')) {
      created.push(
        makeAlert(
          'critical',
          'LOW_VBAT_CRIT',
          `5 V rail critically low (${sample.vbatV.toFixed(2)} V). Brownout & capture cutoff risk.`,
          sample,
        ),
      );
    } else if (sample.vbatV < 4.4 && !activeCodes.has('LOW_VBAT_WARN')) {
      created.push(
        makeAlert(
          'warn',
          'LOW_VBAT_WARN',
          `5 V rail sagging (${sample.vbatV.toFixed(2)} V).`,
          sample,
        ),
      );
    }

    if (sample.captureAllowed === false && !activeCodes.has('CAPTURE_BLOCKED_BAT')) {
      created.push(
        makeAlert(
          'warn',
          'CAPTURE_BLOCKED_BAT',
          `Kit flagged captureAllowed=false at ${sample.vbatV.toFixed(2)} V.`,
          sample,
        ),
      );
    }
  } else {
    if (sample.vbatV < 7.0 && !activeCodes.has('LOW_VBAT_CRIT')) {
      created.push(
        makeAlert(
          'critical',
          'LOW_VBAT_CRIT',
          `9 V battery critically low (${sample.vbatV.toFixed(2)} V). 5 V regulator brownout risk.`,
          sample,
        ),
      );
    } else if (sample.vbatV < 7.6 && !activeCodes.has('LOW_VBAT_WARN')) {
      created.push(
        makeAlert(
          'warn',
          'LOW_VBAT_WARN',
          `9 V battery sagging (${sample.vbatV.toFixed(2)} V).`,
          sample,
        ),
      );
    }
  }

  if (sample.phase === 'DESCENT' && sample.altitudeM > 25) {
    const sinkRate = -sample.verticalVelocityMs;
    if (sinkRate > 9.5 && !activeCodes.has('CHUTE_RATE_FAST')) {
      created.push(
        makeAlert(
          'critical',
          'CHUTE_RATE_FAST',
          `Descent rate too fast (${sinkRate.toFixed(1)} m/s > 9.5 m/s). Check canopy inflation.`,
          sample,
        ),
      );
    } else if (sinkRate < 4.5 && sinkRate > 0.5 && !activeCodes.has('CHUTE_RATE_SLOW')) {
      created.push(
        makeAlert(
          'warn',
          'CHUTE_RATE_SLOW',
          `Descent rate slower than nominal (${sinkRate.toFixed(1)} m/s < 4.5 m/s); high drift risk.`,
          sample,
        ),
      );
    }

    if (sample.hasImuSignal && sample.nadirTiltDeg > 15 && !activeCodes.has('HIGH_NADIR_TILT')) {
      created.push(
        makeAlert(
          'warn',
          'HIGH_NADIR_TILT',
          `High nadir tilt (${sample.nadirTiltDeg.toFixed(1)}°) — downward mangrove imagery flagged unassessable.`,
          sample,
        ),
      );
    }
  }

  if (
    sample.hasSeparateBmpTemp &&
    Math.abs(sample.dhtBmpDeltaC) > 4.0 &&
    !activeCodes.has('THERMAL_SENSOR_DRIFT')
  ) {
    created.push(
      makeAlert(
        'warn',
        'THERMAL_SENSOR_DRIFT',
        `DHT11 vs BMP180 thermal delta ${sample.dhtBmpDeltaC.toFixed(1)} °C (>4.0 °C). Check upper cap air vents.`,
        sample,
      ),
    );
  }

  if (sample.seq > 15 && packetLossPct > 10 && !activeCodes.has('HIGH_PACKET_LOSS')) {
    created.push(
      makeAlert(
        'warn',
        'HIGH_PACKET_LOSS',
        `LoRa packet loss reached ${packetLossPct.toFixed(1)}% (>10%).`,
        sample,
      ),
    );
  }

  return created;
}
