import { describe, expect, it } from 'vitest';
import {
  computeXorChecksumHex,
  formatTelemetryCsvLine,
  parseTelemetryLine,
} from './parser';
import type { RawTelemetryPacket } from './types';

const SAMPLE_PACKET: RawTelemetryPacket = {
  seq: 42,
  cansatMs: 45200,
  groundRxMs: 1700000000000,
  tempDhtC: 21.8,
  rhPercent: 68.5,
  pressureHpa: 958.42,
  tempBmpC: 22.9,
  lat: 26.18924,
  lon: 50.56192,
  gpsAltM: 491.0,
  gpsSats: 9,
  gpsHdop: 1.1,
  axG: 0.032,
  ayG: -0.018,
  azG: 0.998,
  gxDps: 1.4,
  gyDps: -0.8,
  gzDps: 3.2,
  vbatV: 8.74,
  v5RailV: 5.01,
  rssiDbm: -78,
  snrDb: 8.5,
  camState: 'TX_WIFI',
  camTransferPct: 62,
};

describe('Telemetry Wire Protocol Parser', () => {
  it('round-trips AST CSV line with valid XOR checksum', () => {
    const csv = formatTelemetryCsvLine(SAMPLE_PACKET, true);
    const parsed = parseTelemetryLine(csv, 1700000000500, 0);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.checksumVerified).toBe(true);
      expect(parsed.packet.seq).toBe(42);
      expect(parsed.packet.tempDhtC).toBeCloseTo(21.8, 2);
      expect(parsed.packet.camState).toBe('TX_WIFI');
      expect(parsed.packet.camTransferPct).toBe(62);
    }
  });

  it('rejects corrupted XOR checksum', () => {
    const body = formatTelemetryCsvLine(SAMPLE_PACKET, false);
    const badLine = `${body}*FF`;
    const parsed = parseTelemetryLine(badLine);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.kind).toBe('crc-error');
    }
  });

  it('parses JSON telemetry payloads with shorthand keys and clock offset', () => {
    const json = JSON.stringify({
      seq: 7,
      ms: 5000,
      t_dht: 24.2,
      rh: 72,
      p: 1014.5,
      t_bmp: 25.1,
      lat: 26.1885,
      lon: 50.5628,
      ax: 0.01,
      ay: 0.02,
      az: 0.99,
      vbat: 8.85,
      rssi: -65,
      snr: 9.2,
      cam: 'SAVED_SD',
    });
    const parsed = parseTelemetryLine(json, 1000, 250);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.packet.seq).toBe(7);
      expect(parsed.packet.cansatMs).toBe(5250);
      expect(parsed.packet.camState).toBe('SAVED_SD');
    }
  });

  it('rejects out-of-range humidity and malformed strings', () => {
    const badBody = 'AST,1,1000,22.0,145.0,1015,23,26.18,50.56,2,8,0,0,1,0,0,0,8.8,-65,9,IDLE,0';
    const res = parseTelemetryLine(`${badBody}*${computeXorChecksumHex(badBody)}`);
    expect(res.ok).toBe(false);
    expect(parseTelemetryLine('GARBAGE_LINE').ok).toBe(false);
  });
});
