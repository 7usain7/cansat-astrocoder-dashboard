import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus } from 'lucide-react';
import { ImageComparator } from '../components/ImageComparator';
import { MangroveGapFlagger } from '../components/MangroveGapFlagger';
import { useMissionStore } from '../store/missionStore';

export function ImageryView() {
  const frames = useMissionStore((s) => s.frames);
  const selectedFrameId = useMissionStore((s) => s.selectedFrameId);
  const setSelectedFrameId = useMissionStore((s) => s.setSelectedFrameId);
  const referenceImageUrl = useMissionStore((s) => s.referenceImageUrl);
  const setReferenceImageUrl = useMissionStore((s) => s.setReferenceImageUrl);
  const bedPositions = useMissionStore((s) => s.bedPositions);
  const updateBedPosition = useMissionStore((s) => s.updateBedPosition);
  const setCursorIndex = useMissionStore((s) => s.setCursorIndex);
  const samples = useMissionStore((s) => s.samples);

  const [assessableOnly, setAssessableOnly] = useState(false);
  const [selectedBedId, setSelectedBedId] = useState<string | null>('B4');

  const handleReferenceUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReferenceImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const visibleFrames = assessableOnly ? frames.filter((f) => f.assessable) : frames;
  const activeFrame =
    visibleFrames.find((f) => f.id === selectedFrameId) ??
    visibleFrames[visibleFrames.length - 1] ??
    frames[frames.length - 1] ??
    null;

  return (
    <div className="view-stack">
      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Secondary Mission · ESP32-CAM &amp; Ground Cover Audit</span>
            <h2 className="panel-title">
              {activeFrame ? activeFrame.label : 'Awaiting Downward Camera Capture'}
            </h2>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <label className="btn sm ghost" style={{ cursor: 'pointer' }}>
              <ImagePlus size={14} aria-hidden="true" />
              <span>Upload Reference Photo</span>
              <input
                type="file"
                accept="image/*"
                className="visually-hidden"
                onChange={(e) => handleReferenceUpload(e.target.files?.[0])}
              />
            </label>
            {activeFrame && (
              <>
                <span className={`pill ${activeFrame.assessable ? 'ok' : 'warn'}`}>
                  {activeFrame.assessable ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                  Tilt {activeFrame.nadirTiltDeg}° ({activeFrame.assessable ? 'Assessable' : 'Unassessable'})
                </span>
                <span className="pill info">
                  {activeFrame.altitudeM} m AGL · {activeFrame.footprintWidthM}×{activeFrame.footprintHeightM} m FOV
                </span>
                <span className="pill">
                  {activeFrame.source === 'wifi-live' ? 'Wi-Fi 16/16 CRC OK' : activeFrame.source.toUpperCase()}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="grid-2" style={{ alignItems: 'start' }}>
          <ImageComparator
            referenceUrl={referenceImageUrl}
            frame={activeFrame}
            bedPositions={bedPositions}
            selectedBedId={selectedBedId}
            onSelectBed={(id) => setSelectedBedId(id)}
          />

          <MangroveGapFlagger
            positions={bedPositions}
            frames={frames}
            selectedBedId={selectedBedId}
            onSelectBed={(id) => setSelectedBedId(id)}
            onUpdatePosition={updateBedPosition}
          />
        </div>
      </article>

      <article className="panel plate">
        <div className="panel-header">
          <div>
            <span className="eyebrow">Clock-Synchronized Frame Gallery</span>
            <h3 className="panel-title">Captured Downward Frames ({visibleFrames.length})</h3>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={assessableOnly}
              onChange={(e) => setAssessableOnly(e.target.checked)}
            />
            Assessable frames only (Nadir tilt ≤ 15°)
          </label>
        </div>

        {visibleFrames.length === 0 ? (
          <p className="muted" style={{ fontSize: '0.86rem' }}>
            No captures recorded yet. Captures trigger automatically during descent or via microSD / ESP32-CAM import.
          </p>
        ) : (
          <div className="filmstrip">
            {visibleFrames.map((frame) => (
              <button
                key={frame.id}
                type="button"
                className="frame-thumb"
                aria-pressed={activeFrame?.id === frame.id}
                onClick={() => {
                  setSelectedFrameId(frame.id);
                  if (frame.matchedSeq !== null) {
                    const idx = samples.findIndex((s) => s.seq === frame.matchedSeq);
                    if (idx >= 0) setCursorIndex(idx);
                  }
                }}
              >
                <img src={frame.imageUrl} alt={frame.label} />
                <div className="mono" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                  {frame.label}
                </div>
                <div className="mono muted" style={{ fontSize: '0.7rem' }}>
                  {frame.altitudeM} m · {frame.nadirTiltDeg}° ·{' '}
                  <span style={{ color: frame.assessable ? 'var(--ok)' : 'var(--warn)' }}>
                    {frame.assessable ? 'OK' : 'TILT'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </article>
    </div>
  );
}
