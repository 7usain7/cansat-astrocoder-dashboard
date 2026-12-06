export type MissionPhase =
  | 'PREFLIGHT'
  | 'ASCENT'
  | 'APOGEE'
  | 'DESCENT'
  | 'TOUCHDOWN'
  | 'RECOVERY';

export type AdapterMode = 'simulation' | 'serial' | 'websocket' | 'replay';

export type BatteryProfile = '5v-hexstar' | '9v-raw';

export type TelemetrySourceFormat = 'ast-csv' | 'hexstar-csv' | 'hexstar-api' | 'json';

export type CameraState = 'IDLE' | 'CAPTURING' | 'TX_WIFI' | 'SAVED_SD' | 'ERROR';

export type ViewId = 'overview' | 'spatial' | 'imagery' | 'science' | 'log';

export interface GroundStationCoords {
  lat: number;
  lon: number;
  altM: number;
}

export interface RawTelemetryPacket {
  seq: number;
  cansatMs: number;
  groundRxMs: number;
  tempDhtC: number;
  rhPercent: number;
  pressureHpa: number;
  tempBmpC: number;
  lat: number;
  lon: number;
  gpsAltM: number;
  gpsSats: number;
  gpsHdop: number;
  axG: number;
  ayG: number;
  azG: number;
  gxDps: number;
  gyDps: number;
  gzDps: number;
  vbatV: number;
  v5RailV: number;
  rssiDbm: number | null;
  snrDb: number | null;
  camState: CameraState;
  camTransferPct: number;
  onboardAltitudeM?: number;
  batteryPercent?: number;
  captureAllowed?: boolean;
  runId?: string;
  sourceFormat?: TelemetrySourceFormat;
  rawLine?: string;
}

export interface DerivedTelemetrySample extends RawTelemetryPacket {
  missionTimeSec: number;
  altitudeM: number;
  verticalVelocityMs: number;
  saturationVapourPressureHpa: number;
  waterVapourPressureHpa: number;
  vpdHpa: number;
  dewPointC: number;
  specificHumidityGkg: number;
  eaUncertaintyHpa: number;
  vpdUncertaintyHpa: number;
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  nadirTiltDeg: number;
  totalAccelG: number;
  groundDistanceM: number;
  slantRangeM: number;
  phase: MissionPhase;
  isNadirAssessable: boolean;
  dhtBmpDeltaC: number;
  hasGpsFix: boolean;
  hasImuSignal: boolean;
  hasSeparateBmpTemp: boolean;
}

export type FrameSource = 'wifi-live' | 'microsd' | 'simulated';

export interface CameraFrame {
  id: string;
  label: string;
  source: FrameSource;
  cansatMs: number;
  missionTimeSec: number;
  matchedSeq: number | null;
  altitudeM: number;
  nadirTiltDeg: number;
  footprintWidthM: number;
  footprintHeightM: number;
  chunksReceived: number;
  chunksTotal: number;
  crcValid: boolean;
  assessable: boolean;
  imageUrl: string;
  capturedAtIso: string;
  notes?: string;
}

export type MangrovePositionStatus = 'healthy' | 'sparse' | 'bare-gap' | 'unassessable';

export interface MangroveBedPosition {
  id: string;
  label: string;
  row: number;
  col: number;
  xPct: number;
  yPct: number;
  status: MangrovePositionStatus;
  canopyScorePct: number;
  notes: string;
  flaggedForGroundVisit: boolean;
}

export interface Era5ReferenceProfile {
  locationName: string;
  timestampIso: string;
  surfaceTempC: number;
  surfaceRhPercent: number;
  surfacePressureHpa: number;
  windSpeedMs: number;
  windDirDeg: number;
  lapseRateCPerKm: number;
  sourceLabel: string;
}

export type AlertSeverity = 'info' | 'warn' | 'critical';

export interface FlightAlert {
  id: string;
  severity: AlertSeverity;
  code: string;
  message: string;
  missionTimeSec: number;
  timestampMs: number;
  acknowledged: boolean;
}

export interface RawLogEntry {
  id: string;
  timestampMs: number;
  line: string;
  status: 'ok' | 'parse-error' | 'crc-error';
  detail?: string;
  seq?: number;
}

export interface PacketStats {
  received: number;
  dropped: number;
  parseErrors: number;
  checksumErrors: number;
  lastRxAtMs: number | null;
  packetRateHz: number;
}

export interface ConnectionStatus {
  state: 'disconnected' | 'connecting' | 'connected' | 'error';
  detail: string;
}
