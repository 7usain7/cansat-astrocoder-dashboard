import type { CameraState, RawTelemetryPacket } from './types';

export type ParseResult =
  | { ok: true; packet: RawTelemetryPacket; checksumVerified: boolean }
  | { ok: false; kind: 'parse-error' | 'crc-error'; reason: string };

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
    ['rssiDbm', p.rssiDbm],
    ['snrDb', p.snrDb],
  ];

  for (const [label, val] of numerics) {
    if (!Number.isFinite(val)) return `Non-finite field ${label}`;
  }
  if (p.seq < 0) return 'Negative sequence number';
  if (p.tempDhtC < -40 || p.tempDhtC > 85) return 'DHT11 temp out of range';
  if (p.tempBmpC < -40 || p.tempBmpC > 85) return 'BMP180 temp out of range';
  if (p.rhPercent < 0 || p.rhPercent > 100) return 'RH% out of range [0..100]';
  if (p.pressureHpa < 300 || p.pressureHpa > 1150) return 'Pressure out of range';
  if (p.lat < -90 || p.lat > 90 || p.lon < -180 || p.lon > 180) {
    return 'GPS coordinates out of bounds';
  }
  if (p.vbatV < 0 || p.vbatV > 20) return 'Battery voltage out of bounds';
  return null;
}

function parseCsvTelemetry(
  trimmed: string,
  groundRxMs: number,
  clockOffsetMs: number,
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
  if (cols[0] !== 'AST' || cols.length < 21) {
    return {
      ok: false,
      kind: 'parse-error',
      reason: `Expected AST CSV with >=21 columns, got ${cols.length}`,
    };
  }

  const num = (idx: number, fallback?: number): number => {
    if (cols[idx] === undefined || cols[idx] === '') {
      return fallback !== undefined ? fallback : Number.NaN;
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
    rssiDbm: num(18),
    snrDb: num(19),
    camState: normalizeCamState(cols[20]),
    camTransferPct: num(21, 0),
    gpsHdop: num(22, 1.1),
    v5RailV: num(23, 5.01),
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

function parseJsonTelemetry(
  trimmed: string,
  groundRxMs: number,
  clockOffsetMs: number,
): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, kind: 'parse-error', reason: 'Invalid JSON payload' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, kind: 'parse-error', reason: 'JSON payload must be an object' };
  }
  const obj = parsed as Record<string, unknown>;

  const packet: RawTelemetryPacket = {
    seq: Math.trunc(pickNumber(obj, ['seq', 'packet_id', 'id'])),
    cansatMs: pickNumber(obj, ['cansatMs', 'cansat_ms', 'ms', 't_ms']) + clockOffsetMs,
    groundRxMs,
    tempDhtC: pickNumber(obj, ['tempDhtC', 't_dht', 'dht_temp', 'temp']),
    rhPercent: pickNumber(obj, ['rhPercent', 'rh', 'humidity']),
    pressureHpa: pickNumber(obj, ['pressureHpa', 'p_hpa', 'pressure', 'p']),
    tempBmpC: pickNumber(obj, ['tempBmpC', 't_bmp', 'bmp_temp']),
    lat: pickNumber(obj, ['lat', 'latitude']),
    lon: pickNumber(obj, ['lon', 'lng', 'longitude']),
    gpsAltM: pickNumber(obj, ['gpsAltM', 'gps_alt', 'alt_gps'], 0),
    gpsSats: Math.trunc(pickNumber(obj, ['gpsSats', 'sats'], 8)),
    gpsHdop: pickNumber(obj, ['gpsHdop', 'hdop'], 1.1),
    axG: pickNumber(obj, ['axG', 'ax']),
    ayG: pickNumber(obj, ['ayG', 'ay']),
    azG: pickNumber(obj, ['azG', 'az']),
    gxDps: pickNumber(obj, ['gxDps', 'gx'], 0),
    gyDps: pickNumber(obj, ['gyDps', 'gy'], 0),
    gzDps: pickNumber(obj, ['gzDps', 'gz'], 0),
    vbatV: pickNumber(obj, ['vbatV', 'vbat', 'battery_v']),
    v5RailV: pickNumber(obj, ['v5RailV', 'v5_rail', 'v5'], 5.01),
    rssiDbm: pickNumber(obj, ['rssiDbm', 'rssi'], -75),
    snrDb: pickNumber(obj, ['snrDb', 'snr'], 8),
    camState: normalizeCamState(obj.camState ?? obj.cam_state ?? obj.cam),
    camTransferPct: pickNumber(obj, ['camTransferPct', 'cam_pct'], 0),
    rawLine: trimmed,
  };

  const rangeErr = validatePacketRanges(packet);
  if (rangeErr) {
    return { ok: false, kind: 'parse-error', reason: rangeErr };
  }
  return { ok: true, packet, checksumVerified: false };
}

export function parseTelemetryLine(
  line: string,
  groundRxMs = Date.now(),
  clockOffsetMs = 0,
): ParseResult {
  const trimmed = line.trim();
  if (!trimmed) {
    return { ok: false, kind: 'parse-error', reason: 'Empty telemetry line' };
  }
  if (trimmed.startsWith('{')) {
    return parseJsonTelemetry(trimmed, groundRxMs, clockOffsetMs);
  }
  return parseCsvTelemetry(trimmed, groundRxMs, clockOffsetMs);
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
    packet.rssiDbm.toFixed(0),
    packet.snrDb.toFixed(1),
    packet.camState,
    Math.round(packet.camTransferPct),
  ].join(',');

  if (!includeChecksum) return body;
  return `${body}*${computeXorChecksumHex(body)}`;
}
