import { calcCameraFootprintM } from '../physics/atmosphere';
import { matchesRecording } from './areaWeather';
import { buildRecordingCsv, parseHexstarCsv, readRecordingText, type TelemetryImport } from './hexstarRecording';
import {
  formatTelemetryCsvLine,
  parseTelemetryLine,
  parseTelemetryPayload,
} from '../protocol/parser';
import type {
  CameraFrame,
  DerivedTelemetrySample,
  Era5ReferenceProfile,
  RawTelemetryPacket,
} from '../protocol/types';

export function parseImportedTelemetryLines(
  text: string,
  clockOffsetMs = 0,
): TelemetryImport {
  const trimmed = text.trim();
  if (!trimmed) return { lines: [], rejectedCount: 0, hexstarCount: 0 };

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && 'recording' in parsed && parsed.recording) {
        const saved = parsed.recording;
        if (typeof saved === 'object' && 'columns' in saved && Array.isArray(saved.columns) &&
          'rows' in saved && Array.isArray(saved.rows) &&
          saved.columns.every(c => typeof c === 'string') &&
          saved.rows.every(row => Array.isArray(row) && row.every(c => typeof c === 'string'))) {
          const code = 'code' in saved && typeof saved.code === 'string' ? saved.code : undefined;
          const port = 'port' in saved && typeof saved.port === 'string' ? saved.port : undefined;
          const result = readRecordingText(buildRecordingCsv({ columns: saved.columns, rows: saved.rows }), { code, port });
          if (result.recording?.startTimeMs !== undefined && !result.recording.areaWeather &&
              'areaWeather' in saved && matchesRecording(saved.areaWeather, result.recording.startTimeMs)) {
            result.recording.areaWeather = saved.areaWeather;
          }
          return result;
        }
      }
      const items: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { samples?: unknown }).samples)
          ? ((parsed as { samples: unknown[] }).samples)
          : [parsed];
      const lines: string[] = [];
      let rejectedCount = 0;
      let hexstarCount = 0;
      let fallbackSeq = 1;

      for (const item of items) {
        const serialized = JSON.stringify(item);
        const res = parseTelemetryPayload(serialized, Date.now(), clockOffsetMs, fallbackSeq);
        if (res.packets.length > 0) {
          const hasHexstar = res.packets.some(
            (p) => p.sourceFormat === 'hexstar-api' || p.sourceFormat === 'hexstar-csv',
          );
          if (hasHexstar) {
            hexstarCount += res.packets.length;
            lines.push(serialized);
          } else {
            for (const pkt of res.packets) {
              lines.push(formatTelemetryCsvLine(pkt, false));
            }
          }
          fallbackSeq = res.packets[res.packets.length - 1].seq + 1;
        }
        rejectedCount += res.errors.length;
      }
      return { lines, rejectedCount, hexstarCount };
    } catch {
      // Could be newline-delimited JSON (.jsonl) — fall through to row-by-row parser
    }
  }

  const rawRows = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (rawRows.length === 0) return { lines: [], rejectedCount: 0, hexstarCount: 0 };
  const recording = parseHexstarCsv(rawRows);
  if (recording) return recording;

  // Handle exported AstroCoder CSV table with header row
  if (rawRows[0].toLowerCase().startsWith('seq,')) {
    const headers = rawRows[0].split(',').map((h) => h.trim());
    const idx = (name: string) => headers.indexOf(name);
    const lines: string[] = [];
    let rejectedCount = 0;

    for (let r = 1; r < rawRows.length; r += 1) {
      const cols = rawRows[r].split(',');
      if (cols.length < 15) {
        rejectedCount += 1;
        continue;
      }
      const getNum = (colName: string, fallback = 0) => {
        const i = idx(colName);
        if (i === -1 || cols[i] === undefined || cols[i] === '') return fallback;
        return Number(cols[i]);
      };
      const getNullableNum = (colName: string): number | null => {
        const i = idx(colName);
        if (i === -1 || cols[i] === undefined || cols[i].trim() === '') return null;
        return Number(cols[i]);
      };
      const pkt: RawTelemetryPacket = {
        seq: getNum('seq', r),
        cansatMs: getNum('cansatMs', r * 500) + clockOffsetMs,
        groundRxMs: Date.now(),
        tempDhtC: getNum('tempDhtC', 22),
        rhPercent: getNum('rhPercent', 65),
        pressureHpa: getNum('pressureHpa', 1015),
        tempBmpC: getNum('tempBmpC', 23),
        lat: getNum('lat', 26.1885),
        lon: getNum('lon', 50.5628),
        gpsAltM: getNum('gpsAltM', 0),
        gpsSats: getNum('gpsSats', 8),
        gpsHdop: getNum('gpsHdop', 1.1),
        axG: getNum('axG', 0),
        ayG: getNum('ayG', 0),
        azG: getNum('azG', 1),
        gxDps: getNum('gxDps', 0),
        gyDps: getNum('gyDps', 0),
        gzDps: getNum('gzDps', 0),
        vbatV: getNum('vbatV', 8.5),
        v5RailV: getNum('v5RailV', 5.0),
        rssiDbm: getNullableNum('rssiDbm'),
        snrDb: getNullableNum('snrDb'),
        camState: (cols[idx('camState')] as RawTelemetryPacket['camState']) || 'IDLE',
        camTransferPct: getNum('camTransferPct', 0),
      };
      const formatted = formatTelemetryCsvLine(pkt, false);
      const verified = parseTelemetryLine(formatted, Date.now(), 0);
      if (verified.ok) {
        lines.push(formatted);
      } else {
        rejectedCount += 1;
      }
    }
    return { lines, rejectedCount, hexstarCount: 0 };
  }

  // Raw AST,..., 13-col Hexstar CSV, or newline-delimited JSON (.jsonl)
  const lines: string[] = [];
  let rejectedCount = 0;
  let hexstarCount = 0;
  let fallbackSeq = 1;

  for (const row of rawRows) {
    const res = parseTelemetryPayload(row, Date.now(), clockOffsetMs, fallbackSeq);
    if (res.packets.length > 0) {
      lines.push(row.trim());
      fallbackSeq = res.packets[res.packets.length - 1].seq + 1;
      if (res.packets.some((p) => p.sourceFormat === 'hexstar-api' || p.sourceFormat === 'hexstar-csv')) {
        hexstarCount += res.packets.length;
      }
    } else if (res.errors.length > 0) {
      rejectedCount += 1;
    }
  }
  return { lines, rejectedCount, hexstarCount };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export async function importMicroSdFrames(
  files: FileList | File[],
  samples: DerivedTelemetrySample[],
  clockOffsetMs = 0,
): Promise<CameraFrame[]> {
  const fileArr = Array.from(files);
  const frames: CameraFrame[] = [];
  const descentSamples = samples.filter((s) => s.phase === 'DESCENT');
  const pool = descentSamples.length > 0 ? descentSamples : samples;

  for (let i = 0; i < fileArr.length; i += 1) {
    const file = fileArr[i];
    const imageUrl = await readFileAsDataUrl(file);
    const msMatch = /(\d{3,})ms/i.exec(file.name);
    let matched: DerivedTelemetrySample | null = null;

    if (msMatch && samples.length > 0) {
      const targetMs = Number(msMatch[1]) + clockOffsetMs;
      matched = samples.reduce((best, cur) =>
        Math.abs(cur.cansatMs - targetMs) < Math.abs(best.cansatMs - targetMs) ? cur : best,
      );
    } else if (pool.length > 0) {
      const idx = Math.min(
        pool.length - 1,
        Math.round(((i + 1) / (fileArr.length + 1)) * (pool.length - 1)),
      );
      matched = pool[idx];
    }

    const altM = matched?.altitudeM ?? 0;
    const tiltDeg = matched?.nadirTiltDeg ?? 0;
    const footprint = calcCameraFootprintM(altM);

    frames.push({
      id: `sd-${Date.now()}-${i}`,
      label: file.name.replace(/\.[^.]+$/, ''),
      source: 'microsd',
      cansatMs: matched?.cansatMs ?? 0,
      missionTimeSec: matched?.missionTimeSec ?? 0,
      matchedSeq: matched?.seq ?? null,
      altitudeM: Number(altM.toFixed(1)),
      nadirTiltDeg: Number(tiltDeg.toFixed(1)),
      footprintWidthM: footprint.widthM,
      footprintHeightM: footprint.heightM,
      chunksReceived: 1,
      chunksTotal: 1,
      crcValid: true,
      assessable: tiltDeg <= 15,
      imageUrl,
      capturedAtIso: new Date(file.lastModified || Date.now()).toISOString(),
    });
  }

  return frames;
}

export function parseEra5BaselineText(text: string): Era5ReferenceProfile {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed) as Partial<Era5ReferenceProfile> & {
      tempC?: number;
      rhPercent?: number;
      pressureHpa?: number;
    };
    return {
      locationName: obj.locationName ?? 'Ras Sanad / Tubli Bay, Bahrain',
      timestampIso: obj.timestampIso ?? new Date().toISOString(),
      surfaceTempC: Number(obj.surfaceTempC ?? obj.tempC ?? 22.8),
      surfaceRhPercent: Number(obj.surfaceRhPercent ?? obj.rhPercent ?? 64),
      surfacePressureHpa: Number(obj.surfacePressureHpa ?? obj.pressureHpa ?? 1016.2),
      windSpeedMs: Number(obj.windSpeedMs ?? 4.2),
      windDirDeg: Number(obj.windDirDeg ?? 315),
      lapseRateCPerKm: Number(obj.lapseRateCPerKm ?? 6.5),
      sourceLabel: obj.sourceLabel ?? 'Imported ERA5 Baseline',
    };
  }

  const rows = trimmed.split(/\r?\n/).filter((r) => r.trim().length > 0);
  if (rows.length >= 2) {
    const cols = rows[1].split(',').map((s) => Number(s.trim()));
    return {
      locationName: 'Imported ERA5 Grid Point',
      timestampIso: new Date().toISOString(),
      surfaceTempC: Number.isFinite(cols[0]) ? cols[0] : 22.8,
      surfaceRhPercent: Number.isFinite(cols[1]) ? cols[1] : 64,
      surfacePressureHpa: Number.isFinite(cols[2]) ? cols[2] : 1016.2,
      windSpeedMs: Number.isFinite(cols[3]) ? cols[3] : 4.2,
      windDirDeg: Number.isFinite(cols[4]) ? cols[4] : 315,
      lapseRateCPerKm: Number.isFinite(cols[5]) ? cols[5] : 6.5,
      sourceLabel: 'Imported ERA5 CSV',
    };
  }

  throw new Error('Could not parse ERA5 JSON or CSV file');
}
