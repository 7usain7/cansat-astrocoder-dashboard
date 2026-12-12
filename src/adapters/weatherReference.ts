import { GROUND_STATION_COORDS } from '../physics/atmosphere.ts';
import type { Era5ReferenceProfile } from '../protocol/types';

export interface SurfaceDay {
  date: string;
  surfaceTempC: number;
  surfaceRhPercent: number;
  surfacePressureHpa: number;
}

export interface Era5Day extends SurfaceDay {
  windSpeedMs: number;
  windDirDeg: number;
}

export type WeatherSource = 'era5' | 'power';

export function weatherUrl(source: WeatherSource, start: string, end: string): string {
  const params = new URLSearchParams({
    latitude: String(GROUND_STATION_COORDS.lat),
    longitude: String(GROUND_STATION_COORDS.lon),
  });
  if (source === 'era5') {
    const archive = new URLSearchParams({
      start_date: start, end_date: end, models: 'era5', timezone: 'GMT',
      hourly: 'temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m',
      wind_speed_unit: 'ms', cell_selection: 'nearest', elevation: 'nan',
    });
    return `https://archive-api.open-meteo.com/v1/archive?${params}&${archive}`;
  }
  const power = new URLSearchParams({
    start: start.replaceAll('-', ''), end: end.replaceAll('-', ''), community: 'AG',
    parameters: 'T2M,RH2M,PS', 'time-standard': 'UTC', format: 'JSON',
  });
  return `https://power.larc.nasa.gov/api/temporal/daily/point?${params}&${power}`;
}

async function requestRecentWeather(source: WeatherSource) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const daysAgo = (n: number) => new Date(today.getTime() - n * 86_400_000).toISOString().slice(0, 10);
  const response = await fetch(weatherUrl(source, daysAgo(30), daysAgo(1)), {
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
  return response.json();
}

interface Era5Hourly {
  time: string[];
  temperature_2m: (number | null)[];
  relative_humidity_2m: (number | null)[];
  surface_pressure: (number | null)[];
  wind_speed_10m: (number | null)[];
  wind_direction_10m: (number | null)[];
}

export function latestEra5Day(hourly: Era5Hourly): Era5Day {
  for (let end = hourly.time.length - 1; end >= 23; end--) {
    if (!hourly.time[end].endsWith('T23:00')) continue;
    const date = hourly.time[end].slice(0, 10);
    const first = end - 23;
    let temperature = 0;
    let humidity = 0;
    let pressure = 0;
    let speed = 0;
    let east = 0;
    let north = 0;
    let hours = 0;
    for (let hour = 0; hour < 24; hour++) {
      const i = first + hour;
      const readings = [
        hourly.temperature_2m[i], hourly.relative_humidity_2m[i], hourly.surface_pressure[i],
        hourly.wind_speed_10m[i], hourly.wind_direction_10m[i],
      ];
      const expectedTime = `${date}T${String(hour).padStart(2, '0')}:00`;
      if (hourly.time[i] !== expectedTime || !readings.every((v): v is number => Number.isFinite(v))) break;
      const [tempC, rhPercent, pressureHpa, windSpeed, direction] = readings;
      temperature += tempC;
      humidity += rhPercent;
      pressure += pressureHpa;
      speed += windSpeed;
      // Average direction on the circle, weighted by each hourly wind speed.
      east += windSpeed * Math.sin(direction * Math.PI / 180);
      north += windSpeed * Math.cos(direction * Math.PI / 180);
      hours++;
    }
    if (hours === 24) {
      return {
        date, surfaceTempC: temperature / 24, surfaceRhPercent: humidity / 24, surfacePressureHpa: pressure / 24,
        windSpeedMs: speed / 24, windDirDeg: (Math.atan2(east, north) * 180 / Math.PI + 360) % 360,
      };
    }
  }
  throw new Error('No complete UTC day in the past 30 days');
}

interface PowerResponse {
  header: { fill_value: number };
  properties: { parameter: Record<'T2M' | 'RH2M' | 'PS', Record<string, number | null>> };
  parameters: { PS: { units: string } };
}

export function latestPowerDay(data: PowerResponse): SurfaceDay {
  const { T2M, RH2M, PS } = data.properties.parameter;
  if (data.parameters.PS.units !== 'kPa') throw new Error('Unexpected POWER surface pressure unit');
  for (const key of Object.keys(T2M).sort().reverse()) {
    if (!/^\d{8}$/.test(key)) continue;
    const readings = [T2M[key], RH2M[key], PS[key]];
    if (readings.every((v): v is number => Number.isFinite(v) && v !== data.header.fill_value)) {
      const [surfaceTempC, surfaceRhPercent, pressureKpa] = readings;
      return {
        date: `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6)}`,
        surfaceTempC, surfaceRhPercent, surfacePressureHpa: pressureKpa * 10,
      };
    }
  }
  throw new Error('No complete UTC day in the past 30 days');
}

export async function fetchLatestEra5(): Promise<Era5Day> {
  return latestEra5Day((await requestRecentWeather('era5')).hourly);
}

export async function fetchLatestPower(): Promise<SurfaceDay> {
  return latestPowerDay(await requestRecentWeather('power'));
}

export function dailyEra5Profile(day: Era5Day): Era5ReferenceProfile {
  return {
    locationName: 'Ras Sanad / Tubli Bay, Bahrain', timestampIso: `${day.date}T00:00:00Z`,
    sourceLabel: 'ECMWF ERA5 via Open-Meteo · UTC daily mean',
    surfaceTempC: day.surfaceTempC, surfaceRhPercent: day.surfaceRhPercent,
    surfacePressureHpa: day.surfacePressureHpa, windSpeedMs: day.windSpeedMs,
    windDirDeg: day.windDirDeg, lapseRateCPerKm: 6.5,
  };
}
