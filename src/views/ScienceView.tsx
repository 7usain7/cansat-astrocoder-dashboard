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
import {
  calcSaturationVapourPressureHpa,
  calcVpdHpa,
  calcWaterVapourPressureHpa,
} from '../physics/atmosphere';
import { useMissionStore, useVisibleSamples } from '../store/missionStore';
import { WeatherComparison, signedDifference } from '../components/WeatherComparison';
import type { Era5ReferenceProfile } from '../protocol/types';

const TOOLTIP_STYLE = {
  backgroundColor: '#0e1726',
  border: '1px solid #37435a',
  borderRadius: '8px',
  fontSize: '12px',
  fontFamily: 'IBM Plex Mono, monospace',
};

export function ScienceView() {
  const visibleSamples = useVisibleSamples();
  const recording = useMissionStore(s => s.recording);
  const era5 = useMissionStore((s) => s.era5);
  const setEra5 = useMissionStore((s) => s.setEra5);
  const followLatestEra5 = useMissionStore((s) => s.followLatestEra5);
  const useLatestEra5 = useMissionStore((s) => s.useLatestEra5);
  const referenceLabel = followLatestEra5 ? 'ERA5' : 'profile';
  function editProfile(patch: Partial<Era5ReferenceProfile>) {
    setEra5({ ...era5, ...patch, sourceLabel: 'Manually adjusted profile' });
  }

  const descentSamples = visibleSamples.filter(
    (s) => s.phase === 'DESCENT' || s.phase === 'TOUCHDOWN' || s.phase === 'APOGEE',
  );
  const profilePool = descentSamples.length >= 6 ? descentSamples : visibleSamples;

  // Sort by ascending altitude for clean vertical sounding lines
  const profileData = profilePool
    .slice()
    .sort((a, b) => a.altitudeM - b.altitudeM)
    .map((s) => {
      const eraTempAtAlt = era5.surfaceTempC - (era5.lapseRateCPerKm / 1000) * s.altitudeM;
      const eraEaAtAlt = calcWaterVapourPressureHpa(eraTempAtAlt, era5.surfaceRhPercent);
      const eraVpdAtAlt = calcVpdHpa(eraTempAtAlt, era5.surfaceRhPercent);
      return {
        alt: Number(s.altitudeM.toFixed(1)),
        ea: Number(s.waterVapourPressureHpa.toFixed(2)),
        eaLow: Number(Math.max(0, s.waterVapourPressureHpa - s.eaUncertaintyHpa).toFixed(2)),
        eaHigh: Number((s.waterVapourPressureHpa + s.eaUncertaintyHpa).toFixed(2)),
        es: Number(s.saturationVapourPressureHpa.toFixed(2)),
        vpd: Number(s.vpdHpa.toFixed(2)),
        tDht: Number(s.tempDhtC.toFixed(2)),
        tBmp: Number(s.tempBmpC.toFixed(2)),
        rh: Number(s.rhPercent.toFixed(1)),
        eraTemp: Number(eraTempAtAlt.toFixed(2)),
        eraEa: Number(eraEaAtAlt.toFixed(2)),
        eraVpd: Number(eraVpdAtAlt.toFixed(2)),
      };
    });

  // Boundary layer (0 - 50m AGL) summary above mangroves
  const blPool = visibleSamples.filter((s) => s.altitudeM >= 0 && s.altitudeM <= 50);
  const avg = (fn: (s: (typeof blPool)[number]) => number) =>
    blPool.length > 0 ? blPool.reduce((acc, s) => acc + fn(s), 0) / blPool.length : 0;

  const station = !blPool.length && recording?.validRows === 0 ? recording.areaWeather : undefined;
  const blTemp = station?.temperatureC ?? avg((s) => s.tempDhtC);
  const blRh = station?.relativeHumidityPct ?? avg((s) => s.rhPercent);
  const blEa = station ? calcWaterVapourPressureHpa(blTemp, blRh) : avg((s) => s.waterVapourPressureHpa);
  const blVpd = station ? calcVpdHpa(blTemp, blRh) : avg((s) => s.vpdHpa);
  const hasWeather = blPool.length > 0 || station !== undefined;
  const surfaceMean = blPool.length ? {
    surfaceTempC: blTemp, surfaceRhPercent: blRh, surfacePressureHpa: avg(s => s.pressureHpa),
  } : null;
  const difference = (measured: number, reference: number, unit: string) =>
    hasWeather ? `Δ vs ${referenceLabel} · ${signedDifference(measured, reference, 2)} ${unit}` : '—';

  const era5Es = calcSaturationVapourPressureHpa(era5.surfaceTempC);
  const era5Ea = calcWaterVapourPressureHpa(era5.surfaceTempC, era5.surfaceRhPercent);
  const era5Vpd = era5Es - era5Ea;

  return (
    <div className="view-stack">
      <WeatherComparison mean={surfaceMean} count={blPool.length} station={station} />
      <div className="kpi-grid">
        <article className="kpi-card">
          <div className="kpi-head"><span>{station ? 'Airport air temperature' : 'Boundary Layer (0–50 m) Temp'}</span></div>
          <div className="kpi-value">{hasWeather ? `${blTemp.toFixed(2)} °C` : '--'}</div>
          <div className="kpi-sub">
            {difference(blTemp, era5.surfaceTempC, '°C')}
          </div>
        </article>
        <article className="kpi-card">
          <div className="kpi-head"><span>{station ? 'Airport relative humidity' : 'Boundary Layer RH'}</span></div>
          <div className="kpi-value">{hasWeather ? `${blRh.toFixed(1)} %` : '--'}</div>
          <div className="kpi-sub">
            {difference(blRh, era5.surfaceRhPercent, 'pp')}
          </div>
        </article>
        <article className="kpi-card">
          <div className="kpi-head"><span>{station ? 'Airport vapour pressure eₐ' : 'Mangrove Canopy Vapour eₐ'}</span></div>
          <div className="kpi-value" style={{ color: 'var(--ok)' }}>
            {hasWeather ? `${blEa.toFixed(2)} hPa` : '--'}
          </div>
          <div className="kpi-sub">
            {difference(blEa, era5Ea, 'hPa')}
          </div>
        </article>
        <article className="kpi-card">
          <div className="kpi-head"><span>{station ? 'Airport vapour pressure deficit' : 'Air Drying Demand (VPD)'}</span></div>
          <div className="kpi-value" style={{ color: 'var(--warn)' }}>
            {hasWeather ? `${blVpd.toFixed(2)} hPa` : '--'}
          </div>
          <div className="kpi-sub">
            {difference(blVpd, era5Vpd, 'hPa')}
          </div>
        </article>
      </div>

      <div className="grid-3">
        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Vertical Sounding</span>
              <h3 className="panel-title">Vapour Pressure eₐ (±σ) vs Altitude</h3>
            </div>
          </div>
          <div className="chart-box tall">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={profileData} layout="vertical">
                <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
                <XAxis type="number" stroke="#a8b5ca" fontSize={11} unit=" hPa" />
                <YAxis type="number" dataKey="alt" stroke="#38bdf8" fontSize={11} unit="m" reversed={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="ea" name="Measured eₐ" stroke="#2dd4bf" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="eaLow" name="eₐ - σ" stroke="#2dd4bf" strokeOpacity={0.35} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="eaHigh" name="eₐ + σ" stroke="#2dd4bf" strokeOpacity={0.35} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="eraEa" name="Profile estimate eₐ" stroke="#a855f7" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Seedling Microclimate</span>
              <h3 className="panel-title">Drying Demand (VPD) vs Altitude</h3>
            </div>
          </div>
          <div className="chart-box tall">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={profileData} layout="vertical">
                <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
                <XAxis type="number" stroke="#a8b5ca" fontSize={11} unit=" hPa" />
                <YAxis type="number" dataKey="alt" stroke="#38bdf8" fontSize={11} unit="m" />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <ReferenceLine x={Number(era5Vpd.toFixed(2))} stroke="#a855f7" strokeDasharray="4 4" />
                <Line type="monotone" dataKey="vpd" name="Measured VPD" stroke="#fbbf24" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="eraVpd" name="Profile estimate VPD" stroke="#a855f7" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Thermal Profile</span>
              <h3 className="panel-title">Temperature vs Altitude</h3>
            </div>
          </div>
          <div className="chart-box tall">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={profileData} layout="vertical">
                <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
                <XAxis type="number" stroke="#a8b5ca" fontSize={11} unit="°C" domain={['auto', 'auto']} />
                <YAxis type="number" dataKey="alt" stroke="#38bdf8" fontSize={11} unit="m" />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="tDht" name="DHT11 °C" stroke="#ff3750" strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="tBmp" name="BMP180 °C" stroke="#fbbf24" strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="eraTemp" name="Lapse-rate estimate" stroke="#38bdf8" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>
      </div>

      <div className="grid-2">
        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Regional Context</span>
              <h3 className="panel-title">Vertical profile reference ({era5.locationName})</h3>
              <p className="muted">{era5.sourceLabel} · {era5.timestampIso.slice(0, 10)}</p>
              <p className="muted">Profile curves use the surface values below, a {era5.lapseRateCPerKm} °C/km lapse rate and constant relative humidity.</p>
            </div>
            {!followLatestEra5 && <button className="btn sm" type="button" onClick={useLatestEra5}>Use latest ERA5</button>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem' }}>
              <span>Surface temperature (°C)</span>
              <input
                className="input mono"
                type="number"
                step="0.1"
                value={Number(era5.surfaceTempC.toFixed(2))}
                onChange={(e) => editProfile({ surfaceTempC: Number(e.target.value) })}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem' }}>
              <span>Surface RH (%)</span>
              <input
                className="input mono"
                type="number"
                step="0.5"
                value={Number(era5.surfaceRhPercent.toFixed(2))}
                onChange={(e) => editProfile({ surfaceRhPercent: Number(e.target.value) })}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem' }}>
              <span>Surface pressure (hPa)</span>
              <input
                className="input mono"
                type="number"
                step="0.1"
                value={Number(era5.surfacePressureHpa.toFixed(2))}
                onChange={(e) => editProfile({ surfacePressureHpa: Number(e.target.value) })}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem' }}>
              <span>Wind speed (m/s)</span>
              <input
                className="input mono"
                type="number"
                step="0.1"
                value={Number(era5.windSpeedMs.toFixed(2))}
                onChange={(e) => editProfile({ windSpeedMs: Number(e.target.value) })}
              />
            </label>
          </div>
        </article>

        <article className="panel plate">
          <div className="panel-header">
            <div>
              <span className="eyebrow">Audit Reference</span>
              <h3 className="panel-title">Physical Models &amp; DHT11 Uncertainty</h3>
            </div>
          </div>
          <div className="equation-grid">
            <div className="equation-card">
              <strong>Arden Buck (1981) &amp; VPD</strong>
              <code>e_s(T) = 6.1121·exp((18.678 - T/234.5)·T/(257.14+T))
e_a = e_s·(RH/100) · VPD = e_s - e_a</code>
            </div>
            <div className="equation-card">
              <strong>DHT11 RSS Error Propagation</strong>
              <code>σ(e_a) = √[(∂e_a/∂T · 2.0°C)² + (∂e_a/∂RH · 5.0%)²]</code>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
