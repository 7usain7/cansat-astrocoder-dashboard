import { calcHaversineDistanceM, GROUND_STATION_COORDS } from '../physics/atmosphere';

export interface AreaObservation {
  station: 'OBBI';
  observedAt: string;
  temperatureC: number;
  relativeHumidityPct: number;
}

const HALF_HOUR = 30 * 60_000;
const stationDistanceM = calcHaversineDistanceM(
  GROUND_STATION_COORDS.lat, GROUND_STATION_COORDS.lon, 26.2708, 50.6336,
);
export const stationDistanceKm = (stationDistanceM / 1000).toFixed(1);

export function stationArchiveUrl(time: number): string {
  const utcMinute = (ms: number) => new Date(ms).toISOString().slice(0, 16) + 'Z';
  const query = new URLSearchParams({
    network: 'BH__ASOS', station: 'OBBI', sts: utcMinute(time - HALF_HOUR),
    ets: utcMinute(time + 60_000), tz: 'Etc/UTC', format: 'onlycomma', latlon: 'no', missing: 'M',
  });
  query.append('data', 'tmpc');
  query.append('data', 'relh');
  return 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?' + query;
}

// IEM archive verified through 08:09 UTC. OBBI reported 19 °C with a 12 °C dew point.
const savedObservation: AreaObservation = {
  station: 'OBBI', observedAt: '2026-12-12T08:00:00.000Z', temperatureC: 19, relativeHumidityPct: 63.85,
};

export function savedAreaObservation(time: number): AreaObservation | undefined {
  if (time >= Date.parse(savedObservation.observedAt) && time < Date.parse('2026-12-12T08:10:00Z')) {
    return savedObservation;
  }
}

export function matchesRecording(value: unknown, startTime: number): value is AreaObservation {
  if (!value || typeof value !== 'object') return false;
  const reading = value as Partial<AreaObservation>;
  const age = startTime - Date.parse(reading.observedAt ?? '');
  return reading.station === 'OBBI' && age >= 0 && age <= HALF_HOUR &&
    Number.isFinite(reading.temperatureC) && typeof reading.relativeHumidityPct === 'number' &&
    reading.relativeHumidityPct >= 0 && reading.relativeHumidityPct <= 100;
}

export function matchAreaObservation(csv: string, time: number): AreaObservation | undefined {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const fields = header.trim().split(',');
  const station = fields.indexOf('station'), valid = fields.indexOf('valid');
  const temp = fields.indexOf('tmpc'), humidity = fields.indexOf('relh');
  if ([station, valid, temp, humidity].includes(-1)) throw new Error('Unrecognized station archive response');
  let latestTime = -Infinity;
  let latest: AreaObservation | undefined;
  for (const row of rows) {
    const cells = row.split(',').map(cell => cell.trim());
    if (cells[station] !== 'OBBI' || !cells[temp] || !cells[humidity]) continue;
    const timestamp = Date.parse(cells[valid].replace(' ', 'T') + 'Z');
    const temperatureC = Number(cells[temp]), relativeHumidityPct = Number(cells[humidity]);
    if (!Number.isFinite(timestamp) || timestamp <= latestTime) continue;
    const reading: AreaObservation = { station: 'OBBI', observedAt: new Date(timestamp).toISOString(), temperatureC, relativeHumidityPct };
    if (!matchesRecording(reading, time)) continue;
    latestTime = timestamp;
    latest = reading;
  }
  return latest;
}

export async function fetchAreaObservation(time: number): Promise<AreaObservation | undefined> {
  const response = await fetch(stationArchiveUrl(time), { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Station archive returned HTTP ${response.status}`);
  return matchAreaObservation(await response.text(), time);
}
