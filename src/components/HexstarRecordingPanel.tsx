import { useState } from 'react';
import type { HexstarRecording } from '../adapters/hexstarRecording';
import { MIN_PRESSURE_HPA, MAX_PRESSURE_HPA } from '../protocol/parser';
import { AreaWeatherNote } from './AreaWeatherNote';

const COLUMN_LABELS: Record<string, string> = {
  time: 'Recorded time (UTC)', temperature: 'Temperature (°C)', humidity: 'Humidity (%)',
  pressure: 'Pressure (hPa)', altitude: 'Reported altitude (m)', latitude: 'Latitude (°)',
  longitude: 'Longitude (°)', batteryVoltage: 'Battery (V)', batteryPercent: 'Battery (%)',
  rssi: 'RSSI (dBm)', snr: 'SNR (dB)', ax: 'Ax', ay: 'Ay', az: 'Az', gx: 'Gx', gy: 'Gy', gz: 'Gz',
};
const PAGE_SIZE = 30;

export function HexstarRecordingPanel({ recording }: { recording: HexstarRecording }) {
  const [page, setPage] = useState(0);
  const { rows, columns } = recording;
  const first = Math.min(page, Math.ceil(rows.length / PAGE_SIZE) - 1) * PAGE_SIZE;
  const pageRows = rows.slice(first, first + PAGE_SIZE);
  const timeColumn = columns.indexOf('time');
  return (
    <section className="panel plate" aria-label="Hexstar recording">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">{recording.code ?? 'Hexstar recording'}</h2>
          <p className="muted">{rows.length} recorded rows{recording.port && ` · ${recording.port}`}</p>
          <p className="mono muted">{rows[0][timeColumn]} – {rows.at(-1)?.[timeColumn]}</p>
        </div>
        <div className="recording-pages">
          <button type="button" className="btn sm" disabled={first === 0} onClick={() => setPage(first / PAGE_SIZE - 1)}>Previous rows</button>
          <span aria-live="polite">Rows {first + 1}–{first + pageRows.length} of {rows.length}</span>
          <button type="button" className="btn sm" disabled={first + PAGE_SIZE >= rows.length} onClick={() => setPage(first / PAGE_SIZE + 1)}>Next rows</button>
        </div>
      </div>
      {recording.areaWeather && <AreaWeatherNote observation={recording.areaWeather} bahrainBay={recording.simulatedBahrainBay} />}
      <p className="recording-quality">
        {recording.validRows} of {rows.length} rows passed flight telemetry validation.
        {recording.missingHumidity > 0 && ` Humidity is missing in ${recording.missingHumidity} rows.`}
        {recording.invalidPressure > 0 && ` Pressure is missing or outside ${MIN_PRESSURE_HPA}–${MAX_PRESSURE_HPA} hPa in ${recording.invalidPressure} rows.`}
      </p>
      <div className="table-wrapper" tabIndex={0} aria-label="Scrollable recorded telemetry">
        <table className="data-table recording-table">
          <caption>{recording.simulatedBahrainBay ? 'Simulated Bahrain Bay packets.' : 'Original sensor readings.'} A dash marks an empty field.</caption>
          <thead><tr><th scope="col">Row</th>{columns.map(col => <th key={col} scope="col">{COLUMN_LABELS[col] ?? col}</th>)}</tr></thead>
          <tbody>{pageRows.map((cells, i) => (
            <tr key={first + i}><th scope="row">{first + i + 1}</th>
              {columns.map((col, index) => <td key={col}>{cells[index] || '—'}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}
