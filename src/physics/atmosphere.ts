import type {
  DerivedTelemetrySample,
  GroundStationCoords,
  RawTelemetryPacket,
} from '../protocol/types';

export const GROUND_STATION_COORDS: GroundStationCoords = {
  lat: 26.1885,
  lon: 50.5628,
  altM: 2,
};

export const DEFAULT_REFERENCE_P0_HPA = 1016.2;
export const BAHRAIN_BAY_COORDS: GroundStationCoords = { lat: 26.247865, lon: 50.586246, altM: 0 };
export const NADIR_ASSESSABLE_MAX_DEG = 15;
export const OV2640_HFOV_DEG = 53.0;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isValidGpsFix(lat: number, lon: number): boolean {
  return Math.abs(lat) > 0.001 || Math.abs(lon) > 0.001;
}

/**
 * Arden Buck (1981) saturation vapour pressure over liquid water in hPa.
 */
export function calcSaturationVapourPressureHpa(tempC: number): number {
  return 6.1121 * Math.exp((18.678 - tempC / 234.5) * (tempC / (257.14 + tempC)));
}

/**
 * Actual water vapour pressure (e_a) in hPa from temperature and relative humidity.
 */
export function calcWaterVapourPressureHpa(tempC: number, rhPercent: number): number {
  const rhClamped = clamp(rhPercent, 0, 100);
  return calcSaturationVapourPressureHpa(tempC) * (rhClamped / 100);
}

/**
 * Vapour Pressure Deficit (VPD = e_s - e_a) representing the air's drying demand in hPa.
 */
export function calcVpdHpa(tempC: number, rhPercent: number): number {
  const es = calcSaturationVapourPressureHpa(tempC);
  const ea = es * (clamp(rhPercent, 0, 100) / 100);
  return Math.max(0, es - ea);
}

/**
 * Dew point temperature in deg C via Magnus inversion.
 */
export function calcDewPointC(tempC: number, rhPercent: number): number {
  const rhSafe = clamp(rhPercent, 0.5, 100);
  const b = 17.625;
  const c = 243.04;
  const gamma = Math.log(rhSafe / 100) + (b * tempC) / (c + tempC);
  return (c * gamma) / (b - gamma);
}

/**
 * Specific humidity q in g/kg.
 */
export function calcSpecificHumidityGkg(eaHpa: number, pressureHpa: number): number {
  const denom = Math.max(pressureHpa - 0.378 * eaHpa, 1);
  return 1000 * ((0.622 * eaHpa) / denom);
}

/**
 * First-order RSS uncertainty propagation for DHT11 (+/- 2.0 C, +/- 5.0% RH).
 */
export function calcDht11Uncertainty(
  tempC: number,
  rhPercent: number,
  sigmaT = 2.0,
  sigmaRh = 5.0,
): { eaUncertaintyHpa: number; vpdUncertaintyHpa: number } {
  const dt = 0.05;
  const desDt =
    (calcSaturationVapourPressureHpa(tempC + dt) -
      calcSaturationVapourPressureHpa(tempC - dt)) /
    (2 * dt);
  const es = calcSaturationVapourPressureHpa(tempC);
  const rhFrac = clamp(rhPercent, 0, 100) / 100;

  const deaDt = desDt * rhFrac;
  const deaDrh = es * 0.01;
  const eaUncertaintyHpa = Math.hypot(deaDt * sigmaT, deaDrh * sigmaRh);

  const dvpdDt = desDt * (1 - rhFrac);
  const dvpdDrh = -es * 0.01;
  const vpdUncertaintyHpa = Math.hypot(dvpdDt * sigmaT, dvpdDrh * sigmaRh);

  return {
    eaUncertaintyHpa: Number(eaUncertaintyHpa.toFixed(3)),
    vpdUncertaintyHpa: Number(vpdUncertaintyHpa.toFixed(3)),
  };
}

/**
 * International Standard Atmosphere hypsometric barometric altitude above launch reference P0.
 */
export function calcBarometricAltitudeM(
  pressureHpa: number,
  referenceP0Hpa = DEFAULT_REFERENCE_P0_HPA,
): number {
  if (pressureHpa <= 0 || referenceP0Hpa <= 0) return 0;
  return 44330 * (1 - Math.pow(pressureHpa / referenceP0Hpa, 1 / 5.255));
}

/**
 * Computes roll, pitch, yaw, total acceleration, and off-vertical nadir camera tilt from MPU6050.
 * When IMU is idle/standby (|a| < 0.05 g), returns zero tilt with hasImuSignal = false.
 */
export function calcAttitudeAndTilt(
  axG: number,
  ayG: number,
  azG: number,
  prevYawDeg: number,
  gzDps: number,
  dtSec: number,
): {
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  totalAccelG: number;
  nadirTiltDeg: number;
  hasImuSignal: boolean;
} {
  const totalAccelG = Math.hypot(axG, ayG, azG);
  if (totalAccelG < 0.05) {
    return {
      rollDeg: 0,
      pitchDeg: 0,
      yawDeg: prevYawDeg,
      totalAccelG: 0,
      nadirTiltDeg: 0,
      hasImuSignal: false,
    };
  }

  const radToDeg = 180 / Math.PI;
  const rollDeg = Math.atan2(ayG, azG) * radToDeg;
  const pitchDeg = Math.atan2(-axG, Math.hypot(ayG, azG)) * radToDeg;
  const yawRaw = prevYawDeg + gzDps * Math.max(0, dtSec);
  const yawDeg = ((yawRaw % 360) + 360) % 360;
  const cosTilt = clamp(Math.abs(azG) / Math.max(totalAccelG, 1e-6), -1, 1);
  const nadirTiltDeg = Math.acos(cosTilt) * radToDeg;

  return {
    rollDeg,
    pitchDeg,
    yawDeg,
    totalAccelG,
    nadirTiltDeg,
    hasImuSignal: true,
  };
}

/**
 * Downward OV2640 ground footprint (4:3) at given altitude AGL.
 */
export function calcCameraFootprintM(
  altitudeM: number,
  hfovDeg = OV2640_HFOV_DEG,
  aspect = 4 / 3,
): { widthM: number; heightM: number } {
  const alt = Math.max(0, altitudeM);
  const halfAngleRad = ((hfovDeg / 2) * Math.PI) / 180;
  const widthM = 2 * alt * Math.tan(halfAngleRad);
  const heightM = widthM / aspect;
  return {
    widthM: Number(widthM.toFixed(2)),
    heightM: Number(heightM.toFixed(2)),
  };
}

/**
 * Great-circle Haversine surface distance in meters.
 */
export function calcHaversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calcSlantRangeM(groundDistanceM: number, altDiffM: number): number {
  return Math.hypot(groundDistanceM, altDiffM);
}

/**
 * Enriches a raw telemetry packet with all atmospheric, kinematic, and link metrics.
 */
export function deriveTelemetrySample(
  raw: RawTelemetryPacket,
  prevSample: DerivedTelemetrySample | null,
  referenceP0Hpa: number,
  missionStartCansatMs: number,
  groundCoords: GroundStationCoords = GROUND_STATION_COORDS,
): DerivedTelemetrySample {
  const missionTimeSec = Math.max(0, (raw.cansatMs - missionStartCansatMs) / 1000);
  const dtSec = prevSample
    ? Math.max(0.05, (raw.cansatMs - prevSample.cansatMs) / 1000)
    : 0.5;

  const altitudeM = calcBarometricAltitudeM(raw.pressureHpa, referenceP0Hpa);
  const rawVz = prevSample ? (altitudeM - prevSample.altitudeM) / dtSec : 0;
  const verticalVelocityMs = prevSample
    ? 0.65 * rawVz + 0.35 * prevSample.verticalVelocityMs
    : 0;

  const saturationVapourPressureHpa = calcSaturationVapourPressureHpa(raw.tempDhtC);
  const waterVapourPressureHpa = calcWaterVapourPressureHpa(
    raw.tempDhtC,
    raw.rhPercent,
  );
  const vpdHpa = Math.max(0, saturationVapourPressureHpa - waterVapourPressureHpa);
  const dewPointC = calcDewPointC(raw.tempDhtC, raw.rhPercent);
  const specificHumidityGkg = calcSpecificHumidityGkg(
    waterVapourPressureHpa,
    raw.pressureHpa,
  );
  const { eaUncertaintyHpa, vpdUncertaintyHpa } = calcDht11Uncertainty(
    raw.tempDhtC,
    raw.rhPercent,
  );

  const attitude = calcAttitudeAndTilt(
    raw.axG,
    raw.ayG,
    raw.azG,
    prevSample?.yawDeg ?? 0,
    raw.gzDps,
    dtSec,
  );

  const hasGpsFix = isValidGpsFix(raw.lat, raw.lon);
  const groundDistanceM = hasGpsFix
    ? calcHaversineDistanceM(groundCoords.lat, groundCoords.lon, raw.lat, raw.lon)
    : 0;
  const slantRangeM = calcSlantRangeM(groundDistanceM, Math.max(0, altitudeM));
  const hasSeparateBmpTemp =
    raw.sourceFormat !== 'hexstar-api' && raw.sourceFormat !== 'hexstar-csv';

  return {
    ...raw,
    missionTimeSec,
    altitudeM,
    verticalVelocityMs,
    saturationVapourPressureHpa,
    waterVapourPressureHpa,
    vpdHpa,
    dewPointC,
    specificHumidityGkg,
    eaUncertaintyHpa,
    vpdUncertaintyHpa,
    rollDeg: attitude.rollDeg,
    pitchDeg: attitude.pitchDeg,
    yawDeg: attitude.yawDeg,
    nadirTiltDeg: attitude.nadirTiltDeg,
    totalAccelG: attitude.totalAccelG,
    groundDistanceM,
    slantRangeM,
    phase: prevSample?.phase ?? 'PREFLIGHT',
    isNadirAssessable: attitude.hasImuSignal
      ? attitude.nadirTiltDeg <= NADIR_ASSESSABLE_MAX_DEG
      : true,
    dhtBmpDeltaC: raw.tempDhtC - raw.tempBmpC,
    hasGpsFix,
    hasImuSignal: attitude.hasImuSignal,
    hasSeparateBmpTemp,
  };
}
