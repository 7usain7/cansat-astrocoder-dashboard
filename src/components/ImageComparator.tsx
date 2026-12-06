import { useEffect, useRef, useState } from 'react';
import { Eye, Maximize2, X } from 'lucide-react';
import type { CameraFrame, MangroveBedPosition } from '../protocol/types';

interface ImageComparatorProps {
  referenceUrl: string;
  frame: CameraFrame | null;
  bedPositions: MangroveBedPosition[];
  selectedBedId: string | null;
  onSelectBed: (id: string) => void;
}

type CompareMode = 'split' | 'side' | 'overlay';

export function ImageComparator({
  referenceUrl,
  frame,
  bedPositions,
  selectedBedId,
  onSelectBed,
}: ImageComparatorProps) {
  const [mode, setMode] = useState<CompareMode>('split');
  const [splitPct, setSplitPct] = useState(52);
  const [overlayPct, setOverlayPct] = useState(65);
  const [showVignetteCheck, setShowVignetteCheck] = useState(false);
  const [showPins, setShowPins] = useState(true);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const lightboxRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dlg = lightboxRef.current;
    if (!dlg) return;
    if (lightboxOpen && !dlg.open) dlg.showModal();
    else if (!lightboxOpen && dlg.open) dlg.close();
  }, [lightboxOpen]);

  const flightUrl = frame?.imageUrl ?? referenceUrl;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button type="button" className="btn sm" aria-pressed={mode === 'split'} onClick={() => setMode('split')}>
            Split-Slider Wipe
          </button>
          <button type="button" className="btn sm" aria-pressed={mode === 'side'} onClick={() => setMode('side')}>
            Side-by-Side
          </button>
          <button type="button" className="btn sm" aria-pressed={mode === 'overlay'} onClick={() => setMode('overlay')}>
            Overlay Blend
          </button>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn sm"
            aria-pressed={showPins}
            onClick={() => setShowPins((v) => !v)}
          >
            Bed Pins (B1–B12)
          </button>
          <button
            type="button"
            className="btn sm"
            aria-pressed={showVignetteCheck}
            onClick={() => setShowVignetteCheck((v) => !v)}
          >
            <Eye size={14} /> Foam Vignette Check
          </button>
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => setLightboxOpen(true)}
            disabled={!frame}
          >
            <Maximize2 size={14} /> Fullscreen
          </button>
        </div>
      </div>

      {mode === 'side' ? (
        <div className="grid-2">
          <figure>
            <div className="comparator-stage">
              <img className="comparator-img" src={referenceUrl} alt="Reference pre-drop mangrove growing bed orthophoto" />
              {showVignetteCheck && <div className="crosshair-overlay" aria-hidden="true" />}
            </div>
            <figcaption className="muted mono" style={{ fontSize: '0.76rem', marginTop: '6px' }}>
              Reference Orthophoto (Healthy Baseline)
            </figcaption>
          </figure>
          <figure>
            <div className="comparator-stage">
              <img className="comparator-img" src={flightUrl} alt={frame?.label ?? 'Flight downward capture'} />
              {showVignetteCheck && <div className="crosshair-overlay" aria-hidden="true" />}
              {showPins &&
                bedPositions.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={`bed-marker-pin ${b.status} ${selectedBedId === b.id ? 'active' : ''}`}
                    style={{ insetInlineStart: `${b.xPct}%`, insetBlockStart: `${b.yPct}%` }}
                    aria-label={`${b.id}: ${b.status}`}
                    onClick={() => onSelectBed(b.id)}
                  >
                    {b.id}
                  </button>
                ))}
            </div>
            <figcaption className="muted mono" style={{ fontSize: '0.76rem', marginTop: '6px' }}>
              {frame ? `${frame.label} · ${frame.altitudeM} m AGL` : 'No flight capture selected'}
            </figcaption>
          </figure>
        </div>
      ) : (
        <div>
          <div className="comparator-stage">
            <img
              className="comparator-img"
              src={referenceUrl}
              alt="Reference pre-drop mangrove growing bed orthophoto"
            />
            <img
              className="comparator-img"
              src={flightUrl}
              alt={frame?.label ?? 'Flight downward capture'}
              style={
                mode === 'split'
                  ? { clipPath: `inset(0 0 0 ${splitPct}%)` }
                  : { opacity: overlayPct / 100 }
              }
            />

            {mode === 'split' && (
              <div className="comparator-divider" style={{ insetInlineStart: `${splitPct}%` }} aria-hidden="true">
                <div className="comparator-handle">⇄</div>
              </div>
            )}

            {showVignetteCheck && <div className="crosshair-overlay" aria-hidden="true" />}

            {showPins &&
              bedPositions.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`bed-marker-pin ${b.status} ${selectedBedId === b.id ? 'active' : ''}`}
                  style={{ insetInlineStart: `${b.xPct}%`, insetBlockStart: `${b.yPct}%` }}
                  aria-label={`${b.id}: ${b.status}`}
                  onClick={() => onSelectBed(b.id)}
                >
                  {b.id}
                </button>
              ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '10px' }}>
            <label htmlFor="compare-slider" className="mono muted" style={{ fontSize: '0.78rem', minWidth: '170px' }}>
              {mode === 'split'
                ? `Reference / Flight Wipe: ${splitPct}%`
                : `Flight Layer Opacity: ${overlayPct}%`}
            </label>
            <input
              id="compare-slider"
              type="range"
              min={0}
              max={100}
              value={mode === 'split' ? splitPct : overlayPct}
              style={{ flex: 1 }}
              onChange={(e) =>
                mode === 'split'
                  ? setSplitPct(Number(e.target.value))
                  : setOverlayPct(Number(e.target.value))
              }
            />
          </div>
        </div>
      )}

      {showVignetteCheck && (
        <div>
          <p className="muted" style={{ fontSize: '0.8rem' }}>
            SIR / FRR Landing-Foam Corner Vignette Inspector (2.5× optical corner zoom — verify 3 mm base foam ring does not clip frame corners):
          </p>
          <div className="corner-loupes">
            {[
              { label: 'Top-Left Corner', pos: '0% 0%' },
              { label: 'Top-Right Corner', pos: '100% 0%' },
              { label: 'Bottom-Left Corner', pos: '0% 100%' },
              { label: 'Bottom-Right Corner', pos: '100% 100%' },
            ].map((corner) => (
              <div key={corner.label} className="loupe-card">
                <div
                  className="loupe-view"
                  style={{
                    backgroundImage: `url("${flightUrl}")`,
                    backgroundPosition: corner.pos,
                  }}
                />
                <div className="loupe-label">{corner.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <dialog
        ref={lightboxRef}
        className="mission-dialog"
        aria-labelledby="lightbox-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setLightboxOpen(false)}
      >
        <div className="dialog-head">
          <h1 id="lightbox-title">{frame?.label ?? 'Capture Preview'}</h1>
          <button type="button" className="btn sm ghost" onClick={() => setLightboxOpen(false)}>
            <X size={16} /> Close
          </button>
        </div>
        <div className="dialog-body">
          <img
            src={flightUrl}
            alt={frame?.label ?? 'Full frame capture'}
            style={{ width: '100%', borderRadius: '8px', border: '1px solid var(--edge)' }}
          />
          {frame && (
            <p className="mono muted" style={{ fontSize: '0.82rem' }}>
              Altitude {frame.altitudeM} m · Footprint {frame.footprintWidthM} × {frame.footprintHeightM} m · Nadir Tilt {frame.nadirTiltDeg}° · Packet #{frame.matchedSeq ?? '--'}
            </p>
          )}
        </div>
      </dialog>
    </div>
  );
}
