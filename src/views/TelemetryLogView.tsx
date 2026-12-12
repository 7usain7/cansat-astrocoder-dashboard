import { useState } from 'react';
import { HexstarRecordingPanel } from '../components/HexstarRecordingPanel';
import { buildRecordingCsv } from '../adapters/hexstarRecording';
import { ArrowDownUp, Download, Printer, Send } from 'lucide-react';
import { computeXorChecksumHex } from '../protocol/parser';
import { selectActiveSample, useMissionStore } from '../store/missionStore';
import {
  buildMangroveInspectionCsv,
  buildMissionJsonBundle,
  buildTelemetryCsv,
  triggerBrowserDownload,
} from '../utils/exporters';

type SortKey = 'seq' | 'altitudeM' | 'waterVapourPressureHpa' | 'vpdHpa' | 'vbatV' | 'rssiDbm';

export function TelemetryLogView() {
  const samples = useMissionStore((s) => s.samples);
  const recording = useMissionStore((s) => s.recording);
  const frames = useMissionStore((s) => s.frames);
  const bedPositions = useMissionStore((s) => s.bedPositions);
  const era5 = useMissionStore((s) => s.era5);
  const era5Day = useMissionStore((s) => s.era5Day);
  const powerDay = useMissionStore((s) => s.powerDay);
  const referenceP0Hpa = useMissionStore((s) => s.referenceP0Hpa);
  const alerts = useMissionStore((s) => s.alerts);
  const rawLines = useMissionStore((s) => s.rawLines);
  const packetStats = useMissionStore((s) => s.packetStats);
  const activeSample = useMissionStore(selectActiveSample);
  const setCursorIndex = useMissionStore((s) => s.setCursorIndex);
  const ingestRawLines = useMissionStore((s) => s.ingestRawLines);

  const [phaseFilter, setPhaseFilter] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('seq');
  const [sortAsc, setSortAsc] = useState(false);

  const nextSeq = Math.max(900, (samples[samples.length - 1]?.seq ?? 0) + 1);
  const sampleBody = `AST,${nextSeq},${(nextSeq * 500 + 10000)},22.90,71.2,1012.45,23.80,26.188620,50.563110,32.5,9,0.041,-0.022,0.998,2.1,-1.4,6.0,8.68,-71,9.5,IDLE,0`;
  const [injectorText, setInjectorText] = useState(
    `${sampleBody}*${computeXorChecksumHex(sampleBody)}`,
  );
  const [injectStatus, setInjectStatus] = useState('');

  const filtered = samples.filter((s) =>
    phaseFilter === 'ALL' ? true : s.phase === phaseFilter,
  );

  const sorted = filtered.slice().sort((a, b) => {
    const av = sortKey === 'rssiDbm' ? (a.rssiDbm ?? -999) : a[sortKey];
    const bv = sortKey === 'rssiDbm' ? (b.rssiDbm ?? -999) : b[sortKey];
    const diff = av - bv;
    return sortAsc ? diff : -diff;
  });

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  return (
    <div className="view-stack">
      {recording && <HexstarRecordingPanel key={recording.code ?? recording.rows[0].join(',')} recording={recording} />}
      <article className="panel plate no-print">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Exports &amp; SIR/FRR Reports</span>
            <h2 className="panel-title">Mission Data Archive</h2>
          </div>
          <div className="mono muted" style={{ fontSize: '0.78rem' }}>
            RX {packetStats.received} · Dropped {packetStats.dropped} · Parse Err {packetStats.parseErrors} · CRC Err {packetStats.checksumErrors}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          <button
            type="button"
            className="btn primary"
            onClick={() =>
              triggerBrowserDownload(
                recording ? buildRecordingCsv(recording) : buildTelemetryCsv(samples),
                recording?.simulatedBahrainBay ? 'bahrain-bay-simulated.csv' : recording ? 'telemetry.csv' : 'astrocoder-telemetry.csv',
                'text/csv;charset=utf-8',
              )
            }
          >
            <Download size={15} /> Export Telemetry CSV ({recording?.rows.length ?? samples.length} rows)
          </button>

          <button
            type="button"
            className="btn"
            onClick={() =>
              triggerBrowserDownload(
                buildMissionJsonBundle({
                  exportedAtIso: new Date().toISOString(),
                  referenceP0Hpa,
                  era5,
                  regionalWeather: { era5: era5Day, nasaPower: powerDay },
                  ...(recording ? { recording } : {}),
                  samples,
                  frames,
                  bedPositions,
                  alerts,
                }),
                'astrocoder-mission-bundle.json',
                'application/json',
              )
            }
          >
            <Download size={15} /> Export Mission JSON
          </button>

          <button
            type="button"
            className="btn"
            onClick={() =>
              triggerBrowserDownload(
                buildMangroveInspectionCsv(bedPositions, frames),
                'astrocoder-mangrove-inspection.csv',
                'text/csv;charset=utf-8',
              )
            }
          >
            <Download size={15} /> Export Mangrove Checklist CSV
          </button>

          <button type="button" className="btn ghost" onClick={() => window.print()}>
            <Printer size={15} /> Print SIR/FRR Summary
          </button>
        </div>
      </article>

      {(!recording || samples.length > 0) && <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Telemetry Log · Click Row to Scrub Dashboard</span>
            <h3 className="panel-title">Decoded Packets ({sorted.length})</h3>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem' }}>
            <span>Phase</span>
            <select
              className="select"
              style={{ minBlockSize: '32px', padding: '4px 8px' }}
              value={phaseFilter}
              onChange={(e) => setPhaseFilter(e.target.value)}
            >
              <option value="ALL">All Phases</option>
              <option value="PREFLIGHT">PREFLIGHT</option>
              <option value="ASCENT">ASCENT</option>
              <option value="APOGEE">APOGEE</option>
              <option value="DESCENT">DESCENT</option>
              <option value="TOUCHDOWN">TOUCHDOWN</option>
              <option value="RECOVERY">RECOVERY</option>
            </select>
          </label>
        </div>

        <div
          className="table-wrapper responsive-stack"
          tabIndex={0}
          role="region"
          aria-labelledby="packet-table-caption"
        >
          <table className="data-table">
            <caption id="packet-table-caption">
              Decoded AstroCoder Revision D.1 telemetry stream. Select any row to lock the replay cursor at that instant.
            </caption>
            <thead>
              <tr>
                <th scope="col">
                  <button type="button" onClick={() => handleSort('seq')}>
                    Seq <ArrowDownUp size={12} />
                  </button>
                </th>
                <th scope="col">Time</th>
                <th scope="col">Phase</th>
                <th scope="col">
                  <button type="button" onClick={() => handleSort('altitudeM')}>
                    Alt (m) <ArrowDownUp size={12} />
                  </button>
                </th>
                <th scope="col">T / RH</th>
                <th scope="col">
                  <button type="button" onClick={() => handleSort('waterVapourPressureHpa')}>
                    eₐ (hPa) <ArrowDownUp size={12} />
                  </button>
                </th>
                <th scope="col">
                  <button type="button" onClick={() => handleSort('vpdHpa')}>
                    VPD <ArrowDownUp size={12} />
                  </button>
                </th>
                <th scope="col">Tilt</th>
                <th scope="col">
                  <button type="button" onClick={() => handleSort('vbatV')}>
                    Vbat <ArrowDownUp size={12} />
                  </button>
                </th>
                <th scope="col">
                  <button type="button" onClick={() => handleSort('rssiDbm')}>
                    RSSI <ArrowDownUp size={12} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, 120).map((s, idx) => {
                const isSelected = activeSample?.seq === s.seq;
                return (
                  <tr
                    key={`${s.seq}-${s.cansatMs}-${idx}`}
                    className={isSelected ? 'selected-row' : ''}
                    onClick={() => {
                      const idx = samples.findIndex((item) => item.seq === s.seq);
                      if (idx >= 0) setCursorIndex(idx);
                    }}
                  >
                    <th scope="row">#{s.seq}</th>
                    <td data-label="Time">T+{s.missionTimeSec.toFixed(1)}s</td>
                    <td data-label="Phase">{s.phase}</td>
                    <td data-label="Alt">{s.altitudeM.toFixed(1)}</td>
                    <td data-label="T / RH">
                      {s.tempDhtC.toFixed(1)}° / {s.rhPercent.toFixed(0)}%
                    </td>
                    <td data-label="eₐ">{s.waterVapourPressureHpa.toFixed(2)}</td>
                    <td data-label="VPD">{s.vpdHpa.toFixed(2)}</td>
                    <td data-label="Tilt">{s.nadirTiltDeg.toFixed(1)}°</td>
                    <td data-label="Vbat">{s.vbatV.toFixed(2)} V</td>
                    <td data-label="RSSI">{s.rssiDbm === null ? '--' : `${s.rssiDbm} dBm`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </article>}

      {!recording && <article className="panel plate no-print">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Hardware Diagnostics</span>
            <h3 className="panel-title">Raw Wire Stream &amp; Live Packet Parser Tester</h3>
          </div>
        </div>

        <form
          style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}
          onSubmit={(e) => {
            e.preventDefault();
            const res = ingestRawLines([{ line: injectorText, rxMs: Date.now() }]);
            setInjectStatus(
              res.accepted > 0
                ? 'Packet accepted and merged into live telemetry.'
                : 'Packet rejected — inspect error entry in wire log below.',
            );
          }}
        >
          <input
            aria-label="Test LoRa CSV, Hexstar 13-col CSV, or JSON telemetry packet"
            className="input mono"
            style={{ flex: 1, minWidth: '260px', fontSize: '0.78rem' }}
            value={injectorText}
            onChange={(e) => setInjectorText(e.target.value)}
          />
          <button type="submit" className="btn primary sm">
            <Send size={14} /> Inject Packet
          </button>
        </form>

        {injectStatus && (
          <p className="mono" style={{ fontSize: '0.78rem', color: 'var(--info)', marginBottom: '10px' }} role="status">
            {injectStatus}
          </p>
        )}

        <div className="raw-console" aria-label="Raw wire packet stream">
          {rawLines
            .slice(-40)
            .reverse()
            .map((entry) => (
              <div key={entry.id} className={`raw-line ${entry.status}`}>
                <span style={{ color: 'var(--muted)', minWidth: '58px' }}>
                  [{entry.status === 'ok' ? `#${entry.seq}` : entry.status.toUpperCase()}]
                </span>
                <span>
                  {entry.line}
                  {entry.detail ? ` — ${entry.detail}` : ''}
                </span>
              </div>
            ))}
        </div>
      </article>}
    </div>
  );
}
