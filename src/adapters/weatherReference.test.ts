import { describe, expect, it } from 'vitest';
import { latestEra5Day, latestPowerDay, weatherUrl } from './weatherReference';

describe('daily weather references', () => {
  it('uses all 24 distinct ERA5 hours and skips a day with missing surface pressure', () => {
    const time = ['2026-12-05', '2026-12-06', '2026-12-07'].flatMap(date =>
      Array.from({ length: 24 }, (_, i) => `${date}T${String(i).padStart(2, '0')}:00`));
    const hours = {
      time,
      temperature_2m: time.map((_, i) => i),
      relative_humidity_2m: time.map(() => 60),
      surface_pressure: time.map((_, i) => i === 70 ? null : 1010),
      wind_speed_10m: time.map(() => 2),
      wind_direction_10m: time.map((_, i) => i % 2 ? 350 : 10),
    };
    const day = latestEra5Day(hours);
    expect(day.date).toBe('2026-12-06');
    expect(day.surfaceTempC).toBe(35.5);
    expect(day.windDirDeg).toBeCloseTo(0);
    hours.time[25] = hours.time[24];
    expect(latestEra5Day(hours).date).toBe('2026-12-05');
  });

  it('uses the latest complete POWER daily record and converts kPa to hPa', () => {
    const data = {
      header: { fill_value: -999 }, parameters: { PS: { units: 'kPa' } },
      properties: { parameter: {
        T2M: { '20261205': 0, '20261206': 25, '20261207': 26 },
        RH2M: { '20261205': 60, '20261206': -999, '20261207': null },
        PS: { '20261205': 101.2, '20261206': 101.3, '20261207': 101.4 },
      } },
    };
    expect(latestPowerDay(data)).toEqual({
      date: '2026-12-05', surfaceTempC: 0, surfaceRhPercent: 60, surfacePressureHpa: 1012,
    });
    data.properties.parameter.PS['20261205'] = -999;
    expect(() => latestPowerDay(data)).toThrow('No complete UTC day');
  });

  it('requests explicit ERA5 and UTC NASA POWER for the ground station', () => {
    const era5 = new URL(weatherUrl('era5', '2026-12-01', '2026-12-10'));
    const power = new URL(weatherUrl('power', '2026-12-01', '2026-12-10'));
    expect(era5.searchParams.get('models')).toBe('era5');
    expect(era5.searchParams.get('latitude')).toBe(power.searchParams.get('latitude'));
    expect(power.searchParams.get('time-standard')).toBe('UTC');
    expect(power.searchParams.get('end')).toBe('20261210');
  });
});
