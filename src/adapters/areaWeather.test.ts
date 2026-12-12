import { describe, expect, it } from 'vitest';
import { matchAreaObservation, savedAreaObservation } from './areaWeather';

const start = Date.parse('2026-12-12T08:01:42.740Z');
const header = 'station,valid,tmpc,relh';
describe('Ras Sanad area observations', () => {
  it('matches an actual report at or before recording start and skips other stations or incomplete reports', () => {
    const csv = [
      header, 'OBBI,2026-12-12 08:30,21,55', 'OBBI,2026-12-12 08:00,19,63.85',
      'OBBI,2026-12-12 08:01,20,M', 'OBBI,2026-12-12 08:01,,55', 'OTHER,2026-12-12 08:01,20,50',
      'OBBI,2026-12-12 07:00,17,70',
    ].join('\n');
    expect(matchAreaObservation(csv, start)).toEqual(savedAreaObservation(start));
    expect(matchAreaObservation(csv, start)?.relativeHumidityPct).toBe(63.85);
  });

  it('avoids using stale observations or applying the saved report to another day', () => {
    expect(matchAreaObservation(header + '\nOBBI,2026-12-12 07:30,19,60', start)).toBeUndefined();
    expect(savedAreaObservation(start + 86_400_000)).toBeUndefined();
  });
});
