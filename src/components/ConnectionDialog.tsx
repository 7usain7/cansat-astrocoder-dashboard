import { useEffect, useRef, useState } from 'react';
import { Camera, FileUp, Radio, RefreshCw, Usb, Wifi, X } from 'lucide-react';
import { fetchEsp32CamCapture } from '../adapters/Esp32CamAdapter';
import {
  importMicroSdFrames,
  parseEra5BaselineText,
  parseImportedTelemetryLines,
} from '../adapters/FileImportAdapter';
import { isWebSerialSupported } from '../adapters/WebSerialAdapter';
import { readHexstarFolder, type TelemetryImport } from '../adapters/hexstarRecording';
import { workspaceRecordings } from '../adapters/workspaceRecording';
import type { BatteryProfile } from '../protocol/types';
import { selectActiveSample, useMissionStore } from '../store/missionStore';

interface ConnectionDialogProps {
  open: boolean;
  onClose: () => void;
  onLoadReplay: (data: TelemetryImport, label: string) => void;
  onUseSimulation: () => void;
  onOpenBahrainBay: () => void;
  onConnectSerial: (baudRate: number) => Promise<void>;
  onConnectWebSocket: (url: string) => Promise<void>;
}

type ModalTab = 'simulation' | 'serial' | 'network' | 'import';

export function ConnectionDialog({
  open,
  onClose,
  onLoadReplay,
  onUseSimulation,
  onOpenBahrainBay,
  onConnectSerial,
  onConnectWebSocket,
}: ConnectionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  const [tab, setTab] = useState<ModalTab>('simulation');
  const [baudRate, setBaudRate] = useState(115200);
  const [wsUrl, setWsUrl] = useState('ws://localhost:8765');
  const [camUrl, setCamUrl] = useState('http://192.168.4.1/capture');
  const [feedback, setFeedback] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const connectionStatus = useMissionStore((s) => s.connectionStatus);
  const referenceP0Hpa = useMissionStore((s) => s.referenceP0Hpa);
  const clockOffsetMs = useMissionStore((s) => s.clockOffsetMs);
  const samples = useMissionStore((s) => s.samples);
  const activeSample = useMissionStore(selectActiveSample);

  const setReferenceP0Hpa = useMissionStore((s) => s.setReferenceP0Hpa);
  const setClockOffsetMs = useMissionStore((s) => s.setClockOffsetMs);
  const addFrame = useMissionStore((s) => s.addFrame);
  const addFrames = useMissionStore((s) => s.addFrames);
  const setEra5 = useMissionStore((s) => s.setEra5);

  const [p0Input, setP0Input] = useState(String(referenceP0Hpa));
  const [offsetInput, setOffsetInput] = useState(String(clockOffsetMs));
  const [pasteText, setPasteText] = useState('');

  const batteryProfile = useMissionStore((s) => s.batteryProfile);
  const setBatteryProfile = useMissionStore((s) => s.setBatteryProfile);
  const tareGroundQnh = useMissionStore((s) => s.tareGroundQnh);

  useEffect(() => {
    setP0Input(String(referenceP0Hpa));
  }, [referenceP0Hpa]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const isOutside = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dlg = dialogRef.current;
    if (!dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const showReplay = (parsed: TelemetryImport, label: string) => {
    if (!parsed.lines.length && !parsed.recording?.rows.length) {
      setFeedback('No AstroCoder or Hexstar telemetry rows found.');
      return;
    }
    onLoadReplay(parsed, label);
    if (parsed.recording) {
      setFeedback(`Loaded ${parsed.recording.rows.length} recorded rows.`);
      onClose();
    } else {
      setFeedback(`Loaded ${parsed.lines.length} entries from ${label} (${parsed.rejectedCount} skipped).`);
    }
  };

  const handleTelemetryFiles = async (files: File[], folder = false) => {
    if (!files.length) return;
    setBusy(true);
    setFeedback('');
    try {
      const parsed = folder
        ? await readHexstarFolder(files)
        : parseImportedTelemetryLines(await files[0].text(), Number(offsetInput) || 0);
      showReplay(parsed, parsed.recording?.code ?? files[0].name);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to import telemetry file.');
    } finally {
      setBusy(false);
    }
  };

  const handlePastedImport = () => {
    try {
      showReplay(parseImportedTelemetryLines(pasteText, Number(offsetInput) || 0), 'pasted capture');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not read the pasted telemetry.');
    }
  };

  const handleMicroSdImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setFeedback('');
    try {
      const imported = await importMicroSdFrames(files, samples, Number(offsetInput) || 0);
      addFrames(imported);
      setFeedback(`Imported & paired ${imported.length} microSD image(s) with flight telemetry.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to import microSD images.');
    } finally {
      setBusy(false);
    }
  };

  const handleEra5File = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const era5 = parseEra5BaselineText(text);
      setEra5(era5);
      setFeedback(`Loaded ERA5 baseline: ${era5.surfaceTempC}°C / ${era5.surfaceRhPercent}% RH.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Invalid ERA5 file format.');
    } finally {
      setBusy(false);
    }
  };

  const handleFetchCamFrame = async () => {
    setBusy(true);
    setFeedback('');
    try {
      const frame = await fetchEsp32CamCapture(camUrl, activeSample);
      addFrame(frame);
      setFeedback(`Captured live ESP32-CAM frame at ${frame.altitudeM} m AGL.`);
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? `${err.message} — ensure ESP32-CAM CORS header is enabled and reachable.`
          : 'Could not fetch ESP32-CAM frame.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="mission-dialog"
      aria-labelledby="connect-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutside(e);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutside(e)) {
          onClose();
        }
      }}
    >
      <div className="dialog-head">
        <div>
          <span className="eyebrow">Hardware &amp; Data Sources</span>
          <h1 id="connect-dialog-title">Connect CanSat or Import Flight Logs</h1>
        </div>
        <button
          type="button"
          className="btn sm ghost"
          aria-label="Close connection dialog"
          onClick={onClose}
        >
          <X size={16} />
          Close
        </button>
      </div>

      <div className="dialog-body">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} role="tablist" aria-label="Connection methods">
          <button type="button" role="tab" className="btn sm" aria-selected={tab === 'simulation'} onClick={() => setTab('simulation')}>
            <RefreshCw size={14} /> Simulation
          </button>
          <button type="button" role="tab" className="btn sm" aria-selected={tab === 'serial'} onClick={() => setTab('serial')}>
            <Usb size={14} /> USB Serial (LoRa)
          </button>
          <button type="button" role="tab" className="btn sm" aria-selected={tab === 'network'} onClick={() => setTab('network')}>
            <Wifi size={14} /> WebSocket &amp; ESP32-CAM
          </button>
          <button type="button" role="tab" className="btn sm" aria-selected={tab === 'import'} onClick={() => setTab('import')}>
            <FileUp size={14} /> File Import &amp; Calibration
          </button>
        </div>

        <div className="pill info" style={{ width: 'fit-content' }}>
          <Radio size={14} /> Status: {connectionStatus.detail}
        </div>

        {tab === 'simulation' && (
          <div className="panel" style={{ padding: '14px' }}>
            <button type="button" className="btn sm" onClick={() => { onOpenBahrainBay(); onClose(); }}>
              Open frozen Bahrain Bay drop
            </button>
            <h2 style={{ fontSize: '1rem', marginBottom: '6px' }}>Ras Sanad 500 m Mangrove Survey Simulation</h2>
            <p className="muted" style={{ fontSize: '0.88rem', marginBottom: '14px' }}>
              Generates realistic DHT11/BMP180/MPU6050/GPS/LoRa telemetry and 5 downward mangrove bed captures using Revision D.1 parameters.
            </p>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onUseSimulation();
                onClose();
              }}
            >
              Switch to / Reset Live Simulation
            </button>
          </div>
        )}

        {tab === 'serial' && (
          <div className="panel" style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h2 style={{ fontSize: '1rem' }}>USB Serial LoRa Ground Receiver (Web Serial API)</h2>
            {!isWebSerialSupported() && (
              <div className="alert-item warn">
                Web Serial requires Chrome or Edge over HTTPS / localhost. Use WebSocket bridge or File Import in this browser.
              </div>
            )}
            <label htmlFor="baud-select" style={{ fontSize: '0.86rem' }}>
              Ground Receiver Baud Rate
            </label>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <select
                id="baud-select"
                className="select"
                value={baudRate}
                onChange={(e) => setBaudRate(Number(e.target.value))}
              >
                <option value={9600}>9600 baud</option>
                <option value={38400}>38400 baud</option>
                <option value={57600}>57600 baud</option>
                <option value={115200}>115200 baud (Recommended)</option>
              </select>
              <button
                type="button"
                className="btn primary"
                disabled={!isWebSerialSupported() || busy}
                onClick={async () => {
                  setBusy(true);
                  setFeedback('');
                  try {
                    await onConnectSerial(baudRate);
                    onClose();
                  } catch (err) {
                    setFeedback(err instanceof Error ? err.message : 'Serial connection cancelled.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Select USB Port &amp; Stream
              </button>
            </div>
            <p className="muted" style={{ fontSize: '0.82rem' }}>
              Expects newline-delimited <code>AST,...</code> CSV or JSON frames (see <code>PROTOCOL.md</code>).
            </p>
          </div>
        )}

        {tab === 'network' && (
          <div className="panel" style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <h2 style={{ fontSize: '1rem', marginBottom: '6px' }}>Ground-Station WebSocket Bridge</h2>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  aria-label="WebSocket URL"
                  className="input"
                  style={{ flex: 1, minWidth: '220px' }}
                  value={wsUrl}
                  onChange={(e) => setWsUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="btn primary"
                  onClick={async () => {
                    await onConnectWebSocket(wsUrl);
                    onClose();
                  }}
                >
                  Connect WebSocket
                </button>
              </div>
              <p className="muted" style={{ fontSize: '0.82rem', marginTop: '8px' }}>
                Laptop A Bridge (Hexstar + ESP32-CAM): run{' '}
                <code>node scripts/hexstar-bridge.mjs</code> and connect to{' '}
                <code>ws://localhost:8765</code>. ESP32-CAM frames can push to{' '}
                <code>POST http://&lt;Laptop-A-IP&gt;:8765/upload-frame</code> or auto-poll via{' '}
                <code>ESP32_CAM_URL=http://192.168.4.1/capture</code>.
              </p>
            </div>

            <div style={{ borderTop: '1px solid var(--edge)', paddingTop: '12px' }}>
              <h2 style={{ fontSize: '1rem', marginBottom: '6px' }}>ESP32-CAM Direct Wi-Fi Capture</h2>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  aria-label="ESP32-CAM capture endpoint"
                  className="input"
                  style={{ flex: 1, minWidth: '220px' }}
                  value={camUrl}
                  onChange={(e) => setCamUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={handleFetchCamFrame}
                >
                  <Camera size={15} /> Pull Live Frame
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'import' && (
          <div className="panel" style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <h2 style={{ fontSize: '1rem', marginBottom: '8px' }}>Post-Flight microSD &amp; ERA5 Import</h2>
              <label className="recording-folder">
                <span>Hexstar session folder</span>
                <input type="file" {...{ webkitdirectory: '' }} multiple disabled={busy}
                  onChange={e => {
                    void handleTelemetryFiles(Array.from(e.target.files ?? []), true);
                    e.target.value = '';
                  }} />
              </label>
              {workspaceRecordings.map(item => (
                <a className="btn sm" key={item.path} href={`?recording=${encodeURIComponent(item.path)}`}>
                  Open {item.name}
                </a>
              ))}
              <div className="grid-3">
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem' }}>
                  <span>Telemetry CSV / JSON</span>
                  <input
                    type="file"
                    accept=".csv,.txt,.json,.log"
                    disabled={busy}
                    onChange={e => {
                      void handleTelemetryFiles(Array.from(e.target.files ?? []));
                      e.target.value = '';
                    }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem' }}>
                  <span>microSD Photos (Batch)</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={(e) => void handleMicroSdImages(e.target.files)}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem' }}>
                  <span>ERA5 Baseline (JSON/CSV)</span>
                  <input
                    type="file"
                    accept=".json,.csv"
                    onChange={(e) => void handleEra5File(e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--edge)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label htmlFor="paste-hexstar" style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                Paste Hexstar API JSON or Raw 13-Col CSV Capture
              </label>
              <textarea
                id="paste-hexstar"
                rows={3}
                className="input mono"
                style={{ fontSize: '0.78rem', resize: 'vertical' }}
                placeholder='Paste {"run":"6717eb73","seq":1675,"events":[...]} or 23.50,1012.85,3.92,...'
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div>
                <button type="button" className="btn sm primary" onClick={handlePastedImport}>
                  Load Pasted Capture
                </button>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--edge)', paddingTop: '12px', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.82rem' }}>
                <span>Launch Reference QNH P₀ (hPa)</span>
                <input
                  className="input mono"
                  type="number"
                  step="0.1"
                  value={p0Input}
                  onChange={(e) => setP0Input(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.82rem' }}>
                <span>Clock Sync Offset (ms)</span>
                <input
                  className="input mono"
                  type="number"
                  step="50"
                  value={offsetInput}
                  onChange={(e) => setOffsetInput(e.target.value)}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.82rem' }}>
                <span>Battery Profile</span>
                <select
                  className="select"
                  value={batteryProfile}
                  onChange={(e) => setBatteryProfile(e.target.value as BatteryProfile)}
                >
                  <option value="5v-hexstar">5 V Hexstar Nominal</option>
                  <option value="9v-raw">9 V Raw Cell</option>
                </select>
              </label>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const p0 = Number(p0Input);
                  const off = Number(offsetInput);
                  if (Number.isFinite(p0)) setReferenceP0Hpa(p0);
                  if (Number.isFinite(off)) setClockOffsetMs(off);
                  setFeedback(`Applied QNH P₀ = ${p0} hPa and clock offset = ${off} ms.`);
                }}
              >
                Apply Calibration
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={!activeSample}
                onClick={() => {
                  const newP0 = tareGroundQnh();
                  if (newP0 !== null) {
                    setP0Input(newP0.toFixed(2));
                    setFeedback(`Tared ground QNH P₀ to ${newP0.toFixed(2)} hPa (0.0 m AGL).`);
                  }
                }}
              >
                Tare Ground QNH (0 m)
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div className="alert-item info" role="status">
            <span>{feedback}</span>
          </div>
        )}
      </div>
    </dialog>
  );
}
