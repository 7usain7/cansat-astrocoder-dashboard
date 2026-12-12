import type { CameraState, RawTelemetryPacket } from './types';

export type ParseResult =
  | { ok: true; packet: RawTelemetryPacket; checksumVerified: boolean }
  | { ok: false; kind: 'parse-error' | 'crc-error'; reason: string };

export interface PayloadParseResult {
  packets: RawTelemetryPacket[];
  errors: Array<{ kind: 'parse-error' | 'crc-error'; reason: string }>;
  checksumVerified: boolean;
  runId?: string;
}

const VALID_CAM_STATES: ReadonlySet<CameraState> = new Set([
  'IDLE',
  'CAPTURING',
  'TX_WIFI',
  'SAVED_SD',
  'ERROR',
]);

export function computeXorChecksumHex(payload: string): string {
  let xor = 0;
  for (let i = 0; i < payload.length; i += 1) {
    xor ^= payload.charCodeAt(i) & 0xff;
  }
  return xor.toString(16).toUpperCase().padStart(2, '0');
}

function normalizeCamState(value: unknown): CameraState {
  if (typeof value === 'string') {
    const upper = value.trim().toUpperCase() as CameraState;
    if (VALID_CAM_STATES.has(upper)) return upper;
  }
  return 'IDLE';
}

export const MIN_PRESSURE_HPA = 300;
export const MAX_PRESSURE_HPA = 1150;

function validatePacketRanges(p: RawTelemetryPacket): string | null {
  const numerics: Array<[string, number]> = [
    ['seq', p.seq],
    ['cansatMs', p.cansatMs],
    ['tempDhtC', p.tempDhtC],
    ['rhPercent', p.rhPercent],
    ['pressureHpa', p.pressureHpa],
    ['tempBmpC', p.tempBmpC],
    ['lat', p.lat],
    ['lon', p.lon],
    ['gpsAltM', p.gpsAltM],
    ['gpsSats', p.gpsSats],
    ['axG', p.axG],
    ['ayG', p.ayG],
    ['azG', p.azG],
    ['gxDps', p.gxDps],
    ['gyDps', p.gyDps],
    ['gzDps', p.gzDps],
    ['vbatV', p.vbatV],
  ];

  for (const [label, val] of numerics) {
    if (!Number.isFinite(val)) return `Non-finite field ${label}`;
  }
  if (p.rssiDbm !== null && !Number.isFinite(p.rssiDbm)) {
    return 'Non-finite field rssiDbm';
  }
  if (p.snrDb !== null && !Number.isFinite(p.snrDb)) {
    return 'Non-finite field snrDb';
  }
  if (p.seq < 0) return 'Negative sequence number';
  if (p.tempDhtC < -40 || p.tempDhtC > 85) return 'DHT11 temp out of range';
  if (p.tempBmpC < -40 || p.tempBmpC > 85) return 'BMP180 temp out of range';
  if (p.rhPercent < 0 || p.rhPercent > 100) return 'RH% out of range [0..100]';
  if (p.pressureHpa < MIN_PRESSURE_HPA || p.pressureHpa > MAX_PRESSURE_HPA) return 'Pressure out of range';
  if (p.lat < -90 || p.lat > 90 || p.lon < -180 || p.lon > 180) {
    return 'GPS coordinates out of bounds';
  }
  if (p.vbatV < 0 || p.vbatV > 20) return 'Battery voltage out of bounds';
  return null;
}

function parseHexstarRaw13Csv(
  cols: string[],
  trimmed: string,
  groundRxMs: number,
  clockOffsetMs: number,
  fallbackSeq: number,
): ParseResult {
  const vals = cols.map((c) => Number(c));
  if (vals.some((v) => !Number.isFinite(v))) {
    return {
      ok: false,
      kind: 'parse-error',
      reason: 'Hexstar 13-column CSV contains non-numeric values',
    };
  }

  const [
    temp,
    pressure,
    altitude,
    gx,
    gy,
    gz,
    ax,
    ay,
    az,
    lat,
    lon,
    humidity,
    vbat,
  ] = vals;

  const hasFix = Math.abs(lat) > 0.001 || Math.abs(lon) > 0.001;
  const batteryPercent = Number(Math.min(100, Math.max(0, (vbat / 5.0) * 100)).toFixed(1));

  const packet: RawTelemetryPacket = {
    seq: fallbackSeq,
    cansatMs: groundRxMs + clockOffsetMs,
    groundRxMs,
    tempDhtC: temp,
    rhPercent: humidity,
    pressureHpa: pressure,
    tempBmpC: temp,
    lat,
    lon,
    gpsAltM: altitude,
    gpsSats: hasFix ? 8 : 0,
    gpsHdop: hasFix ? 1.1 : 99,
    axG: ax,
    ayG: ay,
    azG: az,
    gxDps: gx,
    gyDps: gy,
    gzDps: gz,
    vbatV: vbat,
    v5RailV: vbat,
    rssiDbm: null,
    snrDb: null,
    camState: 'IDLE',
    camTransferPct: 0,
    onboardAltitudeM: altitude,
    batteryPercent,
    sourceFormat: 'hexstar-csv',
    rawLine: trimmed,
  };

  const rangeErr = validatePacketRanges(packet);
  if (rangeErr) {
    return { ok: false, kind: 'parse-error', reason: rangeErr };
  }
  return { ok: true, packet, checksumVerified: false };
}

function parseCsvTelemetry(
  trimmed: string,
  groundRxMs: number,
  clockOffsetMs: number,
  fallbackSeq: number,
): ParseResult {
  let body = trimmed;
  let checksumVerified = false;

  const starIdx = trimmed.lastIndexOf('*');
  if (starIdx !== -1) {
    const providedHex = trimmed.slice(starIdx + 1).trim().toUpperCase();
    body = trimmed.slice(0, starIdx);
    if (!/^[0-9A-F]{2}$/.test(providedHex)) {
      return { ok: false, kind: 'crc-error', reason: 'Malformed XOR checksum suffix' };
    }
    const expectedHex = computeXorChecksumHex(body);
    if (providedHex !== expectedHex) {
      return {
        ok: false,
        kind: 'crc-error',
        reason: `Checksum mismatch (expected *${expectedHex}, got *${providedHex})`,
      };
    }
    checksumVerified = true;
  }

  const cols = body.split(',').map((s) => s.trim());

  // 13-column Hexstar raw CSV:
  // temp,pressure,altitude,gx,gy,gz,ax,ay,az,lat,lon,humidity,batteryVoltage
  if (cols.length === 13 && cols[0] !== 'AST') {
    return parseHexstarRaw13Csv(cols, trimmed, groundRxMs, clockOffsetMs, fallbackSeq);
  }

  if (cols[0] !== 'AST' || cols.length < 21) {
    return {
      ok: false,
      kind: 'parse-error',
      reason: `Expected AST CSV (>=21 cols) or Hexstar 13-col CSV, got ${cols.length}`,
    };
  }

  const num = (idx: number, fallback?: number): number => {
    if (cols[idx] === undefined || cols[idx] === '') {
      return fallback !== undefined ? fallback : Number.NaN;
    }
    return Number(cols[idx]);
  };

  const nullableNum = (idx: number): number | null => {
    if (cols[idx] === undefined || cols[idx] === '' || cols[idx].toLowerCase() === 'null') {
      return null;
    }
    return Number(cols[idx]);
  };

  const packet: RawTelemetryPacket = {
    seq: Math.trunc(num(1)),
    cansatMs: num(2) + clockOffsetMs,
    groundRxMs,
    tempDhtC: num(3),
    rhPercent: num(4),
    pressureHpa: num(5),
    tempBmpC: num(6),
    lat: num(7),
    lon: num(8),
    gpsAltM: num(9),
    gpsSats: Math.trunc(num(10)),
    axG: num(11),
    ayG: num(12),
    azG: num(13),
    gxDps: num(14),
    gyDps: num(15),
    gzDps: num(16),
    vbatV: num(17),
    rssiDbm: nullableNum(18),
    snrDb: nullableNum(19),
    camState: normalizeCamState(cols[20]),
    camTransferPct: num(21, 0),
    gpsHdop: num(22, 1.1),
    v5RailV: num(23, 5.01),
    sourceFormat: 'ast-csv',
    rawLine: trimmed,
  };

  const rangeErr = validatePacketRanges(packet);
  if (rangeErr) {
    return { ok: false, kind: 'parse-error', reason: rangeErr };
  }
  return { ok: true, packet, checksumVerified };
}

function pickNumber(obj: Record<string, unknown>, keys: string[], fallback?: number): number {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
      return Number(obj[k]);
    }
  }
  return fallback !== undefined ? fallback : Number.NaN;
}

function pickNullableNumber(obj: Record<string, unknown>, keys: string[], defaultValue: number | null): number | null {
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      const val = obj[k];
      if (val === null || val === undefined || val === '') return null;
      return Number(val);
    }
  }
  return defaultValue;
}

function parseHexstarRecord(
  record: Record<string, unknown>,
  meta: {
    seq?: number;
    runId?: string;
    battery?: Record<string, unknown>;
    rawLine: string;
    groundRxMs: number;
    clockOffsetMs: number;
    fallbackSeq: number;
  },
): ParseResult {
  const lat = pickNumber(record, ['latitude', 'lat'], 0);
  const lon = pickNumber(record, ['longitude', 'lon'], 0);
  const hasFix = Math.abs(lat) > 0.001 || Math.abs(lon) > 0.001;

  const temp = pickNumber(record, ['temperature', 'tempDhtC', 'temp']);
  const pressure = pickNumber(record, ['pressure', 'pressureHpa', 'p']);
  const altitude = pickNumber(record, ['altitude', 'gpsAltM', 'alt'], 0);
  const humidity = pickNumber(record, ['humidity', 'rhPercent', 'rh']);
  const vbat = pickNumber(
    meta.battery ?? {},
    ['voltage'],
    pickNumber(record, ['batteryVoltage', 'vbatV', 'vbat']),
  );
  const batteryPercentRaw = pickNullableNumber(
    meta.battery ?? {},
    ['percentOfNominal'],
    pickNullableNumber(record, ['batteryPercent'], null),
  );
  const captureAllowed =
    typeof meta.battery?.captureAllowed === 'boolean'
      ? meta.battery.captureAllowed
      : undefined;

  const timeMs = pickNumber(record, ['time', 'cansatMs', 'ms'], meta.groundRxMs);
  const seq = Number.isFinite(meta.seq) ? Math.trunc(meta.seq!) : meta.fallbackSeq;

  const packet: RawTelemetryPacket = {
    seq,
    cansatMs: timeMs + meta.clockOffsetMs,
    groundRxMs: meta.groundRxMs,
    tempDhtC: temp,
    rhPercent: humidity,
    pressureHpa: pressure,
    tempBmpC: temp,
    lat,
    lon,
    gpsAltM: altitude,
    gpsSats: hasFix ? 8 : 0,
    gpsHdop: hasFix ? 1.1 : 99,
    axG: pickNumber(record, ['ax', 'axG'], 0),
    ayG: pickNumber(record, ['ay', 'ayG'], 0),
    azG: pickNumber(record, ['az', 'azG'], 0),
    gxDps: pickNumber(record, ['gx', 'gxDps'], 0),
    gyDps: pickNumber(record, ['gy', 'gyDps'], 0),
    gzDps: pickNumber(record, ['gz', 'gzDps'], 0),
    vbatV: vbat,
    v5RailV: vbat,
    rssiDbm: pickNullableNumber(record, ['rssi', 'rssiDbm'], null),
    snrDb: pickNullableNumber(record, ['snr', 'snrDb'], null),
    camState: normalizeCamState(record.camState ?? 'IDLE'),
    camTransferPct: pickNumber(record, ['camTransferPct'], 0),
    onboardAltitudeM: altitude,
    batteryPercent: batteryPercentRaw ?? undefined,
    captureAllowed,
    runId: meta.runId,
    sourceFormat: 'hexstar-api',
    rawLine: typeof record.raw === 'string' ? record.raw : meta.rawLine,
  };

  const rangeErr = validatePacketRanges(packet);
  if (rangeErr) {
    return { ok: false, kind: 'parse-error', reason: rangeErr };
  }
  return { ok: true, packet, checksumVerified: false };
}

function parseFlatJsonObject(
  obj: Record<string, unknown>,
  trimmed: string,
  groundRxMs: number,
  clockOffsetMs: number,
  fallbackSeq: number,
): ParseResult {
  // Support direct Hexstar record shape (has temperature + humidity + pressure + batteryVoltage)
  if (
    'temperature' in obj &&
    'humidity' in obj &&
    ('batteryVoltage' in obj || 'altitude' in obj)
  ) {
    return parseHexstarRecord(obj, {
      seq: typeof obj.seq === 'number' ? obj.seq : undefined,
      runId: typeof obj.run === 'string' ? obj.run : undefined,
      rawLine: trimmed,
      groundRxMs,
      clockOffsetMs,
      fallbackSeq,
    });
  }

  const tempDht = pickNumber(obj, ['tempDhtC', 't_dht', 'dht_temp', 'temp', 'temperature']);
  const packet: RawTelemetryPacket = {
    seq: Math.trunc(pickNumber(obj, ['seq', 'packet_id', 'id'], fallbackSeq)),
    cansatMs: pickNumber(obj, ['cansatMs', 'cansat_ms', 'ms', 't_ms', 'time']) + clockOffsetMs,
    groundRxMs,
    tempDhtC: tempDht,
    rhPercent: pickNumber(obj, ['rhPercent', 'rh', 'humidity']),
    pressureHpa: pickNumber(obj, ['pressureHpa', 'p_hpa', 'pressure', 'p']),
    tempBmpC: pickNumber(obj, ['tempBmpC', 't_bmp', 'bmp_temp'], tempDht),
    lat: pickNumber(obj, ['lat', 'latitude']),
    lon: pickNumber(obj, ['lon', 'lng', 'longitude']),
    gpsAltM: pickNumber(obj, ['gpsAltM', 'gps_alt', 'alt_gps', 'altitude'], 0),
    gpsSats: Math.trunc(pickNumber(obj, ['gpsSats', 'sats'], 8)),
    gpsHdop: pickNumber(obj, ['gpsHdop', 'hdop'], 1.1),
    axG: pickNumber(obj, ['axG', 'ax']),
    ayG: pickNumber(obj, ['ayG', 'ay']),
    azG: pickNumber(obj, ['azG', 'az']),
    gxDps: pickNumber(obj, ['gxDps', 'gx'], 0),
    gyDps: pickNumber(obj, ['gyDps', 'gy'], 0),
    gzDps: pickNumber(obj, ['gzDps', 'gz'], 0),
    vbatV: pickNumber(obj, ['vbatV', 'vbat', 'battery_v', 'batteryVoltage']),
    v5RailV: pickNumber(obj, ['v5RailV', 'v5_rail', 'v5'], 5.01),
    rssiDbm: pickNullableNumber(obj, ['rssiDbm', 'rssi'], -75),
    snrDb: pickNullableNumber(obj, ['snrDb', 'snr'], 8),
    camState: normalizeCamState(obj.camState ?? obj.cam_state ?? obj.cam),
    camTransferPct: pickNumber(obj, ['camTransferPct', 'cam_pct'], 0),
    sourceFormat: 'json',
    rawLine: trimmed,
  };

  const rangeErr = validatePacketRanges(packet);
  if (rangeErr) {
    return { ok: false, kind: 'parse-error', reason: rangeErr };
  }
  return { ok: true, packet, checksumVerified: false };
}

export function parseTelemetryPayload(
  input: string,
  groundRxMs = Date.now(),
  clockOffsetMs = 0,
  fallbackSeq = 1,
): PayloadParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      packets: [],
      errors: [{ kind: 'parse-error', reason: 'Empty telemetry line' }],
      checksumVerified: false,
    };
  }

  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        packets: [],
        errors: [{ kind: 'parse-error', reason: 'Invalid JSON payload' }],
        checksumVerified: false,
      };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        packets: [],
        errors: [{ kind: 'parse-error', reason: 'JSON payload must be an object' }],
        checksumVerified: false,
      };
    }

    const obj = parsed as Record<string, unknown>;
    const runId = typeof obj.run === 'string' ? obj.run : undefined;

    // Hexstar Live API Envelope: { run, seq, events: [ { type: "telemetry", record, battery, seq }, ... ] }
    if (Array.isArray(obj.events)) {
      const packets: RawTelemetryPacket[] = [];
      const errors: Array<{ kind: 'parse-error' | 'crc-error'; reason: string }> = [];
      let nextFallback = fallbackSeq;

      for (const rawEvent of obj.events) {
        if (!rawEvent || typeof rawEvent !== 'object') continue;
        const ev = rawEvent as Record<string, unknown>;
        if (ev.type !== 'telemetry' || !ev.record || typeof ev.record !== 'object') {
          continue;
        }
        const evSeq =
          typeof ev.seq === 'number'
            ? ev.seq
            : typeof obj.seq === 'number'
              ? obj.seq
              : undefined;
        const battery =
          ev.battery && typeof ev.battery === 'object'
            ? (ev.battery as Record<string, unknown>)
            : undefined;
        const res = parseHexstarRecord(ev.record as Record<string, unknown>, {
          seq: evSeq,
          runId,
          battery,
          rawLine: JSON.stringify(ev),
          groundRxMs,
          clockOffsetMs,
          fallbackSeq: nextFallback,
        });
        if (res.ok) {
          packets.push(res.packet);
          nextFallback = res.packet.seq + 1;
        } else {
          errors.push({ kind: res.kind, reason: res.reason });
        }
      }

      return { packets, errors, checksumVerified: false, runId };
    }

    // Single Hexstar event object { type: "telemetry", record, battery, seq }
    if (obj.type === 'telemetry' && obj.record && typeof obj.record === 'object') {
      const res = parseHexstarRecord(obj.record as Record<string, unknown>, {
        seq: typeof obj.seq === 'number' ? obj.seq : undefined,
        runId,
        battery:
          obj.battery && typeof obj.battery === 'object'
            ? (obj.battery as Record<string, unknown>)
            : undefined,
        rawLine: trimmed,
        groundRxMs,
        clockOffsetMs,
        fallbackSeq,
      });
      return res.ok
        ? { packets: [res.packet], errors: [], checksumVerified: false, runId }
        : { packets: [], errors: [{ kind: res.kind, reason: res.reason }], checksumVerified: false, runId };
    }

    const flatRes = parseFlatJsonObject(obj, trimmed, groundRxMs, clockOffsetMs, fallbackSeq);
    return flatRes.ok
      ? { packets: [flatRes.packet], errors: [], checksumVerified: flatRes.checksumVerified, runId }
      : { packets: [], errors: [{ kind: flatRes.kind, reason: flatRes.reason }], checksumVerified: false, runId };
  }

  const csvRes = parseCsvTelemetry(trimmed, groundRxMs, clockOffsetMs, fallbackSeq);
  return csvRes.ok
    ? { packets: [csvRes.packet], errors: [], checksumVerified: csvRes.checksumVerified }
    : { packets: [], errors: [{ kind: csvRes.kind, reason: csvRes.reason }], checksumVerified: false };
}

export function parseTelemetryLine(
  line: string,
  groundRxMs = Date.now(),
  clockOffsetMs = 0,
  fallbackSeq = 1,
): ParseResult {
  const res = parseTelemetryPayload(line, groundRxMs, clockOffsetMs, fallbackSeq);
  if (res.packets.length > 0) {
    return {
      ok: true,
      packet: res.packets[0],
      checksumVerified: res.checksumVerified,
    };
  }
  const err = res.errors[0] ?? { kind: 'parse-error' as const, reason: 'No telemetry records found' };
  return { ok: false, kind: err.kind, reason: err.reason };
}

export function formatTelemetryCsvLine(
  packet: RawTelemetryPacket,
  includeChecksum = true,
): string {
  const body = [
    'AST',
    packet.seq,
    Math.round(packet.cansatMs),
    packet.tempDhtC.toFixed(2),
    packet.rhPercent.toFixed(1),
    packet.pressureHpa.toFixed(2),
    packet.tempBmpC.toFixed(2),
    packet.lat.toFixed(6),
    packet.lon.toFixed(6),
    packet.gpsAltM.toFixed(1),
    packet.gpsSats,
    packet.axG.toFixed(3),
    packet.ayG.toFixed(3),
    packet.azG.toFixed(3),
    packet.gxDps.toFixed(1),
    packet.gyDps.toFixed(1),
    packet.gzDps.toFixed(1),
    packet.vbatV.toFixed(2),
    packet.rssiDbm === null ? '' : packet.rssiDbm.toFixed(0),
    packet.snrDb === null ? '' : packet.snrDb.toFixed(1),
    packet.camState,
    Math.round(packet.camTransferPct),
  ].join(',');

  if (!includeChecksum) return body;
  return `${body}*${computeXorChecksumHex(body)}`;
}
