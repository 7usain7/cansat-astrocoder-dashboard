import type {
  CameraFrame,
  DerivedTelemetrySample,
  Era5ReferenceProfile,
  FlightAlert,
  MangroveBedPosition,
} from '../protocol/types';
import type { Era5Day, SurfaceDay } from '../adapters/weatherReference';
import type { HexstarRecording } from '../adapters/hexstarRecording';

export function triggerBrowserDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTelemetryCsv(samples: DerivedTelemetrySample[]): string {
  const headers = [
    'seq',
    'cansatMs',
    'missionTimeSec',
    'phase',
    'tempDhtC',
    'rhPercent',
    'pressureHpa',
    'tempBmpC',
    'altitudeM',
    'verticalVelocityMs',
    'waterVapourPressureHpa',
    'saturationVapourPressureHpa',
    'vpdHpa',
    'dewPointC',
    'specificHumidityGkg',
    'lat',
    'lon',
    'gpsAltM',
    'gpsSats',
    'axG',
    'ayG',
    'azG',
    'gxDps',
    'gyDps',
    'gzDps',
    'nadirTiltDeg',
    'vbatV',
    'rssiDbm',
    'snrDb',
    'camState',
    'camTransferPct',
  ];

  const rows = [headers.join(',')];
  for (const s of samples) {
    rows.push(
      [
        s.seq,
        Math.round(s.cansatMs),
        s.missionTimeSec.toFixed(2),
        s.phase,
        s.tempDhtC.toFixed(2),
        s.rhPercent.toFixed(1),
        s.pressureHpa.toFixed(2),
        s.tempBmpC.toFixed(2),
        s.altitudeM.toFixed(2),
        s.verticalVelocityMs.toFixed(2),
        s.waterVapourPressureHpa.toFixed(3),
        s.saturationVapourPressureHpa.toFixed(3),
        s.vpdHpa.toFixed(3),
        s.dewPointC.toFixed(2),
        s.specificHumidityGkg.toFixed(2),
        s.lat.toFixed(6),
        s.lon.toFixed(6),
        s.gpsAltM.toFixed(1),
        s.gpsSats,
        s.axG.toFixed(3),
        s.ayG.toFixed(3),
        s.azG.toFixed(3),
        s.gxDps.toFixed(1),
        s.gyDps.toFixed(1),
        s.gzDps.toFixed(1),
        s.nadirTiltDeg.toFixed(2),
        s.vbatV.toFixed(2),
        s.rssiDbm ?? '',
        s.snrDb === null ? '' : s.snrDb.toFixed(1),
        s.camState,
        s.camTransferPct,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return rows.join('\n');
}

export function buildMangroveInspectionCsv(
  positions: MangroveBedPosition[],
  frames: CameraFrame[],
): string {
  const headers = [
    'positionId',
    'label',
    'status',
    'canopyScorePct',
    'flaggedForGroundVisit',
    'notes',
    'assessableFramesCount',
  ];
  const assessableCount = frames.filter((f) => f.assessable).length;
  const rows = [headers.join(',')];
  for (const p of positions) {
    rows.push(
      [
        p.id,
        p.label,
        p.status,
        p.canopyScorePct,
        p.flaggedForGroundVisit ? 'YES' : 'NO',
        p.notes,
        assessableCount,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return rows.join('\n');
}

export function buildMissionJsonBundle(payload: {
  exportedAtIso: string;
  referenceP0Hpa: number;
  era5: Era5ReferenceProfile;
  recording?: HexstarRecording;
  regionalWeather?: { era5: Era5Day; nasaPower: SurfaceDay };
  samples: DerivedTelemetrySample[];
  frames: CameraFrame[];
  bedPositions: MangroveBedPosition[];
  alerts: FlightAlert[];
}): string {
  const sanitizedFrames = payload.frames.map(({ imageUrl: _url, ...rest }) => rest);
  return JSON.stringify(
    {
      mission: 'AstroCoder CanSat Bahrain 2026 · Revision D.1',
      ...payload,
      frames: sanitizedFrames,
    },
    null,
    2,
  );
}
