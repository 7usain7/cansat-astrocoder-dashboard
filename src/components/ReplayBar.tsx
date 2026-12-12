import { Pause, Play, Radio, RotateCcw, Zap } from 'lucide-react';
import type { AnomalyType } from '../adapters/SimulationAdapter';
import { selectActiveSample, useMissionStore } from '../store/missionStore';

interface ReplayBarProps {
  onToggleSimPlay: () => void;
  onChangeSimSpeed: (speed: 1 | 2 | 5) => void;
  onRestartSim: () => void;
  onInjectAnomaly: (type: AnomalyType) => void;
}

export function ReplayBar({
  onToggleSimPlay,
  onChangeSimSpeed,
  onRestartSim,
  onInjectAnomaly,
}: ReplayBarProps) {
  const adapterMode = useMissionStore((s) => s.adapterMode);
  const simPlaying = useMissionStore((s) => s.simPlaying);
  const simSpeed = useMissionStore((s) => s.simSpeed);
  const samples = useMissionStore((s) => s.samples);
  const frames = useMissionStore((s) => s.frames);
  const cursorIndex = useMissionStore((s) => s.cursorIndex);
  const setCursorIndex = useMissionStore((s) => s.setCursorIndex);
  const activeSample = useMissionStore(selectActiveSample);
  const recording = useMissionStore((s) => s.recording);
  if (recording && !samples.length) return null;

  const maxIdx = Math.max(0, samples.length - 1);
  const currentIdx = cursorIndex !== null ? Math.min(cursorIndex, maxIdx) : maxIdx;
  const isLocked = cursorIndex !== null;

  return (
    <section className="replay-bar no-print" aria-label="Mission timeline and playback">
      <div className="replay-bar-inner">
        <div className="replay-controls">
          <button
            type="button"
            className={`btn sm ${isLocked ? '' : 'primary'}`}
            onClick={() => setCursorIndex(isLocked ? null : currentIdx)}
            aria-pressed={!isLocked}
          >
            <Radio size={14} aria-hidden="true" />
            {recording?.simulatedBahrainBay ? (isLocked ? 'Return to final packet' : 'Frozen snapshot') : (isLocked ? 'Jump to Live' : 'Following Live')}
          </button>

          {adapterMode === 'simulation' && (
            <>
              <button
                type="button"
                className="btn sm"
                onClick={onToggleSimPlay}
                aria-label={simPlaying ? 'Pause simulation' : 'Play simulation'}
              >
                {simPlaying ? <Pause size={14} /> : <Play size={14} />}
                {simPlaying ? 'Pause' : 'Play'}
              </button>

              {([1, 2, 5] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  className="btn sm"
                  aria-pressed={simSpeed === spd}
                  onClick={() => onChangeSimSpeed(spd)}
                >
                  {spd}×
                </button>
              ))}

              <button
                type="button"
                className="btn sm ghost"
                onClick={onRestartSim}
                aria-label="Restart simulated flight"
              >
                <RotateCcw size={14} />
                Restart
              </button>
            </>
          )}
        </div>

        <div className="scrubber-wrap">
          <div className="scrubber-track-box">
            <div className="phase-strip" aria-hidden="true">
              {samples.length > 0 &&
                samples.map((s, idx) => (
                  <span
                    key={`${s.seq}-${idx}`}
                    className={`phase-segment ${s.phase}`}
                    style={{ flex: 1 }}
                  />
                ))}
            </div>

            {samples.length > 1 &&
              frames.map((frame) => {
                const idx = samples.findIndex((s) => s.seq === frame.matchedSeq);
                if (idx < 0) return null;
                const leftPct = (idx / maxIdx) * 100;
                return (
                  <span
                    key={frame.id}
                    className="frame-tick"
                    style={{ insetInlineStart: `${leftPct}%` }}
                    title={`${frame.label} @ ${frame.altitudeM} m`}
                  />
                );
              })}

            <input
              type="range"
              className="scrubber-range"
              aria-label="Mission timeline scrubber"
              min={0}
              max={maxIdx}
              value={currentIdx}
              disabled={samples.length === 0}
              onChange={(e) => {
                const next = Number(e.target.value);
                setCursorIndex(next >= maxIdx ? null : next);
              }}
            />
          </div>

          <div className="scrubber-meta">
            <span>
              Packet #{activeSample?.seq ?? 0} of {samples.length} ({activeSample?.phase ?? 'WAIT'})
            </span>
            <span>
              {activeSample
                ? `Alt ${activeSample.altitudeM.toFixed(1)} m · eₐ ${activeSample.waterVapourPressureHpa.toFixed(2)} hPa`
                : 'Awaiting telemetry'}
            </span>
          </div>
        </div>

        {adapterMode === 'simulation' && (
          <div className="replay-controls" role="group" aria-label="SIR/FRR anomaly test injectors">
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => onInjectAnomaly('packet-drop')}
            >
              <Zap size={13} aria-hidden="true" />
              Drop Burst
            </button>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => onInjectAnomaly('high-tilt')}
            >
              <Zap size={13} aria-hidden="true" />
              Gust Tilt
            </button>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => onInjectAnomaly('low-battery')}
            >
              <Zap size={13} aria-hidden="true" />
              9 V Sag
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
