import type { CameraFrame } from '../protocol/types';
import type { AdapterCallbacks, TelemetryAdapter } from './TelemetryAdapter';

export class WebSocketAdapter implements TelemetryAdapter {
  readonly id = 'websocket' as const;
  readonly label = 'Ground-Station WebSocket Bridge';

  private url: string;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private attempts = 0;
  private closedManually = false;

  constructor(url: string) {
    this.url = url;
  }

  async connect(callbacks: AdapterCallbacks): Promise<void> {
    this.closedManually = false;
    this.attempts = 0;
    this.openSocket(callbacks);
  }

  private openSocket(callbacks: AdapterCallbacks): void {
    callbacks.onStatus({ state: 'connecting', detail: `Connecting to ${this.url}...` });
    const ws = new WebSocket(this.url);
    this.socket = ws;

    ws.addEventListener('open', () => {
      this.attempts = 0;
      callbacks.onStatus({ state: 'connected', detail: `WebSocket linked (${this.url})` });
    });

    ws.addEventListener('message', (event) => {
      const rxMs = Date.now();
      const raw = String(event.data ?? '').trim();
      if (!raw) return;

      if (raw.startsWith('{')) {
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (parsed.type === 'image_complete' && typeof parsed.dataUrl === 'string') {
            const frame: CameraFrame = {
              id: String(parsed.id ?? `wifi-${rxMs}`),
              label: String(parsed.label ?? 'Wi-Fi Downlink Capture'),
              source: 'wifi-live',
              cansatMs: Number(parsed.cansatMs ?? rxMs),
              missionTimeSec: Number(parsed.missionTimeSec ?? 0),
              matchedSeq: typeof parsed.matchedSeq === 'number' ? parsed.matchedSeq : null,
              altitudeM: Number(parsed.altitudeM ?? 0),
              nadirTiltDeg: Number(parsed.nadirTiltDeg ?? 0),
              footprintWidthM: Number(parsed.footprintWidthM ?? 0),
              footprintHeightM: Number(parsed.footprintHeightM ?? 0),
              chunksReceived: Number(parsed.chunksReceived ?? 16),
              chunksTotal: Number(parsed.chunksTotal ?? 16),
              crcValid: Boolean(parsed.crcValid ?? true),
              assessable: Number(parsed.nadirTiltDeg ?? 0) <= 15,
              imageUrl: parsed.dataUrl,
              capturedAtIso: new Date(rxMs).toISOString(),
            };
            callbacks.onFrame(frame);
            return;
          }
        } catch {
          // Fall through to standard telemetry parser for diagnostic logging
        }
      }

      callbacks.onRawLine(raw, rxMs);
    });

    ws.addEventListener('close', () => {
      if (this.closedManually) {
        callbacks.onStatus({ state: 'disconnected', detail: 'WebSocket disconnected' });
        return;
      }
      if (this.attempts < 5) {
        this.attempts += 1;
        const delayMs = Math.min(8000, 750 * Math.pow(2, this.attempts - 1));
        callbacks.onStatus({
          state: 'connecting',
          detail: `WebSocket closed — retrying (${this.attempts}/5)...`,
        });
        this.reconnectTimer = window.setTimeout(() => this.openSocket(callbacks), delayMs);
      } else {
        callbacks.onStatus({ state: 'error', detail: 'WebSocket connection lost after 5 retries' });
      }
    });

    ws.addEventListener('error', () => {
      callbacks.onStatus({ state: 'error', detail: `WebSocket error on ${this.url}` });
    });
  }

  async disconnect(): Promise<void> {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
  }
}
