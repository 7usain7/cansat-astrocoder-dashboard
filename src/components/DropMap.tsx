import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { BAHRAIN_BAY_COORDS, GROUND_STATION_COORDS } from '../physics/atmosphere';
import type { DerivedTelemetrySample } from '../protocol/types';

interface DropMapProps {
  bahrainBay?: boolean;
  samples: DerivedTelemetrySample[];
  activeSample: DerivedTelemetrySample | null;
}

type BasemapMode = 'dark' | 'satellite';
type ColorMetric = 'altitude' | 'vapour';

function colorForSample(s: DerivedTelemetrySample, metric: ColorMetric): string {
  if (metric === 'altitude') {
    const frac = Math.min(1, Math.max(0, s.altitudeM / 500));
    return frac > 0.65 ? '#38bdf8' : frac > 0.25 ? '#2dd4bf' : '#ff3750';
  }
  const frac = Math.min(1, Math.max(0, (s.waterVapourPressureHpa - 10) / 14));
  return frac > 0.6 ? '#2dd4bf' : frac > 0.3 ? '#fbbf24' : '#38bdf8';
}

export function DropMap({ samples, activeSample, bahrainBay = false }: DropMapProps) {
  const ground = bahrainBay ? BAHRAIN_BAY_COORDS : GROUND_STATION_COORDS;
  const site = bahrainBay ? 'Bahrain Bay' : 'Ras Sanad';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const dynamicGroupRef = useRef<L.LayerGroup | null>(null);
  const [basemap, setBasemap] = useState<BasemapMode>('dark');
  const [metric, setMetric] = useState<ColorMetric>('altitude');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = L.map(el, {
      center: [ground.lat, ground.lon],
      zoom: 16,
      zoomControl: true,
    });
    mapRef.current = map;

    const group = L.layerGroup().addTo(map);
    dynamicGroupRef.current = group;

    // Marked grey mangrove survey bed polygon (Ras Sanad / Tubli Bay)
    if (!bahrainBay) L.polygon(
      [
        [26.1879, 50.5637],
        [26.1879, 50.5648],
        [26.1867, 50.5648],
        [26.1867, 50.5637],
      ],
      {
        color: '#2dd4bf',
        weight: 2,
        dashArray: '6 4',
        fillColor: '#2dd4bf',
        fillOpacity: 0.12,
      },
    )
      .bindTooltip('Marked Grey Mangrove Growing Beds (B1–B12)')
      .addTo(map);

    // Ground station marker
    L.circleMarker([ground.lat, ground.lon], {
      radius: 7,
      color: '#ffffff',
      weight: 2,
      fillColor: '#38bdf8',
      fillOpacity: 1,
    })
      .bindTooltip('Ground Station & Launch Pad')
      .addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      dynamicGroupRef.current = null;
    };
  }, [ground, bahrainBay]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
    }

    const url =
      basemap === 'dark'
        ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

    const attribution =
      basemap === 'dark'
        ? '&copy; OpenStreetMap &copy; CARTO'
        : 'Tiles &copy; Esri';

    const layer = L.tileLayer(url, { attribution, maxZoom: 19 }).addTo(map);
    tileLayerRef.current = layer;
  }, [basemap, ground]);

  useEffect(() => {
    const group = dynamicGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();

    const gpsSamples = samples.filter((s) => s.hasGpsFix);
    if (gpsSamples.length > 1) {
      for (let i = 1; i < gpsSamples.length; i += 1) {
        const a = gpsSamples[i - 1];
        const b = gpsSamples[i];
        L.polyline(
          [
            [a.lat, a.lon],
            [b.lat, b.lon],
          ],
          {
            color: colorForSample(b, metric),
            weight: 3.5,
            opacity: 0.9,
          },
        ).addTo(group);
      }
    }

    if (activeSample && activeSample.hasGpsFix) {
      // Slant vector from Ground Station to CanSat
      L.polyline(
        [
          [ground.lat, ground.lon],
          [activeSample.lat, activeSample.lon],
        ],
        {
          color: '#a8b5ca',
          weight: 1.5,
          dashArray: '4 4',
        },
      ).addTo(group);

      // Live CanSat position marker
      L.circleMarker([activeSample.lat, activeSample.lon], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: '#ff3750',
        fillOpacity: 1,
      })
        .bindTooltip(
          `CanSat #${activeSample.seq} · ${activeSample.altitudeM.toFixed(1)} m · eₐ ${activeSample.waterVapourPressureHpa.toFixed(2)} hPa`,
        )
        .addTo(group);

      // Predicted landing circle while descending
      if (activeSample.phase === 'DESCENT' && gpsSamples.length >= 4) {
        const prev = gpsSamples[Math.max(0, gpsSamples.length - 4)];
        const dt = Math.max(0.5, activeSample.missionTimeSec - prev.missionTimeSec);
        const sink = Math.max(1.5, -activeSample.verticalVelocityMs);
        const remainingSec = activeSample.altitudeM / sink;
        const dLatPerSec = (activeSample.lat - prev.lat) / dt;
        const dLonPerSec = (activeSample.lon - prev.lon) / dt;
        const predLat = activeSample.lat + dLatPerSec * remainingSec;
        const predLon = activeSample.lon + dLonPerSec * remainingSec;

        L.circle([predLat, predLon], {
          radius: Math.max(15, Math.min(80, activeSample.altitudeM * 0.14)),
          color: '#fbbf24',
          weight: 1.5,
          dashArray: '4 4',
          fillColor: '#fbbf24',
          fillOpacity: 0.14,
        })
          .bindTooltip('Predicted Landing Footprint')
          .addTo(group);
      }
    }
  }, [samples, activeSample, metric, ground]);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className="btn sm" aria-pressed={basemap === 'dark'} onClick={() => setBasemap('dark')}>
            Dark Telemetry
          </button>
          <button type="button" className="btn sm" aria-pressed={basemap === 'satellite'} onClick={() => setBasemap('satellite')}>
            Coastal Satellite
          </button>
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className="btn sm" aria-pressed={metric === 'altitude'} onClick={() => setMetric('altitude')}>
            Track: Altitude
          </button>
          <button type="button" className="btn sm" aria-pressed={metric === 'vapour'} onClick={() => setMetric('vapour')}>
            Track: Vapour eₐ
          </button>
        </div>
      </div>

      {activeSample && !activeSample.hasGpsFix && (
        <div className="pill warn" style={{ marginBottom: '8px', width: 'fit-content' }}>
          GPS: Acquiring Fix (0.0000, 0.0000) — Map centered on {site}
        </div>
      )}

      <div ref={containerRef} className="map-container" aria-label={`${site} drop zone map`} />
    </div>
  );
}
