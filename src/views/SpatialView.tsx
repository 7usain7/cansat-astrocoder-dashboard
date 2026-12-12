import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CanSat3D } from '../components/CanSat3D';
import { DropMap } from '../components/DropMap';
import {
  selectActiveSample,
  useMissionStore,
  useVisibleSamples,
} from '../store/missionStore';
import { lttbDecimate } from '../utils/decimate';

export function SpatialView() {
  const visibleSamples = useVisibleSamples();
  const activeSample = useMissionStore(selectActiveSample);
  const bahrainBay = useMissionStore(s => s.recording?.simulatedBahrainBay);

  const decimated = lttbDecimate(
    visibleSamples,
    220,
    (s) => s.missionTimeSec,
    (s) => s.totalAccelG,
  );

  const imuData = decimated.map((s) => ({
    t: Number(s.missionTimeSec.toFixed(1)),
    gTotal: Number(s.totalAccelG.toFixed(2)),
    tilt: Number(s.nadirTiltDeg.toFixed(1)),
    gz: Number(s.gzDps.toFixed(1)),
  }));

  return (
    <div className="view-stack">
      <div className="grid-2">
        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Revision D.1 Geometry · Ø64.8 × 114.5 mm</span>
              <h2 className="panel-title">3D Attitude &amp; Camera FOV Cone</h2>
            </div>
            <span className="pill info">
              Footprint: {activeSample ? `${(activeSample.altitudeM * 0.996).toFixed(1)} m wide` : '--'}
            </span>
          </div>

          <CanSat3D
            rollDeg={activeSample?.rollDeg ?? 0}
            pitchDeg={activeSample?.pitchDeg ?? 0}
            yawDeg={activeSample?.yawDeg ?? 0}
            nadirTiltDeg={activeSample?.nadirTiltDeg ?? 0}
            hasImuSignal={activeSample?.hasImuSignal ?? true}
          />

          <div className="kpi-grid" style={{ marginTop: '12px', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <div className="kpi-card" style={{ padding: '10px 12px' }}>
              <span className="muted" style={{ fontSize: '0.74rem' }}>Roll / Pitch</span>
              <strong className="mono">
                {!activeSample
                  ? '--'
                  : !activeSample.hasImuSignal
                    ? 'Standby'
                    : `${activeSample.rollDeg.toFixed(1)}° / ${activeSample.pitchDeg.toFixed(1)}°`}
              </strong>
            </div>
            <div className="kpi-card" style={{ padding: '10px 12px' }}>
              <span className="muted" style={{ fontSize: '0.74rem' }}>Nadir Tilt</span>
              <strong className="mono" style={{ color: !activeSample?.hasImuSignal ? 'var(--muted)' : (activeSample?.nadirTiltDeg ?? 0) > 15 ? 'var(--crit)' : 'var(--ok)' }}>
                {!activeSample
                  ? '--'
                  : !activeSample.hasImuSignal
                    ? 'Standby'
                    : `${activeSample.nadirTiltDeg.toFixed(1)}°`}
              </strong>
            </div>
            <div className="kpi-card" style={{ padding: '10px 12px' }}>
              <span className="muted" style={{ fontSize: '0.74rem' }}>Slant Range</span>
              <strong className="mono">
                {activeSample ? `${activeSample.slantRangeM.toFixed(0)} m` : '--'}
              </strong>
            </div>
          </div>
        </article>

        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">{bahrainBay ? 'Bahrain Bay, Manama' : 'Ras Sanad / Tubli Bay, Bahrain'}</span>
              <h2 className="panel-title">{bahrainBay ? 'Simulated GPS descent trajectory' : 'GPS Descent Trajectory & Mangrove Beds'}</h2>
            </div>
            <span className="mono muted" style={{ fontSize: '0.76rem' }}>
              {activeSample && activeSample.hasGpsFix
                ? `${activeSample.lat.toFixed(5)}°N, ${activeSample.lon.toFixed(5)}°E · ${activeSample.gpsSats} sats`
                : 'GPS: Acquiring fix'}
            </span>
          </div>
          <DropMap samples={visibleSamples} activeSample={activeSample} bahrainBay={bahrainBay} />
        </article>
      </div>

      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">MPU6050 Inertial Log</span>
            <h3 className="panel-title">Chute Shock (|a| g), Spin Rate (Gz °/s), &amp; Nadir Tilt Stability</h3>
          </div>
          <span className="muted mono" style={{ fontSize: '0.76rem' }}>
            Assessable camera gate: Tilt ≤ 15°
          </span>
        </div>

        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={imuData}>
              <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
              <XAxis dataKey="t" stroke="#a8b5ca" fontSize={11} tickFormatter={(v) => `${v}s`} />
              <YAxis yAxisId="g" stroke="#ff3750" fontSize={11} unit=" g" />
              <YAxis yAxisId="deg" orientation="right" stroke="#2dd4bf" fontSize={11} unit="°" />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0e1726',
                  border: '1px solid #37435a',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontFamily: 'IBM Plex Mono, monospace',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <ReferenceLine yAxisId="deg" y={15} stroke="#fbbf24" strokeDasharray="4 4" />
              {activeSample && (
                <ReferenceLine x={Number(activeSample.missionTimeSec.toFixed(1))} yAxisId="g" stroke="#ffffff" strokeDasharray="4 4" />
              )}
              <Line yAxisId="g" type="monotone" dataKey="gTotal" name="Total Accel (g)" stroke="#ff3750" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line yAxisId="deg" type="monotone" dataKey="tilt" name="Nadir Tilt (°)" stroke="#2dd4bf" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line yAxisId="deg" type="monotone" dataKey="gz" name="Yaw Rate Gz (°/s)" stroke="#38bdf8" strokeWidth={1.5} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </article>
    </div>
  );
}
