import { parseTelemetryLine, MIN_PRESSURE_HPA, MAX_PRESSURE_HPA } from '../protocol/parser';
import { savedAreaObservation, type AreaObservation } from './areaWeather';

export interface SessionInfo {
  code?: string;
  port?: string;
}

export interface HexstarRecording extends SessionInfo {
  simulatedBahrainBay?: boolean;
  columns: string[];
  rows: string[][];
  validRows: number;
  missingHumidity: number;
  invalidPressure: number;
  startTimeMs?: number;
  areaWeather?: AreaObservation;
}

export interface TelemetryImport {
  lines: string[];
  rejectedCount: number;
  hexstarCount: number;
  recording?: HexstarRecording;
  receivedAt?: number[];
}

export function buildRecordingCsv(recording: Pick<HexstarRecording, 'columns' | 'rows'>): string {
  return [recording.columns, ...recording.rows].map(cells => cells.map(cell =>
    /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell
  ).join(',')).join('\r\n');
}

// Hexstar exports a single row of numeric fields per timestamp, sometimes quoted.
function splitRow(line: string): string[] {
  if (!line.includes('"')) return line.split(',').map(cell => cell.trim());
  const fields: string[] = [];
  let quoted = false;
  let cell = '';
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      fields.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  fields.push(cell.trim());
  return fields;
}

export function parseHexstarCsv(rows: string[], info: SessionInfo = {}): TelemetryImport | null {
  const columns = splitRow(rows[0]);
  const required = ['time', 'temperature', 'pressure', 'humidity', 'batteryVoltage'];
  if (!required.every(name => columns.includes(name))) return null;
  if (new Set(columns).size !== columns.length) throw new Error('Duplicate Hexstar telemetry column names.');
  const recording: HexstarRecording = { ...info, columns, rows: [], validRows: 0, missingHumidity: 0, invalidPressure: 0 };
  const lines: string[] = [];
  const receivedAt: number[] = [];
  for (const row of rows.slice(1)) {
    const cells = splitRow(row);
    recording.rows.push(cells);
    const record = Object.fromEntries(columns.map((name, i) => [name, cells[i] || null]));
    const time = Date.parse(record.time ?? '');
    if (Number.isFinite(time) && (recording.startTimeMs === undefined || time < recording.startTimeMs)) {
      recording.startTimeMs = time;
    }
    if (record.humidity === null) recording.missingHumidity++;
    const pressure = Number(record.pressure);
    if (!Number.isFinite(pressure) || pressure < MIN_PRESSURE_HPA || pressure > MAX_PRESSURE_HPA) {
      recording.invalidPressure++;
    }
    if (cells.length !== columns.length || !Number.isFinite(time)) continue;
    const line = JSON.stringify({ ...record, time, seq: lines.length + 1, run: info.code });
    if (parseTelemetryLine(line, time).ok) {
      lines.push(line);
      receivedAt.push(time);
    }
  }
  recording.validRows = lines.length;
  const scenario = columns.indexOf('scenario');
  if (scenario >= 0 && recording.rows.length && recording.rows.every(row => row[scenario] === 'bahrain-bay-simulated')) {
    recording.simulatedBahrainBay = true;
    recording.code ??= 'Bahrain Bay · 12 Dec 2026';
  }
  if (recording.startTimeMs !== undefined) recording.areaWeather = savedAreaObservation(recording.startTimeMs);
  return { recording, lines, receivedAt, hexstarCount: lines.length, rejectedCount: recording.rows.length - lines.length };
}

export function readSessionInfo(text: string): SessionInfo {
  const session = JSON.parse(text)?.session;
  if (typeof session?.code !== 'string' || !session.code) {
    throw new Error('The selected session.json has no Hexstar session code.');
  }
  return { code: session.code, port: typeof session.port === 'string' ? session.port : undefined };
}

export async function readHexstarFolder(files: File[]): Promise<TelemetryImport> {
  const matches = files.filter(file => file.name.toLowerCase() === 'telemetry.csv');
  if (matches.length !== 1) {
    throw new Error(matches.length ? 'Select one session folder at a time.' : 'The folder contains no telemetry.csv.');
  }
  const csv = matches[0];
  const path = csv.webkitRelativePath;
  const parent = path.slice(0, path.lastIndexOf('/') + 1);
  const manifest = files.find(file => file.webkitRelativePath === parent + 'session.json');
  const info = manifest ? readSessionInfo(await manifest.text()) : { code: parent.split('/').at(-2) };
  return readRecordingText(await csv.text(), info);
}

export function readRecordingText(text: string, info: SessionInfo): TelemetryImport {
  const rows = text.trim().split(/\r?\n/).filter(row => row.trim());
  const result = rows.length ? parseHexstarCsv(rows, info) : null;
  if (!result?.recording?.rows.length) throw new Error('No Hexstar telemetry rows found in telemetry.csv.');
  return result;
}
