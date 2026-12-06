import { describe, expect, it } from 'vitest';
import {
  calcAttitudeAndTilt,
  calcBarometricAltitudeM,
  calcCameraFootprintM,
  calcDewPointC,
  calcDht11Uncertainty,
  calcHaversineDistanceM,
  calcSaturationVapourPressureHpa,
  calcSpecificHumidityGkg,
  calcVpdHpa,
  calcWaterVapourPressureHpa,
  deriveTelemetrySample,
  isValidGpsFix,
} from './atmosphere';
import { DEFAULT_REFERENCE_P0_HPA, GROUND_STATION_COORDS } from './atmosphere';

describe('Atmospheric & Kinematic Physics Engine', () => {
  it('computes Arden Buck (1981) saturation vapour pressure accurately', () => {
    expect(calcSaturationVapourPressureHpa(0)).toBeCloseTo(6.112, 2);
    expect(calcSaturationVapourPressureHpa(20)).toBeCloseTo(23.38, 1);
    expect(calcSaturationVapourPressureHpa(25)).toBeCloseTo(31.68, 1);
    expect(calcSaturationVapourPressureHpa(35)).toBeCloseTo(56.24, 1);
  });

  it('computes water vapour pressure e_a, VPD, dew point, and specific humidity', () => {
    const ea = calcWaterVapourPressureHpa(25, 60);
    const vpd = calcVpdHpa(25, 60);
    const td = calcDewPointC(25, 60);
    const q = calcSpecificHumidityGkg(ea, 1013.25);

    expect(ea).toBeCloseTo(19.01, 1);
    expect(vpd).toBeCloseTo(12.67, 1);
    expect(td).toBeCloseTo(16.7, 0);
    expect(q).toBeCloseTo(11.77, 1);
  });

  it('propagates DHT11 +/- 2C and +/- 5% RH uncertainty via RSS', () => {
    const { eaUncertaintyHpa, vpdUncertaintyHpa } = calcDht11Uncertainty(24, 70);
    expect(eaUncertaintyHpa).toBeGreaterThan(2.0);
    expect(eaUncertaintyHpa).toBeLessThan(4.5);
    expect(vpdUncertaintyHpa).toBeGreaterThan(1.0);
  });

  it('computes hypsometric barometric altitude above launch P0', () => {
    expect(calcBarometricAltitudeM(1016.2, 1016.2)).toBeCloseTo(0, 3);
    expect(calcBarometricAltitudeM(958.5, 1016.2)).toBeCloseTo(489, -1);
  });

  it('computes nadir tilt and OV2640 ground footprint', () => {
    const level = calcAttitudeAndTilt(0, 0, 1, 0, 0, 0.5);
    expect(level.nadirTiltDeg).toBeCloseTo(0, 3);
    expect(level.totalAccelG).toBeCloseTo(1, 3);

    const sideways = calcAttitudeAndTilt(1, 0, 0, 0, 0, 0.5);
    expect(sideways.nadirTiltDeg).toBeCloseTo(90, 2);

    const fp = calcCameraFootprintM(100, 53.0, 4 / 3);
    expect(fp.widthM).toBeCloseTo(99.7, 0);
    expect(fp.heightM).toBeCloseTo(74.8, 0);
  });

  it('computes Haversine surface distance', () => {
    const d = calcHaversineDistanceM(26.1885, 50.5628, 26.1895, 50.5628);
    expect(d).toBeCloseTo(111.2, 0);
  });

  it('treats (0,0) GPS and (0,0,0) IMU as acquiring/standby rather than false tilt or Null Island', () => {
    expect(isValidGpsFix(0, 0)).toBe(false);
    expect(isValidGpsFix(26.1885, 50.5628)).toBe(true);

    const standby = calcAttitudeAndTilt(0, 0, 0, 15, 0, 0.5);
    expect(standby.hasImuSignal).toBe(false);
    expect(standby.nadirTiltDeg).toBe(0);

    const sample = deriveTelemetrySample(
      {
        seq: 1675,
        cansatMs: 1796575757671,
        groundRxMs: 1796575758000,
        tempDhtC: 23.5,
        rhPercent: 49,
        pressureHpa: 1012.85,
        tempBmpC: 23.5,
        lat: 0,
        lon: 0,
        gpsAltM: 3.92,
        gpsSats: 0,
        gpsHdop: 99,
        axG: 0,
        ayG: 0,
        azG: 0,
        gxDps: 0,
        gyDps: 0,
        gzDps: 0,
        vbatV: 4.59,
        v5RailV: 4.59,
        rssiDbm: null,
        snrDb: null,
        camState: 'IDLE',
        camTransferPct: 0,
        sourceFormat: 'hexstar-api',
      },
      null,
      DEFAULT_REFERENCE_P0_HPA,
      1796575757671,
      GROUND_STATION_COORDS,
    );

    expect(sample.hasGpsFix).toBe(false);
    expect(sample.groundDistanceM).toBe(0);
    expect(sample.hasImuSignal).toBe(false);
    expect(sample.nadirTiltDeg).toBe(0);
    expect(sample.isNadirAssessable).toBe(true);
    expect(sample.hasSeparateBmpTemp).toBe(false);
  });
});
