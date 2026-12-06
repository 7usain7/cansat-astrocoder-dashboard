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
  const packetStats = useMissionStore((s) => s.packetStats);
  const framesCount = useMissionStore((s) => s.frames.length);
  const activeSample = useMissionStore(selectActiveSample);

  const totalExpected = packetStats.received + packetStats.dropped;
  const lossPct =
    totalExpected > 0 ? ((packetStats.dropped / totalExpected) * 100).toFixed(1) : '0.0';

  const vbat = activeSample?.vbatV ?? 0;
  const vbatTone = vbat === 0 ? 'info' : vbat < 7.0 ? 'crit' : vbat < 7.6 ? 'warn' : 'ok';

  const rssi = activeSample?.rssiDbm ?? -99;
  const rssiTone = rssi > -85 ? 'ok' : rssi > -98 ? 'warn' : 'crit';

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
            {sourceLabel}
          </span>

          <span className="pill phase">
            {activeSample ? activeSample.phase : 'STANDBY'}
          </span>

          <span className="pill" aria-label="Mission elapsed time">
            {formatMissionClock(activeSample?.missionTimeSec ?? 0)}
          </span>

          <span className={`pill ${rssiTone}`}>
            <Radio size={14} aria-hidden="true" />
            {activeSample ? `${rssi} dBm · ${activeSample.snrDb.toFixed(1)} dB` : 'No LoRa'} ·{' '}
            {lossPct}% loss
          </span>

          <span className={`pill ${framesCount > 0 || wifiPct > 0 ? 'ok' : 'info'}`}>
            <Wifi size={14} aria-hidden="true" />
            {activeSample?.camState === 'TX_WIFI'
              ? `Wi-Fi ${wifiPct}%`
              : `${framesCount} img`}
          </span>

          <span className={`pill ${vbatTone}`}>
            <Battery size={14} aria-hidden="true" />
            {activeSample ? `${vbat.toFixed(2)} V` : '-- V'}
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
