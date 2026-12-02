import { BIOMES, RIVERS, ROADS, WATER_BODIES, WEST_COASTLINE } from '../../data/geography';
import { getHeightmap, pointInPolygon } from '../../terrain/heightmap';
import {
  EraId,
  MapThemeId,
  Point2D,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../../types/world';
import { getDetailPatterns } from './detailPatterns';
import { CRAGGY_CONTINENT_FILL, drawTaperedRiver } from './terrainBaker';
import { MAP_THEMES } from './themes';

interface Cloud {
  x: number;
  y: number;
  rx: number;
  ry: number;
  speed: number;
  alpha: number;
  puffs: Array<{ dx: number; dy: number; r: number }>;
}

interface MicroTree {
  x: number;
  y: number;
  r: number;
  kind: 'pine' | 'oak' | 'golden' | 'dark-pine';
}

interface Ember {
  offsetX: number;
  phase: number;
  speed: number;
  drift: number;
  size: number;
}

interface Eagle {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  speed: number;
  phase: number;
}

interface Ship {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  speed: number;
  phase: number;
}

interface ContourLevel {
  elevation: number;
  isIndex: boolean;
  segments: Float32Array;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function traceSmoothPolyline(ctx: CanvasRenderingContext2D, pts: readonly Point2D[]): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) {
    ctx.lineTo(pts[1][0], pts[1][1]);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
    const my = (pts[i][1] + pts[i + 1][1]) * 0.5;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

let cachedContours: ContourLevel[] | null = null;

/**
 * Generates Norgeskart-grade multi-interval topographic contour lines (14 intervals:
 * delicate intermediate contours every ~800 ft + bold index contours every ~3,200 ft)
 * so every lowland hill, river valley, and mountain spur has crisp topographic structure!
 */
function getTopographicContours(era: EraId): ContourLevel[] {
  if (cachedContours) return cachedContours;

  const hm = getHeightmap(era);
  const step = 3;
  const cols = Math.floor((hm.width - 1) / step);
  const rows = Math.floor((hm.height - 1) / step);
  const levels = [0.09, 0.14, 0.19, 0.24, 0.3, 0.36, 0.43, 0.5, 0.58, 0.66, 0.74, 0.82, 0.9];
  const cellW = (WORLD_WIDTH / hm.width) * step;
  const cellH = (WORLD_HEIGHT / hm.height) * step;

  const out: ContourLevel[] = [];

  for (let li = 0; li < levels.length; li++) {
    const level = levels[li];
    const isIndex = li % 3 === 1;
    const coords: number[] = [];

    for (let r = 0; r < rows - 1; r++) {
      const gy0 = r * step;
      const gy1 = (r + 1) * step;
      for (let c = 0; c < cols - 1; c++) {
        const gx0 = c * step;
        const gx1 = (c + 1) * step;

        const v00 = hm.elevations[gy0 * hm.width + gx0];
        const v10 = hm.elevations[gy0 * hm.width + gx1];
        const v11 = hm.elevations[gy1 * hm.width + gx1];
        const v01 = hm.elevations[gy1 * hm.width + gx0];

        const mask =
          (v00 >= level ? 1 : 0) |
          (v10 >= level ? 2 : 0) |
          (v11 >= level ? 4 : 0) |
          (v01 >= level ? 8 : 0);

        if (mask === 0 || mask === 15) continue;

        const x0 = c * cellW;
        const y0 = r * cellH;
        const interp = (a: number, b: number) => clamp01((level - a) / (b - a + 1e-6));

        const pts: Array<[number, number]> = [];
        if ((v00 >= level) !== (v10 >= level)) pts.push([x0 + interp(v00, v10) * cellW, y0]);
        if ((v10 >= level) !== (v11 >= level)) pts.push([x0 + cellW, y0 + interp(v10, v11) * cellH]);
        if ((v01 >= level) !== (v11 >= level)) pts.push([x0 + interp(v01, v11) * cellW, y0 + cellH]);
        if ((v00 >= level) !== (v01 >= level)) pts.push([x0, y0 + interp(v00, v01) * cellH]);

        if (pts.length >= 2) {
          coords.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
        }
        if (pts.length === 4) {
          coords.push(pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
        }
      }
    }

    out.push({
      elevation: level,
      isIndex,
      segments: new Float32Array(coords),
    });
  }

  cachedContours = out;
  return out;
}

export class LivingWorldLayer {
  private clouds: Cloud[] = [];
  private microTrees: MicroTree[] = [];
  private embers: Ember[] = [];
  private eagles: Eagle[] = [];
  private ships: Ship[] = [];
  private sparkles: Array<{ x: number; y: number; phase: number; speed: number }> = [];
  private marshLights: Array<{ x: number; y: number; phase: number }> = [];
  private lorienMotes: Array<{ x: number; y: number; phase: number; drift: number }> = [];

  constructor() {
    this.initAmbientEntities();
    this.initMicroTrees();
  }

  private initAmbientEntities(): void {
    const rng = createRng(202607);

    for (let i = 0; i < 12; i++) {
      const rx = 55 + rng() * 90;
      const ry = 22 + rng() * 32;
      const puffs: Array<{ dx: number; dy: number; r: number }> = [];
      const puffCount = 4 + Math.floor(rng() * 3);
      for (let p = 0; p < puffCount; p++) {
        puffs.push({
          dx: (rng() - 0.5) * rx * 1.15,
          dy: (rng() - 0.5) * ry * 0.75,
          r: 18 + rng() * 26,
        });
      }
      this.clouds.push({
        x: rng() * (WORLD_WIDTH + 400) - 200,
        y: 80 + rng() * (WORLD_HEIGHT - 220),
        rx,
        ry,
        speed: 4.0 + rng() * 5.5,
        alpha: 0.065 + rng() * 0.075,
        puffs,
      });
    }

    for (let i = 0; i < 20; i++) {
      this.embers.push({
        offsetX: (rng() - 0.5) * 18,
        phase: rng(),
        speed: 0.14 + rng() * 0.16,
        drift: 8 + rng() * 18,
        size: 1.0 + rng() * 1.6,
      });
    }

    this.eagles = [
      { cx: 1175, cy: 495, rx: 46, ry: 26, speed: 0.22, phase: 0.4 },
      { cx: 1152, cy: 525, rx: 32, ry: 22, speed: 0.26, phase: 2.1 },
      { cx: 1218, cy: 865, rx: 52, ry: 28, speed: 0.18, phase: 1.2 },
      { cx: 1418, cy: 1004, rx: 44, ry: 24, speed: 0.2, phase: 3.8 },
    ];

    this.ships = [
      { startX: 562, startY: 514, endX: 350, endY: 536, speed: 0.018, phase: 0.15 },
      { startX: 545, startY: 522, endX: 290, endY: 605, speed: 0.014, phase: 0.68 },
      { startX: 1244, startY: 1176, endX: 1065, endY: 1245, speed: 0.016, phase: 0.42 },
    ];

    for (let i = 0; i < 65; i++) {
      const x = 60 + rng() * 1280;
      const y = 260 + rng() * 1240;
      if (x < 420 || (x < 1260 && y > 1185)) {
        this.sparkles.push({ x, y, phase: rng() * Math.PI * 2, speed: 1.4 + rng() * 1.8 });
      }
    }

    for (let i = 0; i < 12; i++) {
      this.marshLights.push({
        x: 1502 + rng() * 72,
        y: 896 + rng() * 48,
        phase: rng() * Math.PI * 2,
      });
    }

    for (let i = 0; i < 14; i++) {
      this.lorienMotes.push({
        x: 1164 + rng() * 60,
        y: 682 + rng() * 54,
        phase: rng() * Math.PI * 2,
        drift: 4 + rng() * 8,
      });
    }
  }

  private initMicroTrees(): void {
    const rng = createRng(99331);
    const forestBiomes = BIOMES.filter(
      (b) =>
        (b.type === 'forest' || b.type === 'dark-forest' || b.type === 'golden-forest') &&
        b.eraOnly !== 'second-age'
    );

    for (const biome of forestBiomes) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [x, y] of biome.points) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }

      const step = biome.type === 'dark-forest' ? 6.8 : 7.6;
      const kind: MicroTree['kind'] =
        biome.type === 'golden-forest'
          ? 'golden'
          : biome.type === 'dark-forest'
            ? 'dark-pine'
            : biome.id === 'fangorn' || biome.id === 'trollshaws' || biome.id === 'druadan-forest'
              ? 'pine'
              : 'oak';

      for (let y = minY; y <= maxY; y += step) {
        for (let x = minX; x <= maxX; x += step) {
          const tx = x + (rng() - 0.5) * step * 0.9;
          const ty = y + (rng() - 0.5) * step * 0.9;
          if (!pointInPolygon(tx, ty, biome.points)) continue;
          if (rng() < 0.22) continue;
          this.microTrees.push({
            x: tx,
            y: ty,
            r: 1.8 + rng() * 2.1,
            kind,
          });
        }
      }
    }

    // Add scattered countryside copses & riverside trees across Eriador, Shire, Rohan & Gondor (Kolmården charm!)
    for (let i = 0; i < 620; i++) {
      const tx = 620 + rng() * 980;
      const ty = 420 + rng() * 740;
      if (!pointInPolygon(tx, ty, CRAGGY_CONTINENT_FILL)) continue;
      // Cluster into natural 3-5 tree copses
      const copseCount = 2 + Math.floor(rng() * 3);
      for (let k = 0; k < copseCount; k++) {
        this.microTrees.push({
          x: tx + (rng() - 0.5) * 9,
          y: ty + (rng() - 0.5) * 8,
          r: 1.5 + rng() * 1.6,
          kind: ty < 560 && tx > 1020 ? 'pine' : 'oak',
        });
      }
    }

    this.microTrees.sort((a, b) => a.y - b.y);
  }

  public renderWorldLayer(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    era: EraId,
    zoom: number,
    time: number,
    viewMinX: number,
    viewMinY: number,
    viewMaxX: number,
    viewMaxY: number
  ): void {
    const isRelief = themeId === 'relief';

    // 1. High-Zoom Mipmapped Tactile Turf & Surface Grain (eliminates ALL blur at 2x-5.5x zoom!)
    const hiResGrainAlpha = smoothstep(1.35, 2.6, zoom);
    if (isRelief && hiResGrainAlpha > 0.01) {
      this.drawHighZoomSurfaceGrain(ctx, hiResGrainAlpha, viewMinX, viewMinY, viewMaxX, viewMaxY);
    }

    // 2. Norgeskart Multi-Interval Topographic Contours (visible gently at overview, razor-sharp when zoomed in!)
    this.drawContours(ctx, era, themeId, zoom, viewMinX, viewMinY, viewMaxX, viewMaxY);

    // 3. Crisp Vector River & Cased Road Re-Sharpening on Zoom-In
    const vectorCrispAlpha = smoothstep(1.4, 2.2, zoom);
    if (vectorCrispAlpha > 0.02) {
      this.drawCrispZoomRiversAndRoads(ctx, themeId, vectorCrispAlpha, zoom, viewMinX, viewMinY, viewMaxX, viewMaxY);
    }

    // 4. Animated Coastal Surf & Ocean Sunlit Sparkles
    this.drawOceanLife(ctx, themeId, time, zoom, viewMinX, viewMinY, viewMaxX, viewMaxY);

    // 5. Flowing River Shimmer & Waterfalls
    this.drawFlowingRivers(ctx, themeId, time, zoom);

    // 6. Close-Up 2.5D Trees, Countryside Copses & Stone Bridges
    const microAlpha = smoothstep(1.25, 2.15, zoom);
    if (microAlpha > 0.01) {
      this.drawMicroForestCanopies(ctx, themeId, microAlpha, viewMinX, viewMinY, viewMaxX, viewMaxY);
      this.drawStoneBridges(ctx, microAlpha, zoom);
    }

    // 7. Custom Miniature Illustrated 2.5D Landmarks
    const landmarkAlpha = smoothstep(1.25, 2.05, zoom);
    if (landmarkAlpha > 0.01) {
      this.drawMiniatureLandmarks(ctx, themeId, landmarkAlpha, time, viewMinX, viewMinY, viewMaxX, viewMaxY);
    }

    // 8. Living Regional Magic, Swan-Ships, Great Eagles & Soft Mist Clouds
    this.drawRegionalAtmospheres(ctx, time, zoom);
    this.drawSailingShips(ctx, time, zoom);
    this.drawSoaringEagles(ctx, time, zoom);

    const cloudVisibility = 1 - smoothstep(2.4, 3.8, zoom);
    if (cloudVisibility > 0.02) {
      this.drawDriftingClouds(ctx, themeId, time, cloudVisibility);
    }
  }

  private drawHighZoomSurfaceGrain(
    ctx: CanvasRenderingContext2D,
    alpha: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    const patterns = getDetailPatterns(ctx);
    if (!patterns.turfFine) return;

    ctx.save();
    // Clip to continent MINUS inland lakes (evenodd) so lakes stay 100% pure crystal water!
    ctx.beginPath();
    for (let i = 0; i < CRAGGY_CONTINENT_FILL.length; i++) {
      const [x, y] = CRAGGY_CONTINENT_FILL[i];
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    for (const body of WATER_BODIES) {
      for (let i = 0; i < body.points.length; i++) {
        const [x, y] = body.points[i];
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.clip('evenodd');

    const s = 0.14;
    ctx.globalAlpha = alpha * 0.85;
    ctx.scale(s, s);
    ctx.fillStyle = patterns.turfFine;
    const clampedMinY = Math.max(235, minY - 20);
    ctx.fillRect((minX - 20) / s, clampedMinY / s, (maxX - minX + 40) / s, Math.max(0, maxY + 20 - clampedMinY) / s);
    ctx.restore();
  }

  private drawContours(
    ctx: CanvasRenderingContext2D,
    era: EraId,
    themeId: MapThemeId,
    zoom: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    const contours = getTopographicContours(era);
    const isRelief = themeId === 'relief';

    // Index contours visible gently even at overview (0.7x+); intermediate contours bloom in as you zoom!
    const indexAlpha = smoothstep(0.62, 1.2, zoom) * (isRelief ? 0.32 : 0.18);
    const interAlpha = smoothstep(1.05, 1.9, zoom) * (isRelief ? 0.22 : 0.12);
    if (indexAlpha <= 0.01) return;

    const strokeColor =
      themeId === 'dark-atlas'
        ? 'rgba(217, 184, 120, 0.7)'
        : isRelief
          ? 'rgba(104, 72, 38, 0.75)' // Classic Norgeskart warm terracotta-brown contour ink!
          : 'rgba(92, 66, 38, 0.65)';

    ctx.save();
    ctx.strokeStyle = strokeColor;

    // Pass 1: Delicate intermediate contours
    if (interAlpha > 0.01) {
      ctx.globalAlpha = interAlpha;
      ctx.lineWidth = 0.65 / zoom;
      ctx.beginPath();
      for (const level of contours) {
        if (level.isIndex) continue;
        const segs = level.segments;
        for (let i = 0; i < segs.length; i += 4) {
          const x0 = segs[i];
          const y0 = segs[i + 1];
          if (x0 < minX - 24 || x0 > maxX + 24 || y0 < minY - 24 || y0 > maxY + 24) continue;
          ctx.moveTo(x0, y0);
          ctx.lineTo(segs[i + 2], segs[i + 3]);
        }
      }
      ctx.stroke();
    }

    // Pass 2: Thicker Norgeskart Index Contours
    ctx.globalAlpha = indexAlpha;
    ctx.lineWidth = 1.15 / zoom;
    ctx.beginPath();
    for (const level of contours) {
      if (!level.isIndex) continue;
      const segs = level.segments;
      for (let i = 0; i < segs.length; i += 4) {
        const x0 = segs[i];
        const y0 = segs[i + 1];
        if (x0 < minX - 24 || x0 > maxX + 24 || y0 < minY - 24 || y0 > maxY + 24) continue;
        ctx.moveTo(x0, y0);
        ctx.lineTo(segs[i + 2], segs[i + 3]);
      }
    }
    ctx.stroke();

    ctx.restore();
  }

  private drawCrispZoomRiversAndRoads(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    alpha: number,
    zoom: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    const isRelief = themeId === 'relief';
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const palette = MAP_THEMES[themeId];
    // Crisp tapered vector rivers on deep zoom
    for (const river of RIVERS) {
      const p0 = river.points[0];
      const pLast = river.points[river.points.length - 1];
      if (
        Math.max(p0[0], pLast[0]) < minX - 180 ||
        Math.min(p0[0], pLast[0]) > maxX + 180 ||
        Math.max(p0[1], pLast[1]) < minY - 180 ||
        Math.min(p0[1], pLast[1]) > maxY + 180
      ) {
        continue;
      }
      drawTaperedRiver(ctx, river.points, river.widthStart, river.widthEnd, palette, 1.35 / Math.sqrt(zoom));
    }

    // Crisp vector cased roads on deep zoom
    for (const road of ROADS) {
      const kind = road.kind ?? (road.major ? 'highway' : 'road');
      if (kind === 'trail') {
        traceSmoothPolyline(ctx, road.points);
        ctx.strokeStyle = isRelief ? 'rgba(92, 64, 38, 0.75)' : 'rgba(120, 88, 52, 0.6)';
        ctx.lineWidth = 1.6 / zoom;
        ctx.setLineDash([4 / zoom, 4.5 / zoom]);
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }

      const outerPx = (kind === 'highway' ? 4.8 : 3.4) / zoom;
      const innerPx = (kind === 'highway' ? 2.8 : 1.9) / zoom;

      traceSmoothPolyline(ctx, road.points);
      ctx.strokeStyle = themeId === 'dark-atlas' ? '#0d1117' : 'rgba(88, 60, 34, 0.82)';
      ctx.lineWidth = outerPx;
      ctx.stroke();

      traceSmoothPolyline(ctx, road.points);
      ctx.strokeStyle = themeId === 'dark-atlas' ? '#d4a652' : '#f7e6be';
      ctx.lineWidth = innerPx;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawOceanLife(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    time: number,
    zoom: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    ctx.save();

    const wavePulse = (Math.sin(time * 1.4) + 1) * 0.5;
    ctx.strokeStyle =
      themeId === 'dark-atlas'
        ? 'rgba(201, 166, 100, 0.14)'
        : themeId === 'relief'
          ? 'rgba(235, 250, 255, 0.38)'
          : 'rgba(255, 248, 234, 0.2)';
    ctx.lineWidth = (1.8 + wavePulse * 1.1) / Math.max(0.8, Math.sqrt(zoom));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < WEST_COASTLINE.length; i++) {
      const [x, y] = WEST_COASTLINE[i];
      if (i === 0) ctx.moveTo(x - 1.4 - wavePulse * 1.0, y);
      else ctx.lineTo(x - 1.4 - wavePulse * 1.0, y);
    }
    ctx.stroke();

    if (themeId === 'relief') {
      ctx.fillStyle = 'rgba(244, 253, 255, 0.85)';
      for (const sp of this.sparkles) {
        if (sp.x < minX || sp.x > maxX || sp.y < minY || sp.y > maxY) continue;
        const glint = Math.max(0, Math.sin(time * sp.speed + sp.phase) - 0.62) / 0.38;
        if (glint <= 0.02) continue;
        const r = (1.0 + glint * 1.2) / Math.sqrt(zoom);
        ctx.globalAlpha = glint * 0.55;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawFlowingRivers(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    time: number,
    zoom: number
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const flowAlpha = (themeId === 'relief' ? 0.36 : 0.2) * Math.min(1, 0.5 + zoom * 0.25);
    ctx.strokeStyle =
      themeId === 'dark-atlas' ? 'rgba(130, 206, 242, 0.65)' : 'rgba(232, 250, 255, 0.88)';
    ctx.globalAlpha = flowAlpha;
    ctx.setLineDash([6, 22]);
    ctx.lineDashOffset = -time * 13;

    for (const river of RIVERS) {
      if (river.widthEnd < 1.8 || river.points.length < 3) continue;
      ctx.lineWidth = Math.max(0.65, river.widthEnd * 0.24);
      traceSmoothPolyline(ctx, river.points);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    if (zoom > 1.35) {
      const falls: Array<[number, number]> = [
        [1392, 926],
        [1066, 534],
        [1555, 999],
      ];
      const mistPulse = (Math.sin(time * 3.5) + 1) * 0.5;
      for (const [fx, fy] of falls) {
        ctx.globalAlpha = 0.55 * smoothstep(1.35, 2.0, zoom);
        const grad = ctx.createRadialGradient(fx, fy, 0.5, fx, fy, 4.5 + mistPulse * 2);
        grad.addColorStop(0, 'rgba(244, 253, 255, 0.95)');
        grad.addColorStop(1, 'rgba(220, 245, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fx, fy, 4.5 + mistPulse * 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawMicroForestCanopies(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    alpha: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    if (themeId === 'parchment') return;

    ctx.save();
    ctx.globalAlpha = alpha * (themeId === 'relief' ? 0.9 : 0.6);

    for (let i = 0; i < this.microTrees.length; i++) {
      const t = this.microTrees[i];
      if (t.x < minX - 8 || t.x > maxX + 8 || t.y < minY - 8 || t.y > maxY + 8) continue;

      // Ground drop shadow
      ctx.fillStyle = 'rgba(12, 22, 14, 0.3)';
      ctx.beginPath();
      ctx.arc(t.x + t.r * 0.5, t.y + t.r * 0.5, t.r * 0.95, 0, Math.PI * 2);
      ctx.fill();

      if (t.kind === 'pine' || t.kind === 'dark-pine') {
        // Conical Kolmården conifer silhouette!
        ctx.fillStyle = t.kind === 'dark-pine' ? '#1c3a28' : '#2c5b34';
        ctx.beginPath();
        ctx.moveTo(t.x, t.y - t.r * 1.45);
        ctx.lineTo(t.x + t.r * 0.95, t.y + t.r * 0.65);
        ctx.lineTo(t.x - t.r * 0.95, t.y + t.r * 0.65);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = t.kind === 'dark-pine' ? '#325c40' : '#4f884c';
        ctx.beginPath();
        ctx.moveTo(t.x, t.y - t.r * 1.45);
        ctx.lineTo(t.x, t.y + t.r * 0.65);
        ctx.lineTo(t.x - t.r * 0.95, t.y + t.r * 0.65);
        ctx.closePath();
        ctx.fill();
      } else {
        // Lush rounded broadleaf / golden mallorn crown
        ctx.fillStyle = t.kind === 'golden' ? '#c89428' : '#447b3c';
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = t.kind === 'golden' ? '#f2ce68' : '#74b258';
        ctx.beginPath();
        ctx.arc(t.x - t.r * 0.28, t.y - t.r * 0.28, t.r * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawStoneBridges(ctx: CanvasRenderingContext2D, alpha: number, zoom: number): void {
    const bridges: Array<{ x: number; y: number; angle: number }> = [
      { x: 785, y: 560, angle: 0.1 },
      { x: 1530, y: 1034, angle: -0.15 },
      { x: 878, y: 760, angle: 0.5 },
      { x: 1048, y: 964, angle: 0.3 },
    ];
    ctx.save();
    ctx.globalAlpha = alpha * 0.9;
    for (const b of bridges) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      const len = 6.2 / Math.pow(zoom, 0.25);
      ctx.fillStyle = '#e5dcc8';
      ctx.strokeStyle = '#5c4d3b';
      ctx.lineWidth = 0.65;
      ctx.fillRect(-len, -1.5, len * 2, 3.0);
      ctx.strokeRect(-len, -1.5, len * 2, 3.0);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawMiniatureLandmarks(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    alpha: number,
    time: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): void {
    const inView = (x: number, y: number, pad = 30) =>
      x >= minX - pad && x <= maxX + pad && y >= minY - pad && y <= maxY + pad;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (inView(1496, 1030)) {
      ctx.save();
      ctx.translate(1496, 1030);
      ctx.fillStyle = 'rgba(18, 22, 26, 0.36)';
      ctx.beginPath();
      ctx.ellipse(2.5, 2.5, 11.5, 8.5, -0.2, 0, Math.PI * 2);
      ctx.fill();
      const tiers = [
        { r: 10.5, fill: '#d6d2c8' },
        { r: 7.8, fill: '#e8e5dc' },
        { r: 5.0, fill: '#f7f5ef' },
      ];
      for (const tier of tiers) {
        ctx.beginPath();
        ctx.arc(-1, 0, tier.r, -Math.PI * 0.65, Math.PI * 0.65);
        ctx.closePath();
        ctx.fillStyle = tier.fill;
        ctx.fill();
        ctx.strokeStyle = 'rgba(72, 74, 80, 0.55)';
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-2, -1.5);
      ctx.lineTo(10.5, 0);
      ctx.lineTo(-2, 1.5);
      ctx.closePath();
      ctx.fillStyle = '#c9c4b8';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-3.2, 0);
      ctx.lineTo(-1.2, -13.5);
      ctx.lineTo(0.8, 0);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = 'rgba(65, 70, 78, 0.6)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
      ctx.restore();
    }

    if (inView(1724, 992)) {
      ctx.save();
      ctx.translate(1724, 992);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
      ctx.beginPath();
      ctx.ellipse(3, 3, 9, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1b181c';
      ctx.strokeStyle = '#5a433d';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-7.5, 4);
      ctx.lineTo(-4.8, -5);
      ctx.lineTo(-3.4, -15.5);
      ctx.lineTo(-1.5, -11.5);
      ctx.lineTo(1.5, -11.5);
      ctx.lineTo(3.4, -15.5);
      ctx.lineTo(4.8, -5);
      ctx.lineTo(7.5, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const eyePulse = 0.8 + Math.sin(time * 4.4) * 0.2;
      const eyeGrad = ctx.createRadialGradient(0, -13.2, 0.4, 0, -13.2, 6.2 * eyePulse);
      eyeGrad.addColorStop(0, '#fff4b0');
      eyeGrad.addColorStop(0.35, '#ff7b1c');
      eyeGrad.addColorStop(0.75, 'rgba(220, 38, 18, 0.55)');
      eyeGrad.addColorStop(1, 'rgba(220, 38, 18, 0)');
      ctx.fillStyle = eyeGrad;
      ctx.beginPath();
      ctx.arc(0, -13.2, 6.2 * eyePulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1a0500';
      ctx.beginPath();
      ctx.ellipse(0, -13.2, 0.55, 1.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (inView(1664, 1016)) {
      ctx.save();
      ctx.translate(1664, 1016);
      const lavaPulse = 0.75 + Math.sin(time * 3.1) * 0.25;
      ctx.beginPath();
      ctx.moveTo(-13, 6);
      ctx.quadraticCurveTo(-5, -4, -3.2, -9.5);
      ctx.lineTo(3.2, -9.5);
      ctx.quadraticCurveTo(5, -4, 13, 6);
      ctx.closePath();
      ctx.fillStyle = '#2d2424';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, -9.2, 3.6, 1.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 145, 36, ${0.85 * lavaPulse})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 96, 24, ${0.78 * lavaPulse})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0.8, -8.2);
      ctx.quadraticCurveTo(3.5, -2.5, 5.2, 2.5);
      ctx.stroke();
      ctx.restore();
    }

    if (inView(726, 554)) {
      ctx.save();
      ctx.translate(726, 554);
      ctx.fillStyle = '#5c9142';
      ctx.beginPath();
      ctx.arc(0, 3, 10.5, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#79b355';
      ctx.beginPath();
      ctx.arc(-2, 3, 7.5, Math.PI, 0);
      ctx.closePath();
      ctx.fill();

      const doors: Array<[number, number, string]> = [
        [-0.5, -1.5, '#2d7a36'],
        [-5.2, 1.2, '#d4a238'],
        [4.6, 1.2, '#b8482e'],
      ];
      for (const [dx, dy, col] of doors) {
        ctx.beginPath();
        ctx.arc(dx, dy, 1.85, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.strokeStyle = '#efe2be';
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }

      for (let s = 0; s < 3; s++) {
        const p = (time * 0.25 + s * 0.33) % 1;
        ctx.beginPath();
        ctx.arc(1.5 + Math.sin(time + s * 2) * 2 + p * 4, -7 - p * 10, 1.2 + p * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 252, 244, ${(1 - p) * 0.55})`;
        ctx.fill();
      }
      ctx.restore();
    }

    if (inView(1062, 534)) {
      ctx.save();
      ctx.translate(1062, 534);
      ctx.fillStyle = 'rgba(20, 32, 26, 0.32)';
      ctx.beginPath();
      ctx.ellipse(2, 2, 10, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      const roofs: Array<[number, number, number]> = [
        [-4.5, -1, 4.2],
        [1, -4.5, 5.2],
        [5.2, 0, 3.8],
      ];
      for (const [rx, ry, size] of roofs) {
        ctx.fillStyle = '#f2ece0';
        ctx.fillRect(rx - size * 0.5, ry, size, 3.5);
        ctx.beginPath();
        ctx.moveTo(rx - size * 0.7, ry);
        ctx.lineTo(rx, ry - size * 0.85);
        ctx.lineTo(rx + size * 0.7, ry);
        ctx.closePath();
        ctx.fillStyle = '#c9883a';
        ctx.fill();
      }
      ctx.restore();
    }

    if (inView(1088, 898)) {
      ctx.save();
      ctx.translate(1088, 898);
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(34, 34, 38, 0.55)';
      ctx.fill();
      ctx.strokeStyle = '#6c6a66';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#14151a';
      ctx.beginPath();
      ctx.moveTo(-2.6, 2);
      ctx.lineTo(-1.2, -13);
      ctx.lineTo(0, -10.5);
      ctx.lineTo(1.2, -13);
      ctx.lineTo(2.6, 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (inView(1236, 988)) {
      ctx.save();
      ctx.translate(1236, 988);
      ctx.fillStyle = '#6a9148';
      ctx.beginPath();
      ctx.ellipse(0, 2, 10, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e5b842';
      ctx.strokeStyle = '#7a5216';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(0, -5.5);
      ctx.lineTo(6, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (inView(1142, 976)) {
      ctx.save();
      ctx.translate(1142, 976);
      ctx.strokeStyle = '#9aa0a6';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 3, 8.5, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.fillStyle = '#c8ccd0';
      ctx.fillRect(-3, -7.5, 6, 5.5);
      ctx.strokeStyle = '#484d54';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(-3, -7.5, 6, 5.5);
      ctx.restore();
    }

    if (inView(1376, 892)) {
      ctx.save();
      ctx.translate(1376, 892);
      ctx.fillStyle = '#c8c4b8';
      ctx.strokeStyle = '#4f4c44';
      ctx.lineWidth = 0.6;
      for (const sx of [-5.2, 5.2]) {
        ctx.fillRect(sx - 1.7, -9, 3.4, 10);
        ctx.strokeRect(sx - 1.7, -9, 3.4, 10);
        ctx.beginPath();
        ctx.arc(sx, -10.5, 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    if (inView(1608, 938)) {
      ctx.save();
      ctx.translate(1608, 938);
      ctx.fillStyle = '#252328';
      ctx.strokeStyle = '#6c666e';
      ctx.lineWidth = 0.7;
      ctx.fillRect(-8, -3, 16, 4.5);
      ctx.strokeRect(-8, -3, 16, 4.5);
      ctx.fillRect(-9.5, -10, 3.4, 11.5);
      ctx.fillRect(6.1, -10, 3.4, 11.5);
      ctx.restore();
    }

    if (inView(1588, 1036)) {
      ctx.save();
      ctx.translate(1588, 1036);
      const glow = ctx.createRadialGradient(0, -4, 1, 0, -4, 10);
      glow.addColorStop(0, 'rgba(136, 245, 182, 0.55)');
      glow.addColorStop(1, 'rgba(136, 245, 182, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, -4, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b4dec4';
      ctx.beginPath();
      ctx.moveTo(-3, 3);
      ctx.lineTo(0, -10);
      ctx.lineTo(3, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (inView(1538, 386)) {
      ctx.save();
      ctx.translate(1538, 386);
      ctx.fillStyle = '#5c5854';
      ctx.beginPath();
      ctx.moveTo(-11, 5);
      ctx.lineTo(0, -11);
      ctx.lineTo(11, 5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#e8a842';
      ctx.fillRect(-2.2, 0, 4.4, 5);
      ctx.restore();
    }

    if (inView(574, 512)) {
      ctx.save();
      ctx.translate(574, 512);
      ctx.strokeStyle = themeId === 'dark-atlas' ? '#e6dec8' : '#faf6ec';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(2, 0, 7.5, Math.PI * 0.62, Math.PI * 1.38);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  private drawRegionalAtmospheres(ctx: CanvasRenderingContext2D, time: number, zoom: number): void {
    ctx.save();

    for (let s = 0; s < 5; s++) {
      const p = (time * 0.08 + s * 0.2) % 1;
      const sx = 1664 + p * 54 + Math.sin(time * 0.6 + s * 1.7) * 6;
      const sy = 1008 - p * 26;
      const r = 6 + p * 24;
      const smokeGrad = ctx.createRadialGradient(sx, sy, 1, sx, sy, r);
      smokeGrad.addColorStop(0, `rgba(28, 22, 22, ${(1 - p) * 0.26})`);
      smokeGrad.addColorStop(1, 'rgba(28, 22, 22, 0)');
      ctx.fillStyle = smokeGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const em of this.embers) {
      const p = (time * em.speed + em.phase) % 1;
      const ex = 1664 + em.offsetX + p * em.drift + Math.sin(time * 2.5 + em.phase * 10) * 3;
      const ey = 1012 - p * 28;
      ctx.fillStyle = p < 0.4 ? '#ffd262' : '#ff5e1c';
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.9;
      ctx.beginPath();
      ctx.arc(ex, ey, em.size / Math.pow(zoom, 0.3), 0, Math.PI * 2);
      ctx.fill();
    }

    for (const m of this.lorienMotes) {
      const mx = m.x + Math.sin(time * 0.7 + m.phase) * m.drift;
      const my = m.y + Math.cos(time * 0.55 + m.phase) * 4;
      const glow = 0.35 + (Math.sin(time * 2.1 + m.phase) + 1) * 0.32;
      ctx.fillStyle = '#ffe27a';
      ctx.globalAlpha = glow * 0.65;
      ctx.beginPath();
      ctx.arc(mx, my, 1.5 / Math.pow(zoom, 0.3), 0, Math.PI * 2);
      ctx.fill();
    }

    for (const l of this.marshLights) {
      const blink = Math.max(0, Math.sin(time * 1.9 + l.phase));
      if (blink < 0.1) continue;
      ctx.fillStyle = '#a2ffd0';
      ctx.globalAlpha = blink * 0.55;
      ctx.beginPath();
      ctx.arc(l.x, l.y, 1.8 / Math.pow(zoom, 0.3), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawSailingShips(ctx: CanvasRenderingContext2D, time: number, zoom: number): void {
    ctx.save();
    for (const ship of this.ships) {
      const t = (time * ship.speed + ship.phase) % 1;
      const x = ship.startX + (ship.endX - ship.startX) * t;
      const y = ship.startY + (ship.endY - ship.startY) * t;
      const angle = Math.atan2(ship.endY - ship.startY, ship.endX - ship.startX);
      const fade = Math.sin(t * Math.PI);
      const scale = Math.max(0.75, 1.15 / Math.pow(zoom, 0.28));

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = fade * 0.85;

      ctx.strokeStyle = 'rgba(232, 248, 255, 0.52)';
      ctx.lineWidth = 0.85 * scale;
      ctx.beginPath();
      ctx.moveTo(-2 * scale, 0);
      ctx.lineTo(-14 * scale, -3.5 * scale);
      ctx.moveTo(-2 * scale, 0);
      ctx.lineTo(-14 * scale, 3.5 * scale);
      ctx.stroke();

      ctx.fillStyle = '#fffaf0';
      ctx.beginPath();
      ctx.moveTo(4.2 * scale, 0);
      ctx.lineTo(-3.2 * scale, -1.8 * scale);
      ctx.lineTo(-3.2 * scale, 1.8 * scale);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawSoaringEagles(ctx: CanvasRenderingContext2D, time: number, zoom: number): void {
    ctx.save();
    const scale = Math.max(0.7, 1.1 / Math.pow(zoom, 0.3));

    for (const e of this.eagles) {
      const a = time * e.speed + e.phase;
      const x = e.cx + Math.cos(a) * e.rx;
      const y = e.cy + Math.sin(a) * e.ry;
      const vx = -Math.sin(a) * e.rx;
      const vy = Math.cos(a) * e.ry;
      const heading = Math.atan2(vy, vx);
      const wingFlap = Math.sin(time * 4.2 + e.phase) * 1.1;

      ctx.save();
      ctx.translate(x + 9, y + 11);
      ctx.rotate(heading);
      ctx.strokeStyle = 'rgba(12, 18, 20, 0.22)';
      ctx.lineWidth = 1.4 * scale;
      ctx.beginPath();
      ctx.moveTo(-2 * scale, -4.5 * scale);
      ctx.quadraticCurveTo(1.5 * scale, 0, -2 * scale, 4.5 * scale);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(heading);
      ctx.strokeStyle = '#382a1e';
      ctx.lineWidth = 1.45 * scale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo((-2.2 - wingFlap * 0.3) * scale, -4.8 * scale);
      ctx.quadraticCurveTo(2.0 * scale, 0, (-2.2 - wingFlap * 0.3) * scale, 4.8 * scale);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawDriftingClouds(
    ctx: CanvasRenderingContext2D,
    themeId: MapThemeId,
    time: number,
    visibility: number
  ): void {
    ctx.save();
    for (const c of this.clouds) {
      const span = WORLD_WIDTH + 480;
      const cx = ((c.x + time * c.speed + 240) % span) - 240;
      const cy = c.y + Math.sin(time * 0.08 + c.x * 0.01) * 12;

      const shadowA = (themeId === 'dark-atlas' ? c.alpha * 1.1 : c.alpha * 0.8) * visibility;
      for (const p of c.puffs) {
        const sx = cx + p.dx + 24;
        const sy = cy + p.dy + 19;
        const sr = p.r * 1.35;
        const sg = ctx.createRadialGradient(sx, sy, sr * 0.1, sx, sy, sr);
        sg.addColorStop(0, `rgba(14, 28, 38, ${shadowA})`);
        sg.addColorStop(0.55, `rgba(14, 28, 38, ${shadowA * 0.4})`);
        sg.addColorStop(1, 'rgba(14, 28, 38, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }

      const cloudA = (themeId === 'dark-atlas' ? c.alpha * 0.35 : c.alpha * 1.15) * visibility;
      for (const p of c.puffs) {
        const px = cx + p.dx;
        const py = cy + p.dy;
        const pr = p.r * 1.45;
        const cg = ctx.createRadialGradient(px, py, pr * 0.08, px, py, pr);
        if (themeId === 'dark-atlas') {
          cg.addColorStop(0, `rgba(195, 208, 224, ${cloudA})`);
          cg.addColorStop(0.5, `rgba(195, 208, 224, ${cloudA * 0.38})`);
          cg.addColorStop(1, 'rgba(195, 208, 224, 0)');
        } else {
          cg.addColorStop(0, `rgba(255, 253, 248, ${cloudA})`);
          cg.addColorStop(0.48, `rgba(255, 253, 248, ${cloudA * 0.42})`);
          cg.addColorStop(1, 'rgba(255, 253, 248, 0)');
        }
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}
