import { useEffect } from 'react';
import { weatherUrl, type SurfaceDay, type WeatherSource } from '../adapters/weatherReference';
import { GROUND_STATION_COORDS } from '../physics/atmosphere';
import { useMissionStore } from '../store/missionStore';
import { AreaWeatherNote } from './AreaWeatherNote';
import type { AreaObservation } from '../adapters/areaWeather';

type SurfaceValues = Omit<SurfaceDay, 'date'>;

const METRICS: { key: keyof SurfaceValues; label: string; unit: string; deltaUnit: string }[] = [
  { key: 'surfaceTempC', label: 'Air temperature', unit: '°C', deltaUnit: '°C' },
  { key: 'surfaceRhPercent', label: 'Relative humidity', unit: '%', deltaUnit: 'pp' },
  { key: 'surfacePressureHpa', label: 'Surface pressure', unit: 'hPa', deltaUnit: 'hPa' },
];

export function signedDifference(measured: number, reference: number, digits = 1) {
  const diff = Number((measured - reference).toFixed(digits));
  return `${diff > 0 ? '+' : ''}${diff.toFixed(digits)}`;
}

export function WeatherComparison({ mean, count, station }: {
  mean: SurfaceValues | null; count: number; station?: AreaObservation;
}) {
  const era5 = useMissionStore(s => s.era5Day);
  const power = useMissionStore(s => s.powerDay);
  const checks = useMissionStore(s => s.weatherChecks);
  const refresh = useMissionStore(s => s.refreshWeather);
  const mode = useMissionStore(s => s.adapterMode);
  const recording = useMissionStore(s => s.recording);
  const values = mean ?? (station && {
    surfaceTempC: station.temperatureC, surfaceRhPercent: station.relativeHumidityPct, surfacePressureHpa: null,
  });
  useEffect(() => {
    if (recording?.simulatedBahrainBay) return;
    void refresh('era5');
    void refresh('power');
  }, [refresh, recording?.simulatedBahrainBay]);

  function status(source: WeatherSource) {
    switch (checks[source].status) {
      case 'loading': return 'Checking for a newer day…';
      case 'ready': return 'Latest available day';
      case 'error': return 'Refresh failed · showing saved day';
      case 'saved': return 'Saved day';
    }
  }

  return (
    <section className="panel plate weather-comparison" aria-labelledby="weather-heading">
      <div className="panel-header">
        <div>
          <h2 id="weather-heading" className="panel-title">{station ? 'Airport observation vs regional weather' : 'CanSat vs regional weather'}</h2>
          <p className="muted">{recording?.simulatedBahrainBay ? 'Bahrain Bay simulated drop · Regional reference at Ras Sanad' : 'Ras Sanad'} · {GROUND_STATION_COORDS.lat}° N, {GROUND_STATION_COORDS.lon}° E</p>
        </div>
        <button className="btn sm" type="button"
          disabled={checks.era5.status === 'loading' || checks.power.status === 'loading'}
          onClick={() => { void refresh('era5', true); void refresh('power', true); }}>
          Refresh weather data
        </button>
      </div>
      {station && <AreaWeatherNote observation={station} />}
      <div className="table-wrapper">
        <table className="data-table">
          <caption>
            {mode === 'simulation' || recording?.simulatedBahrainBay ? 'Simulated flight' : mode === 'replay' ? 'Imported flight' : 'Live flight'}
            {' · '}{count} samples at 0–50 m above launch through the selected time.
            {' '}Δ is the {station ? 'airport observation' : 'CanSat mean'} minus the regional daily mean (UTC). Humidity differences are percentage points.
            {recording && recording.validRows === 0 && ` None of the ${recording.rows.length} recorded rows passed flight telemetry validation.`}
          </caption>
          <thead>
            <tr>
              <th scope="col">Measurement</th><th scope="col">{station ? 'Airport observation' : 'CanSat mean'}</th>
              <th scope="col">ERA5<br />{era5.date}</th><th scope="col">Δ vs ERA5</th>
              <th scope="col">NASA POWER<br />{power.date}</th><th scope="col">Δ vs POWER</th>
            </tr>
          </thead>
          <tbody>
            {METRICS.map(({ key, label, unit, deltaUnit }) => {
              const value = values?.[key];
              return (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>{value != null ? `${value.toFixed(1)} ${unit}` : '—'}</td>
                  <td>{era5[key].toFixed(1)} {unit}</td>
                  <td>{value != null ? `${signedDifference(value, era5[key])} ${deltaUnit}` : '—'}</td>
                  <td>{power[key].toFixed(1)} {unit}</td>
                  <td>{value != null ? `${signedDifference(value, power[key])} ${deltaUnit}` : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="weather-sources" aria-live="polite">
        <span><a href={weatherUrl('era5', era5.date, era5.date)} target="_blank" rel="noreferrer">ECMWF ERA5 via Open-Meteo</a> · {status('era5')}</span>
        <span><a href={weatherUrl('power', power.date, power.date)} target="_blank" rel="noreferrer">NASA POWER daily point</a> · {status('power')}</span>
      </div>
    </section>
  );
}
