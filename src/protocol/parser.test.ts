import { describe, expect, it } from 'vitest';
import {
  computeXorChecksumHex,
  formatTelemetryCsvLine,
  parseTelemetryLine,
  parseTelemetryPayload,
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

  it('parses real Hexstar Live API JSON envelope with nullable rssi/snr and battery metadata', () => {
    const envelope = JSON.stringify({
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
            batteryPercent: 92,
            raw: '23.50,1012.85,3.92,0.00,0.00,0.00,0.00,0.00,0.00,0.000000,0.000000,49.00,4.59',
          },
          battery: {
            voltage: 4.59,
            percentOfNominal: 91.8,
            captureAllowed: true,
          },
          telemetryCount: 14,
          seq: 1675,
        },
      ],
    });

    const res = parseTelemetryPayload(envelope, 1796575758000, 0, 1);
    expect(res.errors).toHaveLength(0);
    expect(res.runId).toBe('6717eb73');
    expect(res.packets).toHaveLength(1);
    const pkt = res.packets[0];
    expect(pkt.seq).toBe(1675);
    expect(pkt.tempDhtC).toBeCloseTo(23.5, 2);
    expect(pkt.pressureHpa).toBeCloseTo(1012.85, 2);
    expect(pkt.onboardAltitudeM).toBeCloseTo(3.92, 2);
    expect(pkt.vbatV).toBeCloseTo(4.59, 2);
    expect(pkt.batteryPercent).toBeCloseTo(91.8, 1);
    expect(pkt.captureAllowed).toBe(true);
    expect(pkt.rssiDbm).toBeNull();
    expect(pkt.snrDb).toBeNull();
    expect(pkt.sourceFormat).toBe('hexstar-api');
  });

  it('parses raw 13-column Hexstar CSV line verbatim', () => {
    const raw13 = '23.50,1012.85,3.92,0.00,0.00,0.00,0.00,0.00,0.00,0.000000,0.000000,49.00,4.59';
    const parsed = parseTelemetryLine(raw13, 1796575758000, 0, 88);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.packet.seq).toBe(88);
      expect(parsed.packet.pressureHpa).toBeCloseTo(1012.85, 2);
      expect(parsed.packet.rhPercent).toBeCloseTo(49.0, 1);
      expect(parsed.packet.vbatV).toBeCloseTo(4.59, 2);
      expect(parsed.packet.rssiDbm).toBeNull();
      expect(parsed.packet.sourceFormat).toBe('hexstar-csv');
    }
  });
});
