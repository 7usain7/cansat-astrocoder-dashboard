import type { MangroveBedPosition } from '../protocol/types';

export const DEFAULT_MANGROVE_BED_POSITIONS: MangroveBedPosition[] = [
  { id: 'B1', label: 'Bed B1 · North Tidal Edge', row: 0, col: 0, xPct: 26, yPct: 29, status: 'healthy', canopyScorePct: 92, notes: 'Dense Avicennia marina crown', flaggedForGroundVisit: false },
  { id: 'B2', label: 'Bed B2 · North Inner', row: 0, col: 1, xPct: 42, yPct: 29, status: 'sparse', canopyScorePct: 54, notes: 'Smaller seedling crown vs ref', flaggedForGroundVisit: true },
  { id: 'B3', label: 'Bed B3 · North Mid', row: 0, col: 2, xPct: 58, yPct: 29, status: 'healthy', canopyScorePct: 88, notes: 'Healthy foliage coverage', flaggedForGroundVisit: false },
  { id: 'B4', label: 'Bed B4 · North East', row: 0, col: 3, xPct: 74, yPct: 29, status: 'bare-gap', canopyScorePct: 8, notes: 'Visibly bare mudflat — inspect sediment & tide line', flaggedForGroundVisit: true },
  { id: 'B5', label: 'Bed B5 · Center West', row: 1, col: 0, xPct: 26, yPct: 50, status: 'healthy', canopyScorePct: 90, notes: 'Strong canopy continuity', flaggedForGroundVisit: false },
  { id: 'B6', label: 'Bed B6 · Center Inner W', row: 1, col: 1, xPct: 42, yPct: 50, status: 'healthy', canopyScorePct: 86, notes: 'Normal growth', flaggedForGroundVisit: false },
  { id: 'B7', label: 'Bed B7 · Center Inner E', row: 1, col: 2, xPct: 58, yPct: 50, status: 'bare-gap', canopyScorePct: 6, notes: 'Seedling missing vs reference baseline', flaggedForGroundVisit: true },
  { id: 'B8', label: 'Bed B8 · Center East', row: 1, col: 3, xPct: 74, yPct: 50, status: 'healthy', canopyScorePct: 94, notes: 'Dense mature foliage', flaggedForGroundVisit: false },
  { id: 'B9', label: 'Bed B9 · South West', row: 2, col: 0, xPct: 26, yPct: 71, status: 'sparse', canopyScorePct: 48, notes: 'Thin canopy — check drying demand correlation', flaggedForGroundVisit: true },
  { id: 'B10', label: 'Bed B10 · South Inner W', row: 2, col: 1, xPct: 42, yPct: 71, status: 'healthy', canopyScorePct: 89, notes: 'Healthy cluster', flaggedForGroundVisit: false },
  { id: 'B11', label: 'Bed B11 · South Inner E', row: 2, col: 2, xPct: 58, yPct: 71, status: 'bare-gap', canopyScorePct: 11, notes: 'Bare gap adjacent to drainage runnel', flaggedForGroundVisit: true },
  { id: 'B12', label: 'Bed B12 · South East', row: 2, col: 3, xPct: 74, yPct: 71, status: 'healthy', canopyScorePct: 91, notes: 'Healthy growth', flaggedForGroundVisit: false },
];

export interface SyntheticCaptureParams {
  altitudeM: number;
  tiltDeg: number;
  label: string;
  showGaps: boolean;
  seedOffset: number;
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function drawMangroveCluster(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  density: 'healthy' | 'sparse' | 'bare',
  rand: () => number,
): void {
  if (density === 'bare') {
    // Exposed wet silt & tidal ring
    ctx.fillStyle = 'rgba(42, 34, 28, 0.55)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius * 0.65, radius * 0.5, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 85, 108, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.75, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }

  const count = density === 'healthy' ? 14 : 6;
  const spread = density === 'healthy' ? radius : radius * 0.68;

  // Canopy shadow
  ctx.fillStyle = 'rgba(7, 15, 11, 0.45)';
  ctx.beginPath();
  ctx.arc(cx + 3, cy + 4, spread * 0.92, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < count; i += 1) {
    const angle = rand() * Math.PI * 2;
    const dist = rand() * spread * 0.62;
    const lx = cx + Math.cos(angle) * dist;
    const ly = cy + Math.sin(angle) * dist;
    const lr = spread * (0.28 + rand() * 0.26);
    const shade = density === 'healthy' ? 88 + Math.floor(rand() * 44) : 72 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${Math.floor(shade * 0.42)}, ${shade + 22}, ${Math.floor(shade * 0.52)})`;
    ctx.beginPath();
    ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    ctx.fill();
  }
}

function makeFallbackSvgUri(label: string, subtitle: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
    <rect width="640" height="480" fill="#17241e"/>
    <rect x="96" y="88" width="448" height="304" fill="none" stroke="#ecf0f7" stroke-dasharray="8 6" stroke-width="2"/>
    <text x="320" y="232" fill="#ecf0f7" font-family="monospace" font-size="18" text-anchor="middle">${label}</text>
    <text x="320" y="260" fill="#a8b5ca" font-family="monospace" font-size="13" text-anchor="middle">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function generateMangroveBedImage(params: SyntheticCaptureParams): string {
  if (typeof document === 'undefined') {
    return makeFallbackSvgUri(params.label, `${params.altitudeM.toFixed(0)}m AGL`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return makeFallbackSvgUri(params.label, `${params.altitudeM.toFixed(0)}m AGL`);
  }

  const rand = seededRand(1212 + params.seedOffset);

  // Coastal Ras Sanad mudflat & Tubli shallow water background
  const bg = ctx.createLinearGradient(0, 0, 640, 480);
  bg.addColorStop(0, '#122933');
  bg.addColorStop(0.28, '#263833');
  bg.addColorStop(0.65, '#3b3f33');
  bg.addColorStop(1, '#2b322b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 640, 480);

  // Subtle intertidal creek channel
  ctx.strokeStyle = 'rgba(20, 64, 84, 0.72)';
  ctx.lineWidth = 34;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-20, 92);
  ctx.bezierCurveTo(180, 38, 360, 128, 660, 66);
  ctx.stroke();

  // Apply perspective scale & slight tilt distortion by altitude
  ctx.save();
  const zoomFactor =
    params.altitudeM <= 0
      ? 1
      : Math.max(0.72, Math.min(1.18, 1.06 - (params.altitudeM - 95) * 0.0008));
  const rotationRad = ((params.tiltDeg * 0.28) * Math.PI) / 180;
  ctx.translate(320, 240);
  ctx.rotate(rotationRad);
  ctx.scale(zoomFactor, zoomFactor);
  ctx.translate(-320, -240);

  // Marked growing bed perimeter + corner fiducials
  ctx.fillStyle = 'rgba(58, 56, 44, 0.45)';
  ctx.fillRect(108, 92, 424, 296);

  ctx.strokeStyle = 'rgba(236, 240, 247, 0.75)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.strokeRect(108, 92, 424, 296);
  ctx.setLineDash([]);

  // Grid lines across planting bed
  ctx.strokeStyle = 'rgba(236, 240, 247, 0.16)';
  ctx.lineWidth = 1;
  for (let c = 1; c < 4; c += 1) {
    const x = 108 + (424 / 4) * c;
    ctx.beginPath();
    ctx.moveTo(x, 92);
    ctx.lineTo(x, 388);
    ctx.stroke();
  }
  for (let r = 1; r < 3; r += 1) {
    const y = 92 + (296 / 3) * r;
    ctx.beginPath();
    ctx.moveTo(108, y);
    ctx.lineTo(532, y);
    ctx.stroke();
  }

  // Draw 12 marked planting positions
  for (const pos of DEFAULT_MANGROVE_BED_POSITIONS) {
    const px = (pos.xPct / 100) * 640;
    const py = (pos.yPct / 100) * 480;
    const density = !params.showGaps
      ? 'healthy'
      : pos.status === 'bare-gap'
        ? 'bare'
        : pos.status === 'sparse'
          ? 'sparse'
          : 'healthy';

    drawMangroveCluster(ctx, px, py, 28, density, rand);

    // Subtle ground stake label
    ctx.fillStyle = 'rgba(9, 15, 27, 0.72)';
    ctx.fillRect(px - 14, py + 23, 28, 14);
    ctx.fillStyle = '#ecf0f7';
    ctx.font = '600 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(pos.id, px, py + 33);
  }

  ctx.restore();

  // Realistic OV2640 sensor speckle
  ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
  for (let i = 0; i < 480; i += 1) {
    ctx.fillRect(rand() * 640, rand() * 480, 1.5, 1.5);
  }

  // Very subtle optical corner rolloff for landing-foam vignette check
  const vignette = ctx.createRadialGradient(320, 240, 190, 320, 240, 415);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(6, 10, 18, 0.24)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 640, 480);

  // Subtle camera telemetry HUD stamp in bottom bar
  ctx.fillStyle = 'rgba(9, 15, 27, 0.78)';
  ctx.fillRect(0, 454, 640, 26);
  ctx.fillStyle = '#ecf0f7';
  ctx.font = '500 11px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`AST-CAM OV2640 · ${params.label} · ALT ${params.altitudeM.toFixed(0)}m · TILT ${params.tiltDeg.toFixed(1)}°`, 12, 471);

  return canvas.toDataURL('image/png');
}
