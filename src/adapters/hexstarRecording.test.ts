import { describe, expect, it } from 'vitest';
import { parseImportedTelemetryLines } from './FileImportAdapter';
import { buildRecordingCsv, readHexstarFolder } from './hexstarRecording';
import { parseTelemetryLine } from '../protocol/parser';

const header = 'time,temperature,humidity,pressure,altitude,ax,ay,az,gx,gy,gz,latitude,longitude,batteryVoltage,batteryPercent,rssi,snr';
const diagnostic = '2026-12-12T08:01:42.740Z,0,,2.35,30355.89,0,0,0,0,0,0,0,0,4.87,97,,';
const complete = '2026-12-12T08:01:43.727Z,23,60,1015,5,0,0,1,0,0,0,26.18,50.56,4.84,97,-85,8';

function file(path: string, text: string) {
  return Object.assign(new File([text], path.split('/').at(-1)!), { text: async () => text, webkitRelativePath: path });
}

describe('Hexstar session exports', () => {
  it('reads the folder manifest and keeps incomplete rows alongside validated timestamped packets', async () => {
    const csv = [header, diagnostic, complete].join('\r\n');
    const parsed = await readHexstarFolder([
      file('outer/HS-test/session.json', '{"session":{"code":"HS-test","port":"CH340 USB serial"},"images":[]}'),
      file('outer/HS-test/telemetry.csv', '\uFEFF' + csv),
    ]);
    expect(parsed.recording).toMatchObject({ code: 'HS-test', port: 'CH340 USB serial', validRows: 1, missingHumidity: 1, invalidPressure: 1 });
    expect(parsed.recording?.rows).toHaveLength(2);
    expect(parsed.rejectedCount).toBe(1);
    expect(buildRecordingCsv(parsed.recording!)).toBe(csv);
    const time = Date.parse('2026-12-12T08:01:43.727Z');
    expect(parsed.receivedAt).toEqual([time]);
    expect(parseTelemetryLine(parsed.lines[0], time, 100)).toMatchObject({
      ok: true, packet: { cansatMs: time + 100, groundRxMs: time, tempDhtC: 23, batteryPercent: 97, rssiDbm: -85 },
    });
    expect(parseImportedTelemetryLines(JSON.stringify({ recording: parsed.recording })).recording).toEqual(parsed.recording);
  });

  it('retains every diagnostic row with no invented humidity or validated flight samples', () => {
    const parsed = parseImportedTelemetryLines([header, diagnostic, diagnostic].join('\n'));
    expect(parsed.lines).toEqual([]);
    expect(parsed.recording?.rows[0]).toEqual(diagnostic.split(','));
    expect(parsed.recording?.missingHumidity).toBe(2);
  });

  it('rejects ambiguous folders before loading a different mission', async () => {
    await expect(readHexstarFolder([file('a/telemetry.csv', ''), file('b/telemetry.csv', '')])).rejects.toThrow('one session');
    await expect(readHexstarFolder([file('a/session.json', '{}')])).rejects.toThrow('no telemetry.csv');
  });
});
