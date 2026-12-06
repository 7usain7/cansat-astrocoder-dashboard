import { calcCameraFootprintM } from '../physics/atmosphere';
import type { CameraFrame, DerivedTelemetrySample } from '../protocol/types';

export async function fetchEsp32CamCapture(
  endpointUrl: string,
  latestSample: DerivedTelemetrySample | null,
): Promise<CameraFrame> {
  const response = await fetch(endpointUrl, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`ESP32-CAM HTTP ${response.status}`);
  }
  const blob = await response.blob();
  const imageUrl = URL.createObjectURL(blob);
  const altM = latestSample?.altitudeM ?? 0;
  const tiltDeg = latestSample?.nadirTiltDeg ?? 0;
  const footprint = calcCameraFootprintM(altM);
  const nowMs = Date.now();

  return {
    id: `esp32-${nowMs}`,
    label: `ESP32-CAM Wi-Fi · #${latestSample?.seq ?? 'Live'}`,
    source: 'wifi-live',
    cansatMs: latestSample?.cansatMs ?? nowMs,
    missionTimeSec: latestSample?.missionTimeSec ?? 0,
    matchedSeq: latestSample?.seq ?? null,
    altitudeM: Number(altM.toFixed(1)),
    nadirTiltDeg: Number(tiltDeg.toFixed(1)),
    footprintWidthM: footprint.widthM,
    footprintHeightM: footprint.heightM,
    chunksReceived: 1,
    chunksTotal: 1,
    crcValid: true,
    assessable: tiltDeg <= 15,
    imageUrl,
    capturedAtIso: new Date(nowMs).toISOString(),
  };
}
