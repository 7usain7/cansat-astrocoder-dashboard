import type { CameraFrame, ConnectionStatus, Era5ReferenceProfile } from '../protocol/types';

export interface AdapterCallbacks {
  onRawLine: (line: string, rxMs: number) => void;
  onFrame: (frame: CameraFrame) => void;
  onEra5?: (era5: Era5ReferenceProfile) => void;
  onStatus: (status: ConnectionStatus) => void;
}

export interface TelemetryAdapter {
  readonly id: 'simulation' | 'serial' | 'websocket' | 'replay';
  readonly label: string;
  connect(callbacks: AdapterCallbacks): Promise<void>;
  disconnect(): Promise<void>;
}
