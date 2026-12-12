import { Battery, Cable, Radio, Wifi } from 'lucide-react';
import { selectActiveSample, useMissionStore } from '../store/missionStore';

interface TopBarProps {
  onOpenConnect: () => void;
}

function formatMissionClock(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `T+${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function TopBar({ onOpenConnect }: TopBarProps) {
  const adapterMode = useMissionStore((s) => s.adapterMode);
  const batteryProfile = useMissionStore((s) => s.batteryProfile);
  const activeRunId = useMissionStore((s) => s.activeRunId);
  const packetStats = useMissionStore((s) => s.packetStats);
  const framesCount = useMissionStore((s) => s.frames.length);
  const activeSample = useMissionStore(selectActiveSample);
  const recording = useMissionStore((s) => s.recording);
  const rawOnly = recording !== null && !activeSample;
  const lastRow = recording?.rows.at(-1);
  const recordedBattery = recording && lastRow?.[recording.columns.indexOf('batteryVoltage')];
  const recordedPercent = recording && lastRow?.[recording.columns.indexOf('batteryPercent')];

  const totalExpected = packetStats.received + packetStats.dropped;
  const lossPct =
    totalExpected > 0 ? ((packetStats.dropped / totalExpected) * 100).toFixed(1) : '0.0';

  const vbat = activeSample?.vbatV ?? 0;
  const warnV = batteryProfile === '5v-hexstar' ? 4.4 : 7.6;
  const critV = batteryProfile === '5v-hexstar' ? 4.1 : 7.0;
  const vbatTone = vbat === 0 ? 'info' : vbat < critV ? 'crit' : vbat < warnV ? 'warn' : 'ok';

  const rssi = activeSample?.rssiDbm ?? null;
  const rssiTone =
    rssi === null ? 'info' : rssi > -85 ? 'ok' : rssi > -98 ? 'warn' : 'crit';

  const isEpochClock = (activeSample?.cansatMs ?? 0) > 1_600_000_000_000;
  const wallClock = isEpochClock && activeSample
    ? new Date(activeSample.cansatMs).toLocaleTimeString('en-GB', { hour12: false })
    : null;

  const wifiPct = activeSample?.camTransferPct ?? 0;
  const sourceLabel =
    adapterMode === 'simulation'
      ? 'SIMULATION'
      : adapterMode === 'serial'
        ? 'USB SERIAL'
        : adapterMode === 'websocket'
          ? 'WEBSOCKET'
          : 'FILE REPLAY';

  return (
    <header className="top-bar">
      <div className="top-bar-inner">
        <div className="brand">
          <img
            src="/patch.webp"
            width={44}
            height={44}
            alt="AstroCoder team patch"
          />
          <div className="brand-title">
            <strong>
              Astro<span>Coder</span> · Mission Control
            </strong>
            <div className="brand-sub">
              <span className="bahrain-flag" aria-hidden="true" />
              <span>CanSat Bahrain 2026 · Rev D.1</span>
            </div>
          </div>
        </div>

        <div className="telemetry-pills">
          <span className="pill info" title="Active telemetry source">
            <span className="pill-dot" aria-hidden="true" />
            {recording?.simulatedBahrainBay ? 'SIMULATED DROP' : sourceLabel}
            {activeRunId ? ` · ${activeRunId}` : ''}
          </span>

          <span className="pill phase">
            {rawOnly ? 'RECORDED' : activeSample?.phase ?? 'STANDBY'}
          </span>

          {rawOnly ? <span className="pill">{recording.rows.length} recorded rows</span> : <span className="pill" aria-label="Mission elapsed time">
            {wallClock
              ? `${wallClock} (${formatMissionClock(activeSample?.missionTimeSec ?? 0)})`
              : formatMissionClock(activeSample?.missionTimeSec ?? 0)}
          </span>}

          <span className={`pill ${rssiTone}`}>
            <Radio size={14} aria-hidden="true" />
            {!activeSample
              ? 'No LoRa'
              : rssi === null
                ? 'Radio: Direct / N/A'
                : `${rssi} dBm · ${activeSample.snrDb !== null ? `${activeSample.snrDb.toFixed(1)} dB` : '--'}`}{' '}
            {!recording && `· ${lossPct}% loss`}
          </span>

          <span className={`pill ${framesCount > 0 || wifiPct > 0 ? 'ok' : 'info'}`}>
            <Wifi size={14} aria-hidden="true" />
            {activeSample?.camState === 'TX_WIFI'
              ? `Wi-Fi ${wifiPct}%`
              : `${framesCount} img`}
          </span>

          <span className={`pill ${vbatTone}`}>
            <Battery size={14} aria-hidden="true" />
            {activeSample
              ? `${vbat.toFixed(2)} V${activeSample.batteryPercent !== undefined ? ` · ${activeSample.batteryPercent.toFixed(0)}%` : ''}`
              : recordedBattery ? `${recordedBattery} V${recordedPercent ? ' · ' + recordedPercent + '%' : ''}` : '-- V'}
          </span>

          <button
            type="button"
            className="btn primary sm no-print"
            onClick={onOpenConnect}
          >
            <Cable size={15} aria-hidden="true" />
            Connect / Import
          </button>
        </div>
      </div>
    </header>
  );
}
