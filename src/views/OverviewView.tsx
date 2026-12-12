import { useState } from 'react';
import { ArrowRight, CheckCircle2, Wifi } from 'lucide-react';
import { CanSat3D } from '../components/CanSat3D';
import { HexstarRecordingPanel } from '../components/HexstarRecordingPanel';
import { Sparkline } from '../components/Sparkline';
import { TelemetryCharts } from '../components/TelemetryCharts';
import { calcVpdHpa } from '../physics/atmosphere';
import {
  selectActiveSample,
  useMissionStore,
  useVisibleSamples,
} from '../store/missionStore';

export function OverviewView() {
  const visibleSamples = useVisibleSamples();
  const activeSample = useMissionStore(selectActiveSample);
  const recording = useMissionStore((s) => s.recording);
  const frames = useMissionStore((s) => s.frames);
  const alerts = useMissionStore((s) => s.alerts);
  const era5 = useMissionStore((s) => s.era5);
  const followLatestEra5 = useMissionStore((s) => s.followLatestEra5);
  const packetStats = useMissionStore((s) => s.packetStats);
  const tareGroundQnh = useMissionStore((s) => s.tareGroundQnh);
  const setActiveView = useMissionStore((s) => s.setActiveView);
  const setSelectedFrameId = useMissionStore((s) => s.setSelectedFrameId);
  const acknowledgeAlert = useMissionStore((s) => s.acknowledgeAlert);

  const [alertFilter, setAlertFilter] = useState<'all' | 'issues'>('all');
  if (recording && !activeSample) return <HexstarRecordingPanel recording={recording} />;

  const tail = visibleSamples.slice(-24);
  const maxAlt = visibleSamples.reduce((m, s) => Math.max(m, s.altitudeM), 0);
  const era5SurfaceVpd = calcVpdHpa(era5.surfaceTempC, era5.surfaceRhPercent);

  const latestFrame = frames[frames.length - 1] ?? null;
  const filteredAlerts =
    alertFilter === 'all' ? alerts : alerts.filter((a) => a.severity !== 'info');

  const wifiTransferPct =
    activeSample?.camState === 'TX_WIFI'
      ? activeSample.camTransferPct
      : frames.some((f) => f.source === 'wifi-live')
        ? 100
        : 0;

  return (
    <div className="view-stack">
      <section aria-label="Primary telemetry KPIs">
        <div className="kpi-grid">
          <article className="kpi-card">
            <div className="kpi-head">
              <span>Barometric Altitude</span>
              <button
                type="button"
                className="btn sm ghost"
                style={{ minBlockSize: '22px', padding: '1px 7px', fontSize: '0.7rem' }}
                disabled={!activeSample}
                onClick={() => tareGroundQnh()}
                title="Set current pressure as 0 m AGL ground reference"
              >
                Tare 0 m
              </button>
            </div>
            <div className="kpi-value-row">
              <div className="kpi-value">
                {activeSample ? activeSample.altitudeM.toFixed(1) : '--'}
                <span className="kpi-unit">m AGL</span>
              </div>
              <Sparkline values={tail.map((s) => s.altitudeM)} color="#38bdf8" />
            </div>
            <div className="kpi-sub">
              {activeSample?.onboardAltitudeM !== undefined
                ? `Kit ${activeSample.onboardAltitudeM.toFixed(2)} m · `
                : `Apogee ${maxAlt.toFixed(1)} m · `}
              {activeSample ? activeSample.pressureHpa.toFixed(2) : '--'} hPa
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span>Vertical Velocity</span>
              <span className="mono">Chute 6–8 m/s</span>
            </div>
            <div className="kpi-value-row">
              <div className="kpi-value">
                {activeSample ? activeSample.verticalVelocityMs.toFixed(1) : '--'}
                <span className="kpi-unit">m/s</span>
              </div>
              <Sparkline values={tail.map((s) => s.verticalVelocityMs)} color="#ff3750" />
            </div>
            <div className="kpi-sub">
              {activeSample && !activeSample.hasImuSignal
                ? 'IMU Standby (0.00 g)'
                : `Tilt ${activeSample ? activeSample.nadirTiltDeg.toFixed(1) : '--'}° · |a| ${activeSample ? activeSample.totalAccelG.toFixed(2) : '--'} g`}
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span>Water Vapour eₐ</span>
              <span className="mono">Primary Mission</span>
            </div>
            <div className="kpi-value-row">
              <div className="kpi-value">
                {activeSample ? activeSample.waterVapourPressureHpa.toFixed(2) : '--'}
                <span className="kpi-unit">hPa</span>
              </div>
              <Sparkline values={tail.map((s) => s.waterVapourPressureHpa)} color="#2dd4bf" />
            </div>
            <div className="kpi-sub">
              ±{activeSample ? activeSample.eaUncertaintyHpa.toFixed(2) : '--'} hPa · Dew{' '}
              {activeSample ? activeSample.dewPointC.toFixed(1) : '--'} °C
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span>Temp / Humidity (DHT11)</span>
              <span className="mono">ΔBMP {activeSample ? activeSample.dhtBmpDeltaC.toFixed(1) : '--'}°</span>
            </div>
            <div className="kpi-value-row">
              <div className="kpi-value">
                {activeSample ? activeSample.tempDhtC.toFixed(1) : '--'}
                <span className="kpi-unit">°C</span>
                <span className="kpi-unit" style={{ marginInlineStart: '8px', color: '#38bdf8' }}>
                  {activeSample ? `${activeSample.rhPercent.toFixed(recording?.simulatedBahrainBay ? 2 : 0)}%` : '--%'}
                </span>
              </div>
              <Sparkline values={tail.map((s) => s.rhPercent)} color="#38bdf8" />
            </div>
            <div className="kpi-sub">
              BMP180 {activeSample ? activeSample.tempBmpC.toFixed(1) : '--'} °C · q{' '}
              {activeSample ? activeSample.specificHumidityGkg.toFixed(1) : '--'} g/kg
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span>Drying Demand (VPD)</span>
              <span className="mono" title={`${era5.sourceLabel} · ${era5.timestampIso.slice(0, 10)}`}>
                {followLatestEra5 ? 'ERA5' : 'Profile'} {era5SurfaceVpd.toFixed(1)}
              </span>
            </div>
            <div className="kpi-value-row">
              <div className="kpi-value">
                {activeSample ? activeSample.vpdHpa.toFixed(2) : '--'}
                <span className="kpi-unit">hPa</span>
              </div>
              <Sparkline values={tail.map((s) => s.vpdHpa)} color="#fbbf24" />
            </div>
            <div className="kpi-sub">
              Sat eₛ {activeSample ? activeSample.saturationVapourPressureHpa.toFixed(1) : '--'} hPa
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span>Power &amp; Radio Link</span>
              <span className="mono">{packetStats.packetRateHz.toFixed(1)} Hz</span>
            </div>
            <div className="kpi-value-row">
              <div className="kpi-value">
                {activeSample ? activeSample.vbatV.toFixed(2) : '--'}
                <span className="kpi-unit">V</span>
                {activeSample?.batteryPercent !== undefined && (
                  <span className="kpi-unit" style={{ marginInlineStart: '6px', color: '#2dd4bf' }}>
                    {activeSample.batteryPercent.toFixed(0)}%
                  </span>
                )}
              </div>
              <Sparkline
                values={tail.map((s) => s.rssiDbm ?? s.vbatV)}
                color="#a855f7"
              />
            </div>
            <div className="kpi-sub">
              {activeSample?.rssiDbm === null || !activeSample
                ? 'Radio: Direct / N/A'
                : `RSSI ${activeSample.rssiDbm} dBm · SNR ${activeSample.snrDb !== null ? `${activeSample.snrDb.toFixed(1)} dB` : '--'}`}
              {activeSample?.captureAllowed !== undefined
                ? ` · Cam ${activeSample.captureAllowed ? 'OK' : 'Hold'}`
                : ''}
            </div>
          </article>
        </div>
      </section>

      <TelemetryCharts samples={visibleSamples} activeSample={activeSample} />

      <div className="grid-3">
        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Revision D.1 Orientation</span>
              <h3 className="panel-title">Live Attitude &amp; Nadir Cone</h3>
            </div>
            <button type="button" className="btn sm ghost" onClick={() => setActiveView('spatial')}>
              Full 3D &amp; Map <ArrowRight size={14} />
            </button>
          </div>
          <CanSat3D
            compact
            rollDeg={activeSample?.rollDeg ?? 0}
            pitchDeg={activeSample?.pitchDeg ?? 0}
            yawDeg={activeSample?.yawDeg ?? 0}
            nadirTiltDeg={activeSample?.nadirTiltDeg ?? 0}
            hasImuSignal={activeSample?.hasImuSignal ?? true}
          />
        </article>

        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">ESP32-CAM Downlink</span>
              <h3 className="panel-title">Mangrove Bed Capture</h3>
            </div>
            <button type="button" className="btn sm ghost" onClick={() => setActiveView('imagery')}>
              Inspect Gaps <ArrowRight size={14} />
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }} className="mono">
              <span>
                <Wifi size={13} style={{ display: 'inline', verticalAlign: 'middle' }} /> Wi-Fi Target:{' '}
                {wifiTransferPct}%
              </span>
              <span>
                {frames.length} frame(s) ({frames.filter((f) => f.assessable).length} assessable)
              </span>
            </div>
            <div className="progress-track" aria-label="Wi-Fi image transfer progress">
              <div className="progress-fill" style={{ inlineSize: `${wifiTransferPct}%` }} />
            </div>

            {latestFrame ? (
              <button
                type="button"
                style={{ padding: 0, border: '1px solid var(--edge)', borderRadius: '8px', overflow: 'hidden', background: '#050a12' }}
                onClick={() => {
                  setSelectedFrameId(latestFrame.id);
                  setActiveView('imagery');
                }}
              >
                <img
                  src={latestFrame.imageUrl}
                  alt={latestFrame.label}
                  style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover' }}
                />
              </button>
            ) : (
              <div className="panel" style={{ padding: '26px', textAlign: 'center' }}>
                <p className="muted" style={{ fontSize: '0.84rem' }}>
                  Waiting for first downward ESP32-CAM frame during descent...
                </p>
              </div>
            )}
          </div>
        </article>

        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Flight Diagnostics</span>
              <h3 className="panel-title">Events &amp; Threshold Alerts</h3>
            </div>
            <div style={{ display: 'flex', gap: '4px' }}>
              <button type="button" className="btn sm" aria-pressed={alertFilter === 'all'} onClick={() => setAlertFilter('all')}>
                All
              </button>
              <button type="button" className="btn sm" aria-pressed={alertFilter === 'issues'} onClick={() => setAlertFilter('issues')}>
                Issues
              </button>
            </div>
          </div>

          <ul className="alert-list">
            {filteredAlerts.length === 0 ? (
              <li className="alert-item info">
                <span>No alerts matching current filter. All subsystems nominal.</span>
              </li>
            ) : (
              filteredAlerts.map((alert) => (
                <li key={alert.id} className={`alert-item ${alert.severity}`}>
                  <div>
                    <div className="mono" style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                      T+{alert.missionTimeSec.toFixed(1)}s · {alert.code}
                    </div>
                    <div>{alert.message}</div>
                  </div>
                  {!alert.acknowledged && (
                    <button
                      type="button"
                      className="btn sm ghost"
                      aria-label={`Acknowledge ${alert.code}`}
                      onClick={() => acknowledgeAlert(alert.id)}
                    >
                      <CheckCircle2 size={14} />
                    </button>
                  )}
                </li>
              ))
            )}
          </ul>
        </article>
      </div>
    </div>
  );
}
