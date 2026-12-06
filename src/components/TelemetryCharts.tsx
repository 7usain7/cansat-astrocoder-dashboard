import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DerivedTelemetrySample } from '../protocol/types';
import { useMissionStore } from '../store/missionStore';
import { lttbDecimate } from '../utils/decimate';

interface TelemetryChartsProps {
  samples: DerivedTelemetrySample[];
  activeSample: DerivedTelemetrySample | null;
}

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#0e1726',
  border: '1px solid #37435a',
  borderRadius: '8px',
  fontSize: '12px',
  fontFamily: 'IBM Plex Mono, monospace',
};

export function TelemetryCharts({ samples, activeSample }: TelemetryChartsProps) {
  const batteryProfile = useMissionStore((s) => s.batteryProfile);
  const isHexstarBat = batteryProfile === '5v-hexstar';
  const plotted = lttbDecimate(
    samples,
    240,
    (s) => s.missionTimeSec,
    (s) => s.altitudeM,
  );
  const cursorTime = activeSample ? Number(activeSample.missionTimeSec.toFixed(1)) : undefined;

  const data = plotted.map((s) => ({
    t: Number(s.missionTimeSec.toFixed(1)),
    alt: Number(s.altitudeM.toFixed(1)),
    vz: Number(s.verticalVelocityMs.toFixed(2)),
    ea: Number(s.waterVapourPressureHpa.toFixed(2)),
    es: Number(s.saturationVapourPressureHpa.toFixed(2)),
    vpd: Number(s.vpdHpa.toFixed(2)),
    tDht: Number(s.tempDhtC.toFixed(2)),
    tBmp: Number(s.tempBmpC.toFixed(2)),
    rh: Number(s.rhPercent.toFixed(1)),
    vbat: Number(s.vbatV.toFixed(2)),
    rssi: s.rssiDbm ?? undefined,
    snr: s.snrDb !== null ? Number(s.snrDb.toFixed(1)) : undefined,
  }));

  return (
    <div className="charts-grid-2">
      {/* Chart 1: Altitude & Vertical Speed */}
      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Flight Dynamics</span>
            <h3 className="panel-title">Barometric Altitude &amp; Descent Rate</h3>
          </div>
          <span className="muted mono" style={{ fontSize: '0.76rem' }}>
            Target chute: -6 to -8 m/s
          </span>
        </div>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
              <XAxis dataKey="t" stroke="#a8b5ca" fontSize={11} tickFormatter={(v) => `${v}s`} />
              <YAxis yAxisId="left" stroke="#38bdf8" fontSize={11} unit="m" />
              <YAxis yAxisId="right" orientation="right" stroke="#ff8c9e" fontSize={11} unit="m/s" />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <ReferenceArea yAxisId="right" y1={-8} y2={-6} fill="#2dd4bf" fillOpacity={0.09} />
              {cursorTime !== undefined && (
                <ReferenceLine x={cursorTime} yAxisId="left" stroke="#ffffff" strokeDasharray="4 4" />
              )}
              <Line
                yAxisId="left"
                type="monotone"
                dataKey="alt"
                name="Altitude (m)"
                stroke="#38bdf8"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="vz"
                name="Vz (m/s)"
                stroke="#ff3750"
                strokeWidth={1.8}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </article>

      {/* Chart 2: Water Vapour & VPD */}
      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Primary Science</span>
            <h3 className="panel-title">Water Vapour Pressure (eₐ) &amp; Drying Demand (VPD)</h3>
          </div>
          <span className="muted mono" style={{ fontSize: '0.76rem' }}>
            Buck (1981) · hPa
          </span>
        </div>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
              <XAxis dataKey="t" stroke="#a8b5ca" fontSize={11} tickFormatter={(v) => `${v}s`} />
              <YAxis stroke="#a8b5ca" fontSize={11} unit=" hPa" />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {cursorTime !== undefined && (
                <ReferenceLine x={cursorTime} stroke="#ffffff" strokeDasharray="4 4" />
              )}
              <Line type="monotone" dataKey="ea" name="Vapour eₐ (hPa)" stroke="#2dd4bf" strokeWidth={2.2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="vpd" name="VPD (hPa)" stroke="#fbbf24" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="es" name="Sat eₛ (hPa)" stroke="#64748b" strokeDasharray="4 3" strokeWidth={1.5} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </article>

      {/* Chart 3: Temperature & Relative Humidity */}
      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">DHT11 + BMP180</span>
            <h3 className="panel-title">Temperature &amp; Relative Humidity</h3>
          </div>
          <span className="muted mono" style={{ fontSize: '0.76rem' }}>
            Air vs Internal Board
          </span>
        </div>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
              <XAxis dataKey="t" stroke="#a8b5ca" fontSize={11} tickFormatter={(v) => `${v}s`} />
              <YAxis yAxisId="temp" stroke="#ff8c9e" fontSize={11} unit="°C" />
              <YAxis yAxisId="rh" orientation="right" stroke="#38bdf8" fontSize={11} domain={[0, 100]} unit="%" />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {cursorTime !== undefined && (
                <ReferenceLine x={cursorTime} yAxisId="temp" stroke="#ffffff" strokeDasharray="4 4" />
              )}
              <Line yAxisId="temp" type="monotone" dataKey="tDht" name="DHT11 Temp (°C)" stroke="#ff3750" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line yAxisId="temp" type="monotone" dataKey="tBmp" name="BMP180 Temp (°C)" stroke="#fbbf24" strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
              <Line yAxisId="rh" type="monotone" dataKey="rh" name="RH (%)" stroke="#38bdf8" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </article>

      {/* Chart 4: Battery Rail & LoRa Link */}
      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Power &amp; Radio</span>
            <h3 className="panel-title">
              {isHexstarBat ? '5 V Nominal Rail & LoRa RSSI' : '9 V Battery Rail & LoRa RSSI'}
            </h3>
          </div>
          <span className="muted mono" style={{ fontSize: '0.76rem' }}>
            Brownout floor: {isHexstarBat ? '4.1 V' : '7.0 V'}
          </span>
        </div>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <CartesianGrid stroke="#223048" strokeDasharray="3 3" />
              <XAxis dataKey="t" stroke="#a8b5ca" fontSize={11} tickFormatter={(v) => `${v}s`} />
              <YAxis
                yAxisId="v"
                stroke="#2dd4bf"
                fontSize={11}
                domain={isHexstarBat ? [3.5, 5.5] : [6, 9.5]}
                unit="V"
              />
              <YAxis yAxisId="rssi" orientation="right" stroke="#a855f7" fontSize={11} domain={[-120, -40]} unit=" dBm" />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <ReferenceLine yAxisId="v" y={isHexstarBat ? 4.1 : 7.0} stroke="#ff3750" strokeDasharray="4 4" />
              {cursorTime !== undefined && (
                <ReferenceLine x={cursorTime} yAxisId="v" stroke="#ffffff" strokeDasharray="4 4" />
              )}
              <Line yAxisId="v" type="monotone" dataKey="vbat" name="Battery (V)" stroke="#2dd4bf" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line yAxisId="rssi" type="monotone" dataKey="rssi" name="LoRa RSSI (dBm)" stroke="#a855f7" strokeWidth={1.8} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </article>
    </div>
  );
}
