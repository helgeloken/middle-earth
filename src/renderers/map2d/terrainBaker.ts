import {
  BIOMES,
  HILL_RANGES,
  ISLAND_POLYGONS,
  MOUNTAIN_SPINES,
  NUMENOR_POLYGON,
  RIVERS,
  ROADS,
  WATER_BODIES,
  WEST_COASTLINE,
} from '../../data/geography';
import { fbmNoise, getHeightmap, isSecondAgeGeography, pointInPolygon } from '../../terrain/heightmap';
import {
  BiomePolygon,
  EraId,
  HeightmapData,
  HillRange,
  MapThemeId,
  MountainSpine,
  Point2D,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../../types/world';
import { getDetailPatterns } from './detailPatterns';
import { MAP_THEMES, MapThemePalette } from './themes';

/** High-DPI offscreen bake scale (3600x2400) so terrain stays crisp even when zooming in */
export const BAKE_SCALE = 1.5;

const bakedCache = new Map<string, HTMLCanvasElement>();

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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function subdivideOpenPolyline(
  pts: readonly Point2D[],
  jitterRatio: number,
  iterations: number,
  seed: number
): Point2D[] {
  const rng = createRng(seed);
  let current: Point2D[] = pts.slice();
  for (let iter = 0; iter < iterations; iter++) {
    const next: Point2D[] = [current[0]];
    for (let i = 0; i < current.length - 1; i++) {
      const a = current[i];
      const b = current[i + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len > 7) {
        const nx = -dy / len;
        const ny = dx / len;
        const offset = (rng() - 0.5) * len * jitterRatio;
        next.push([(a[0] + b[0]) * 0.5 + nx * offset, (a[1] + b[1]) * 0.5 + ny * offset]);
      }
      next.push(b);
    }
    current = next;
  }
  return current;
}

export function subdivideClosedPolygon(
  pts: readonly Point2D[],
  jitterRatio: number,
  iterations: number,
  seed: number
): Point2D[] {
  const rng = createRng(seed);
  let current: Point2D[] = pts.slice();
  for (let iter = 0; iter < iterations; iter++) {
    const next: Point2D[] = [];
    for (let i = 0; i < current.length; i++) {
      const a = current[i];
      const b = current[(i + 1) % current.length];
      next.push(a);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len > 9) {
        const nx = -dy / len;
        const ny = dx / len;
        const offset = (rng() - 0.5) * len * jitterRatio;
        next.push([(a[0] + b[0]) * 0.5 + nx * offset, (a[1] + b[1]) * 0.5 + ny * offset]);
      }
    }
    current = next;
  }
  return current;
}

export const CRAGGY_WEST_COAST = subdivideOpenPolyline(WEST_COASTLINE, 0.17, 2, 77123);
export const CRAGGY_CONTINENT_FILL: Point2D[] = [
  ...CRAGGY_WEST_COAST,
  [WORLD_WIDTH + 180, WORLD_HEIGHT + 180],
  [WORLD_WIDTH + 180, -180],
];

function traceOpenPath(ctx: CanvasRenderingContext2D, pts: readonly Point2D[]): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
}

function traceClosedPath(ctx: CanvasRenderingContext2D, pts: readonly Point2D[]): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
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
    const midX = (pts[i][0] + pts[i + 1][0]) * 0.5;
    const midY = (pts[i][1] + pts[i + 1][1]) * 0.5;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

/** Subdivides a river polyline via Chaikin smoothing and strokes tapered width from source to mouth */
export function drawTaperedRiver(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point2D[],
  widthStart: number,
  widthEnd: number,
  palette: MapThemePalette,
  casingBoost = 1.25
): void {
  if (pts.length < 2) return;

  // Chaikin curve subdivision for silky smooth river bends
  let smooth: Point2D[] = pts.slice();
  for (let iter = 0; iter < 2; iter++) {
    if (smooth.length < 3) break;
    const next: Point2D[] = [smooth[0]];
    for (let i = 0; i < smooth.length - 1; i++) {
      const a = smooth[i];
      const b = smooth[i + 1];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(smooth[smooth.length - 1]);
    smooth = next;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const n = smooth.length - 1;
  // Pass 1: Bank casing
  ctx.strokeStyle = palette.useReliefPixels ? 'rgba(24, 78, 108, 0.76)' : palette.riverGlow;
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    const w = widthStart * 0.45 + (widthEnd * 0.78 - widthStart * 0.45) * t;
    ctx.lineWidth = w + (palette.useReliefPixels ? casingBoost : 1.6);
    ctx.beginPath();
    ctx.moveTo(smooth[i][0], smooth[i][1]);
    ctx.lineTo(smooth[i + 1][0], smooth[i + 1][1]);
    ctx.stroke();
  }

  // Pass 2: Luminous water core
  ctx.strokeStyle = palette.useReliefPixels ? '#66bce0' : palette.riverStroke;
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    const w = widthStart * 0.45 + (widthEnd * 0.78 - widthStart * 0.45) * t;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(smooth[i][0], smooth[i][1]);
    ctx.lineTo(smooth[i + 1][0], smooth[i + 1][1]);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Swiss / Norwegian (Kartverket Norgeskart) Multi-Directional Relief Shading + Hypsometric Tints
 */
function sampleReliefPixels(
  ctx: CanvasRenderingContext2D,
  heightmap: HeightmapData,
  isSecondAge: boolean
): void {
  const { width, height, elevations, slopes } = heightmap;
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = width;
  smallCanvas.height = height;
  const sctx = smallCanvas.getContext('2d');
  if (!sctx) return;

  const img = sctx.createImageData(width, height);
  const data = img.data;

  // Fast two-pass coastal distance transform for Norgeskart-style stepped marine bathymetry!
  const coastDist = new Uint8Array(width * height);
  coastDist.fill(255);
  for (let i = 0; i < width * height; i++) {
    if (elevations[i] > 0) coastDist[i] = 0;
  }
  for (let gy = 1; gy < height - 1; gy++) {
    for (let gx = 1; gx < width - 1; gx++) {
      const idx = gy * width + gx;
      let d = coastDist[idx];
      if (d === 0) continue;
      d = Math.min(d, coastDist[idx - 1] + 2, coastDist[idx - width] + 2, coastDist[idx - width - 1] + 3);
      coastDist[idx] = d;
    }
  }
  for (let gy = height - 2; gy >= 1; gy--) {
    for (let gx = width - 2; gx >= 1; gx--) {
      const idx = gy * width + gx;
      let d = coastDist[idx];
      if (d === 0) continue;
      d = Math.min(d, coastDist[idx + 1] + 2, coastDist[idx + width] + 2, coastDist[idx + width + 1] + 3);
      coastDist[idx] = d;
    }
  }

  // Primary NW sun + secondary WSW warm grazing light + NE sky fill (classic Swiss/Norwegian cartography)
  const l1x = -0.68;
  const l1y = -0.55;
  const l1z = 0.48;
  const l2x = -0.82;
  const l2y = 0.25;
  const l2z = 0.51;

  for (let gy = 0; gy < height; gy++) {
    const wy = (gy / height) * WORLD_HEIGHT;
    for (let gx = 0; gx < width; gx++) {
      const wx = (gx / width) * WORLD_WIDTH;
      const idx = gy * width + gx;
      const h = elevations[idx];
      const pIdx = idx * 4;

      if (h <= 0) {
        // Crisp Norgeskart / Illustrated marine bathymetry bands + subtle sea texture
        const cd = coastDist[idx];
        const swell = (fbmNoise(wx * 0.018, wy * 0.018, 3) - 0.5) * 10;
        let r: number;
        let g: number;
        let b: number;

        if (cd <= 5) {
          // Luminous shallow turquoise littoral zone
          r = 134 + swell;
          g = 204 + swell;
          b = 216 + swell * 0.6;
        } else if (cd <= 14) {
          // Inner coastal shelf
          r = 88 + swell;
          g = 166 + swell;
          b = 194 + swell * 0.7;
        } else if (cd <= 32) {
          // Outer continental shelf
          r = 56 + swell * 0.8;
          g = 128 + swell * 0.8;
          b = 166 + swell * 0.7;
        } else {
          // Deep Belegaer sapphire with gentle depth gradient
          const deepT = clamp01((cd - 32) / 140);
          r = 42 * (1 - deepT) + 22 * deepT + swell * 0.6;
          g = 104 * (1 - deepT) + 64 * deepT + swell * 0.7;
          b = 146 * (1 - deepT) + 102 * deepT + swell * 0.7;
        }

        data[pIdx] = Math.min(255, Math.max(0, Math.round(r)));
        data[pIdx + 1] = Math.min(255, Math.max(0, Math.round(g)));
        data[pIdx + 2] = Math.min(255, Math.max(0, Math.round(b)));
        data[pIdx + 3] = 255;
        continue;
      }

      // Multi-directional relief hillshade with crisp micro-terrain grain
      const microGrain = (fbmNoise(wx * 0.14, wy * 0.14, 3) - 0.5) * 0.12;
      const dzdx = slopes[idx * 2] * 16.5 + microGrain * 0.28;
      const dzdy = slopes[idx * 2 + 1] * 16.5 + microGrain * 0.28;
      const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
      const nx = -dzdx * invLen;
      const ny = -dzdy * invLen;
      const nz = invLen;

      const dot1 = nx * l1x + ny * l1y + nz * l1z;
      const dot2 = nx * l2x + ny * l2y + nz * l2z;
      const combinedDot = dot1 * 0.76 + dot2 * 0.24;

      const sunBoost = Math.max(0, combinedDot - 0.34) * 0.46;
      const shadowDepth = Math.max(0, 0.46 - combinedDot) * 0.68;
      const shade = Math.max(0.44, Math.min(1.28, 0.78 + combinedDot * 0.56));

      const climateNoise = (fbmNoise(wx * 0.0055, wy * 0.0055, 3) - 0.5) * 160;
      const northFrost = 1 - smoothstep(85, 240, wy + climateNoise * 0.55);
      const southArid = smoothstep(1195, 1465, wy + climateNoise * 0.72);
      const eastSteppe = smoothstep(1740, 2180, wx + climateNoise * 0.85);
      const slopeSteepness = clamp01(Math.hypot(slopes[idx * 2], slopes[idx * 2 + 1]) * 20);

      let r: number;
      let g: number;
      let b: number;

      // Hypsometric elevation tinting inspired by Nordic/Alpine topographic atlases + Kolmården warmth
      if (h > 0.62) {
        // High alpine snow & exposed slate/granite crags on steep cliff faces
        const snowCover = smoothstep(0.58, 0.76, h - slopeSteepness * 0.16 + microGrain * 0.35);
        const rockR = 144 + microGrain * 55;
        const rockG = 138 + microGrain * 50;
        const rockB = 132 + microGrain * 46;
        r = rockR + (248 - rockR) * snowCover;
        g = rockG + (251 - rockG) * snowCover;
        b = rockB + (255 - rockB) * snowCover;
      } else if (h > 0.36) {
        // Sub-alpine ochre-heather uplands & rocky scree
        const t = smoothstep(0.36, 0.62, h);
        r = 166 * (1 - t) + 152 * t + microGrain * 42;
        g = 178 * (1 - t) + 144 * t + microGrain * 38;
        b = 118 * (1 - t) + 132 * t + microGrain * 32;
      } else if (h > 0.18) {
        // Rolling sunlit hills & downs (warm sage-olive shifting toward golden upland)
        const t = smoothstep(0.18, 0.36, h);
        const patch = fbmNoise(wx * 0.032, wy * 0.032, 3);
        r = (142 + patch * 26) * (1 - t) + 168 * t + southArid * 68 + eastSteppe * 46 + northFrost * 82;
        g = (178 + patch * 22) * (1 - t) + 178 * t + southArid * 16 + eastSteppe * 14 + northFrost * 62;
        b = (104 + patch * 14) * (1 - t) + 116 * t - southArid * 14 - eastSteppe * 10 + northFrost * 112;
      } else {
        // Lush fertile river valleys & coastal lowlands + warm sandy beach fringe right at sea level!
        const patch = fbmNoise(wx * 0.036, wy * 0.036, 3);
        r = 128 + patch * 28 + h * 65 + southArid * 84 + eastSteppe * 54 + northFrost * 92;
        g = 172 + patch * 24 + h * 32 + southArid * 24 + eastSteppe * 18 + northFrost * 70;
        b = 96 + patch * 14 + h * 18 - southArid * 14 - eastSteppe * 10 + northFrost * 120;

        if (h < 0.032 && wy > 260) {
          // Warm sandy coastal beach fringe along sheltered bays
          const beach = 1 - smoothstep(0.015, 0.032, h);
          r = r * (1 - beach * 0.65) + 224 * (beach * 0.65);
          g = g * (1 - beach * 0.65) + 206 * (beach * 0.65);
          b = b * (1 - beach * 0.65) + 158 * (beach * 0.65);
        }
      }

      // Mordor volcanic plateau in Third Age
      if (!isSecondAge) {
        const mdx = (wx - 1742) / 162;
        const mdy = (wy - 1054) / 115;
        const mDist = Math.sqrt(mdx * mdx + mdy * mdy) + (fbmNoise(wx * 0.018, wy * 0.018, 2) - 0.5) * 0.22;
        const mordorMask = 1 - smoothstep(0.6, 1.12, mDist);
        if (mordorMask > 0.01) {
          const ash = 0.76 * mordorMask;
          r = r * (1 - ash) + (74 + microGrain * 38) * ash;
          g = g * (1 - ash) + (64 + microGrain * 32) * ash;
          b = b * (1 - ash) + (58 + microGrain * 30) * ash;
        }
      }

      const finalR = r * shade + sunBoost * 24 - shadowDepth * 16;
      const finalG = g * shade + sunBoost * 16 - shadowDepth * 8;
      const finalB = b * shade - sunBoost * 6 + shadowDepth * 18;

      data[pIdx] = Math.min(255, Math.max(0, Math.round(finalR)));
      data[pIdx + 1] = Math.min(255, Math.max(0, Math.round(finalG)));
      data[pIdx + 2] = Math.min(255, Math.max(0, Math.round(finalB)));
      data[pIdx + 3] = 255;
    }
  }

  sctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(smallCanvas, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  ctx.restore();
}

/**
 * Stamps crisp vector landcover polygons & seamless high-DPI detail textures (Norgeskart + Kolmården style)
 * onto the 3600x2400 Relief terrain so there is zero flat smudge anywhere!
 */
function drawReliefLandcoverAndTextures(
  ctx: CanvasRenderingContext2D,
  isSecondAge: boolean
): void {
  const patterns = getDetailPatterns(ctx);

  // 1. Subtle botanical turf micro-texture across temperate & southern lands (skipping northern snow wastes!)
  if (patterns.turfFine) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 235, WORLD_WIDTH, WORLD_HEIGHT - 235);
    ctx.clip();
    ctx.scale(0.45, 0.45);
    ctx.fillStyle = patterns.turfFine;
    ctx.fillRect(0, 0, WORLD_WIDTH / 0.45, WORLD_HEIGHT / 0.45);
    ctx.restore();
  }

  // 2. Vector landcover polygons (Farmlands, Marshes, Woodlands, Ash Plains, Deserts)
  for (const biome of BIOMES) {
    if (biome.eraOnly === 'second-age' && !isSecondAge) continue;
    if (biome.eraOnly === 'third-age' && isSecondAge) continue;

    let hash = 97;
    for (let i = 0; i < biome.id.length; i++) {
      hash = (hash * 31 + biome.id.charCodeAt(i)) >>> 0;
    }
    const organicPts = subdivideClosedPolygon(biome.points, 0.22, 2, hash);

    ctx.save();
    traceClosedPath(ctx, organicPts);
    ctx.clip();

    if (biome.type === 'farmland' && patterns.farmlandParcels) {
      ctx.scale(0.38, 0.38);
      ctx.fillStyle = patterns.farmlandParcels;
      ctx.fillRect(0, 0, WORLD_WIDTH / 0.38, WORLD_HEIGHT / 0.38);
    } else if (biome.type === 'marsh' && patterns.marshStripes) {
      ctx.fillStyle = 'rgba(136, 174, 146, 0.32)';
      ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      ctx.scale(0.42, 0.42);
      ctx.fillStyle = patterns.marshStripes;
      ctx.fillRect(0, 0, WORLD_WIDTH / 0.42, WORLD_HEIGHT / 0.42);
    } else if (
      (biome.type === 'forest' || biome.type === 'dark-forest' || biome.type === 'golden-forest')
    ) {
      // Crisp vector woodland base tint (like Norgeskart green forest layer) + Kolmården canopy carpet!
      ctx.fillStyle =
        biome.type === 'golden-forest'
          ? 'rgba(208, 162, 52, 0.44)'
          : biome.type === 'dark-forest'
            ? 'rgba(34, 68, 46, 0.52)'
            : 'rgba(64, 118, 56, 0.42)';
      ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

      const pat =
        biome.type === 'golden-forest'
          ? patterns.goldenForestCarpet
          : biome.type === 'dark-forest'
            ? patterns.darkForestCarpet
            : patterns.forestCarpet;
      if (pat) {
        ctx.scale(0.44, 0.44);
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, WORLD_WIDTH / 0.44, WORLD_HEIGHT / 0.44);
      }
    } else if (biome.type === 'ash-plain' && patterns.ashCracks) {
      ctx.scale(0.45, 0.45);
      ctx.fillStyle = patterns.ashCracks;
      ctx.fillRect(0, 0, WORLD_WIDTH / 0.45, WORLD_HEIGHT / 0.45);
    } else if (biome.type === 'desert' && patterns.sandRipples) {
      ctx.scale(0.5, 0.5);
      ctx.fillStyle = patterns.sandRipples;
      ctx.fillRect(0, 0, WORLD_WIDTH / 0.5, WORLD_HEIGHT / 0.5);
    } else if (biome.type === 'heath' && patterns.rockScree) {
      ctx.globalAlpha = 0.45;
      ctx.scale(0.45, 0.45);
      ctx.fillStyle = patterns.rockScree;
      ctx.fillRect(0, 0, WORLD_WIDTH / 0.45, WORLD_HEIGHT / 0.45);
    }

    ctx.restore();

    // Subtle crisp woodland edge border (classic Norgeskart / Kolmården forest edge definition)
    if (biome.type === 'forest' || biome.type === 'dark-forest' || biome.type === 'golden-forest') {
      ctx.save();
      traceClosedPath(ctx, organicPts);
      ctx.strokeStyle =
        biome.type === 'golden-forest'
          ? 'rgba(148, 106, 24, 0.42)'
          : 'rgba(28, 62, 32, 0.36)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. Crisp alpine rock scree texture along major mountain spines
  if (patterns.rockScree) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = patterns.rockScree;
    for (const spine of MOUNTAIN_SPINES) {
      traceSmoothPolyline(ctx, spine.points);
      ctx.lineWidth = spine.spread * 1.15;
      ctx.globalAlpha = 0.55;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawMountainRange(
  ctx: CanvasRenderingContext2D,
  spine: MountainSpine,
  palette: MapThemePalette,
  rng: () => number
): void {
  interface Peak {
    x: number;
    y: number;
    h: number;
    wl: number;
    wr: number;
    skew: number;
    isFoothill: boolean;
  }

  const peaks: Peak[] = [];
  for (let i = 0; i < spine.points.length - 1; i++) {
    const [x0, y0] = spine.points[i];
    const [x1, y1] = spine.points[i + 1];
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const count = Math.max(2, Math.round((segLen / 28) * (spine.density / 12)));

    for (let k = 0; k < count; k++) {
      const t = (k + rng() * 0.72) / count;
      const baseX = x0 + (x1 - x0) * t;
      const baseY = y0 + (y1 - y0) * t;

      const px = baseX + (rng() - 0.5) * spine.spread * 0.88;
      const py = baseY + (rng() - 0.5) * spine.spread * 0.74;
      const scale = (0.58 + rng() * 0.68) * spine.peakHeight;
      const h = 11 + scale * 19;
      peaks.push({
        x: px,
        y: py,
        h,
        wl: h * (0.78 + rng() * 0.45),
        wr: h * (0.85 + rng() * 0.5),
        skew: (rng() - 0.5) * 6,
        isFoothill: false,
      });

      if (rng() < 0.75) {
        const side = rng() > 0.5 ? 1 : -1;
        const fx = px + side * (spine.spread * (0.45 + rng() * 0.6));
        const fy = py + (rng() - 0.5) * spine.spread * 0.6;
        const fh = 5.5 + rng() * 6.5 * spine.peakHeight;
        peaks.push({
          x: fx,
          y: fy,
          h: fh,
          wl: fh * (0.95 + rng() * 0.4),
          wr: fh * (0.95 + rng() * 0.4),
          skew: (rng() - 0.5) * 3,
          isFoothill: true,
        });
      }
    }
  }

  peaks.sort((a, b) => a.y - b.y);

  for (const p of peaks) {
    const apexX = p.x + p.skew;
    const apexY = p.y - p.h;
    const leftX = p.x - p.wl;
    const rightX = p.x + p.wr;
    const baseY = p.y;
    const midRidgeX = p.x + p.skew * 0.25 + (rng() - 0.5) * 3;
    const midRidgeY = p.y - p.h * 0.46;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(leftX, baseY);
    ctx.quadraticCurveTo(apexX - p.wl * 0.42, baseY - p.h * 0.26, apexX, apexY);
    ctx.quadraticCurveTo(midRidgeX, midRidgeY, p.x, baseY + 1);
    ctx.closePath();
    ctx.fillStyle = palette.mountainFillLight;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.quadraticCurveTo(apexX + p.wr * 0.44, baseY - p.h * 0.25, rightX, baseY);
    ctx.lineTo(p.x, baseY + 1);
    ctx.quadraticCurveTo(midRidgeX, midRidgeY, apexX, apexY);
    ctx.closePath();
    ctx.fillStyle = palette.mountainFillShadow;
    ctx.fill();

    ctx.strokeStyle = palette.mountainStroke;
    ctx.lineWidth = p.isFoothill ? 0.75 : 1.05;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(leftX, baseY);
    ctx.quadraticCurveTo(apexX - p.wl * 0.42, baseY - p.h * 0.26, apexX, apexY);
    ctx.quadraticCurveTo(apexX + p.wr * 0.44, baseY - p.h * 0.25, rightX, baseY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.quadraticCurveTo(midRidgeX, midRidgeY, p.x, baseY);
    ctx.lineWidth = p.isFoothill ? 0.55 : 0.75;
    ctx.globalAlpha = 0.7;
    ctx.stroke();

    if (!p.isFoothill) {
      ctx.strokeStyle = palette.mountainHatch;
      ctx.lineWidth = 0.65;
      for (let hIdx = 1; hIdx <= 4; hIdx++) {
        const frac = hIdx / 5;
        const sx = apexX + (p.x - apexX) * frac * 0.8;
        const sy = apexY + p.h * frac;
        const ex = sx + p.wr * (0.28 + frac * 0.44);
        const ey = sy + p.h * 0.18;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, Math.min(baseY, ey));
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function drawHillRanges(ctx: CanvasRenderingContext2D, ranges: readonly HillRange[], palette: MapThemePalette): void {
  const rng = createRng(88211);
  ctx.save();
  ctx.strokeStyle = palette.mountainStroke;
  ctx.lineCap = 'round';

  for (const range of ranges) {
    const [x0, y0] = range.points[0];
    const [x1, y1] = range.points[range.points.length - 1];
    for (let i = 0; i < range.count; i++) {
      const t = (i + rng() * 0.7) / range.count;
      const hx = x0 + (x1 - x0) * t + (rng() - 0.5) * range.spread;
      const hy = y0 + (y1 - y0) * t + (rng() - 0.5) * range.spread;
      const r = 6 + rng() * 6;

      ctx.lineWidth = 0.85;
      ctx.globalAlpha = 0.58;
      ctx.beginPath();
      ctx.arc(hx, hy + r * 0.55, r, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawParchmentBiomeOverlay(
  ctx: CanvasRenderingContext2D,
  biome: BiomePolygon,
  palette: MapThemePalette,
  rng: () => number
): void {
  let hash = 71;
  for (let i = 0; i < biome.id.length; i++) {
    hash = (hash * 31 + biome.id.charCodeAt(i)) >>> 0;
  }
  const organicPts = subdivideClosedPolygon(biome.points, 0.24, 2, hash);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of organicPts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const isForest =
    biome.type === 'forest' || biome.type === 'dark-forest' || biome.type === 'golden-forest';

  if (isForest) {
    const canopyColor =
      biome.type === 'golden-forest'
        ? palette.forestGoldenFill
        : biome.type === 'dark-forest'
          ? palette.forestDarkFill
          : palette.forestFill;

    ctx.save();
    traceClosedPath(ctx, organicPts);
    ctx.filter = 'blur(6px)';
    ctx.fillStyle = canopyColor;
    ctx.fill();
    ctx.restore();

    const trees: Array<{ x: number; y: number; r: number }> = [];
    const step = biome.type === 'dark-forest' ? 11.5 : 13;
    for (let y = minY; y <= maxY; y += step) {
      for (let x = minX; x <= maxX; x += step) {
        const tx = x + (rng() - 0.5) * step * 0.85;
        const ty = y + (rng() - 0.5) * step * 0.75;
        if (!pointInPolygon(tx, ty, organicPts)) continue;
        if (rng() < 0.14) continue;
        trees.push({ x: tx, y: ty, r: 4.5 + rng() * 3.8 });
      }
    }
    trees.sort((a, b) => a.y - b.y);

    ctx.save();
    ctx.lineCap = 'round';
    for (const t of trees) {
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      ctx.fillStyle = canopyColor;
      ctx.fill();

      ctx.strokeStyle = palette.forestStroke;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, Math.PI * 0.92, Math.PI * 2.08);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (biome.type === 'heath') return;

  ctx.save();
  let fill = palette.greenHillsFill;
  if (biome.type === 'marsh') fill = palette.marshFill;
  else if (biome.type === 'desert') fill = palette.desertFill;
  else if (biome.type === 'ash-plain') fill = palette.ashFill;
  else if (biome.type === 'tundra') fill = palette.tundraFill;

  ctx.save();
  traceClosedPath(ctx, organicPts);
  ctx.filter = 'blur(12px)';
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  if (biome.type === 'marsh') {
    traceClosedPath(ctx, organicPts);
    ctx.clip();
    const patterns = getDetailPatterns(ctx);
    if (patterns.marshStripes) {
      ctx.scale(0.5, 0.5);
      ctx.fillStyle = patterns.marshStripes;
      ctx.fillRect(0, 0, WORLD_WIDTH / 0.5, WORLD_HEIGHT / 0.5);
    }
  }
  ctx.restore();
}

/**
 * Draws Norgeskart-style cased roads & trails (dark outer casing + warm inner fill)
 */
function drawCasedRoads(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const road of ROADS) {
    const kind = road.kind ?? (road.major ? 'highway' : 'road');

    if (kind === 'trail') {
      traceSmoothPolyline(ctx, road.points);
      ctx.strokeStyle = palette.useReliefPixels ? 'rgba(92, 64, 38, 0.65)' : palette.roadStroke;
      ctx.lineWidth = 1.05;
      ctx.setLineDash([3, 3.5]);
      ctx.stroke();
      ctx.setLineDash([]);
      continue;
    }

    const outerW = kind === 'highway' ? 2.9 : 2.1;
    const innerW = kind === 'highway' ? 1.55 : 1.05;

    // Outer road casing
    traceSmoothPolyline(ctx, road.points);
    ctx.strokeStyle =
      palette.id === 'dark-atlas'
        ? 'rgba(12, 16, 22, 0.85)'
        : palette.useReliefPixels
          ? 'rgba(96, 68, 40, 0.68)'
          : 'rgba(84, 54, 28, 0.55)';
    ctx.lineWidth = outerW;
    ctx.stroke();

    // Inner road fill (warm sunlit ochre/cream like Norgeskart / Kolmården paths!)
    traceSmoothPolyline(ctx, road.points);
    ctx.strokeStyle =
      palette.id === 'dark-atlas'
        ? 'rgba(209, 174, 108, 0.58)'
        : palette.useReliefPixels
          ? '#f2dfb3'
          : '#ebd4a7';
    ctx.lineWidth = innerW;
    ctx.stroke();
  }

  ctx.restore();
}

/** Text-free geometric compass rose ornament */
function drawCompassOrnament(ctx: CanvasRenderingContext2D, cx: number, cy: number, palette: MapThemePalette): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = palette.useReliefPixels ? 0.34 : 0.72;

  ctx.strokeStyle = palette.rhumbLine;
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 16; i++) {
    const angle = (i * Math.PI) / 8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 48, Math.sin(angle) * 48);
    ctx.lineTo(Math.cos(angle) * 680, Math.sin(angle) * 680);
    ctx.stroke();
  }

  ctx.strokeStyle = palette.compassSecondary;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -48);
    ctx.lineTo(7.5, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = palette.compassPrimary;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -48);
    ctx.lineTo(-7.5, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = palette.markerBg;
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

function drawPaperGrain(ctx: CanvasRenderingContext2D, alpha: number): void {
  if (alpha <= 0) return;
  const tile = document.createElement('canvas');
  tile.width = 128;
  tile.height = 128;
  const tctx = tile.getContext('2d');
  if (!tctx) return;

  const img = tctx.createImageData(128, 128);
  const rng = createRng(987654321);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rng() > 0.5 ? 255 : 28;
    img.data[i] = v;
    img.data[i + 1] = v - 10;
    img.data[i + 2] = v - 22;
    img.data[i + 3] = Math.round(rng() * 255 * alpha);
  }
  tctx.putImageData(img, 0, 0);

  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.save();
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.restore();
  }
}

/**
 * Bakes and caches a high-DPI 3600x2400 100% TEXT-FREE terrain canvas.
 * Every label on the map is drawn dynamically by UnifiedLabelEngine in screen space!
 */
export function getBakedTerrainCanvas(themeId: MapThemeId, era: EraId): HTMLCanvasElement {
  const geoEra = isSecondAgeGeography(era) ? 'second-age' : 'third-age';
  const cacheKey = `${themeId}:${geoEra}:${era === 'hobbit' ? 'hobbit' : geoEra}`;
  const existing = bakedCache.get(cacheKey);
  if (existing) return existing;

  const palette = MAP_THEMES[themeId];
  const isSecondAge = isSecondAgeGeography(era);
  const heightmap = getHeightmap(era);
  const rng = createRng(133742);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(WORLD_WIDTH * BAKE_SCALE);
  canvas.height = Math.round(WORLD_HEIGHT * BAKE_SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.save();
  ctx.scale(BAKE_SCALE, BAKE_SCALE);

  if (palette.useReliefPixels) {
    sampleReliefPixels(ctx, heightmap, isSecondAge);
  } else {
    const seaGrad = ctx.createRadialGradient(
      WORLD_WIDTH * 0.22,
      WORLD_HEIGHT * 0.55,
      100,
      WORLD_WIDTH * 0.35,
      WORLD_HEIGHT * 0.5,
      WORLD_WIDTH * 0.9
    );
    seaGrad.addColorStop(0, palette.seaBase);
    seaGrad.addColorStop(1, palette.seaDeep);
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }

  // Subtle geometric compass rose (NO baked letters!)
  drawCompassOrnament(ctx, 250, 960, palette);

  const craggyIslands = ISLAND_POLYGONS.map((isl, i) => ({
    ...isl,
    pts: subdivideClosedPolygon(isl.points, 0.16, 1, 900 + i * 37),
  }));
  const craggyNumenor = subdivideClosedPolygon(NUMENOR_POLYGON, 0.14, 1, 999);

  if (!palette.useReliefPixels) {
    // Shoreline ripples & landmass fills for Parchment & Dark Atlas
    const drawOpenCoastRipples = (pts: readonly Point2D[]) => {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const widths = [6, 13, 21, 30];
      const alphas = [0.42, 0.25, 0.14, 0.07];
      for (let i = 0; i < widths.length; i++) {
        traceOpenPath(ctx, pts);
        ctx.strokeStyle = palette.coastRipple;
        ctx.lineWidth = widths[i];
        ctx.globalAlpha = alphas[i];
        ctx.stroke();
      }
      ctx.restore();
    };

    drawOpenCoastRipples(CRAGGY_WEST_COAST);

    const fillLand = (pts: readonly Point2D[]) => {
      ctx.save();
      traceClosedPath(ctx, pts);
      const landGrad = ctx.createLinearGradient(450, 0, 2300, 1600);
      landGrad.addColorStop(0, palette.landBase);
      landGrad.addColorStop(1, palette.landHigh);
      ctx.fillStyle = landGrad;
      ctx.fill();
      ctx.restore();
    };

    fillLand(CRAGGY_CONTINENT_FILL);
    for (const isl of craggyIslands) fillLand(isl.pts);
    if (isSecondAge) fillLand(craggyNumenor);
  }

  // Continent-clipped landcover, textures, lakes, rivers, and roads
  ctx.save();
  traceClosedPath(ctx, CRAGGY_CONTINENT_FILL);
  ctx.clip();

  if (palette.useReliefPixels) {
    drawReliefLandcoverAndTextures(ctx, isSecondAge);
  } else {
    for (const biome of BIOMES) {
      if (biome.eraOnly === 'second-age' && !isSecondAge) continue;
      if (biome.eraOnly === 'third-age' && isSecondAge) continue;
      drawParchmentBiomeOverlay(ctx, biome, palette, rng);
    }
  }

  if (!isSecondAge) {
    const glow = ctx.createRadialGradient(1664, 1016, 4, 1664, 1016, 68);
    glow.addColorStop(0, palette.volcanoGlow);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(1664, 1016, 68, 0, Math.PI * 2);
    ctx.fill();
  }

  // Inland Seas & Lakes (crisp vector bathymetry + shoreline casing!)
  for (let i = 0; i < WATER_BODIES.length; i++) {
    const body = WATER_BODIES[i];
    const pts = subdivideClosedPolygon(body.points, 0.14, 2, 1200 + i * 53);
    ctx.save();
    traceClosedPath(ctx, pts);
    if (palette.useReliefPixels) {
      let cx = 0;
      let cy = 0;
      for (const [x, y] of pts) {
        cx += x;
        cy += y;
      }
      cx /= pts.length;
      cy /= pts.length;
      const lakeGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 78);
      lakeGrad.addColorStop(0, '#2a6b94');
      lakeGrad.addColorStop(0.72, '#468db2');
      lakeGrad.addColorStop(1, '#7bc0d0');
      ctx.fillStyle = lakeGrad;
      ctx.fill();
      ctx.strokeStyle = '#1f5a7d';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else {
      ctx.fillStyle = palette.seaBase;
      ctx.fill();
      ctx.strokeStyle = palette.coastStroke;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Norgeskart-style Tapered Double-Cased Rivers & Tributaries (delicate headwater spring -> wide mouth!)
  for (const river of RIVERS) {
    drawTaperedRiver(ctx, river.points, river.widthStart, river.widthEnd, palette);
  }

  // Cased Highways, Roads & Trails
  drawCasedRoads(ctx, palette);

  if (!palette.useReliefPixels) {
    drawHillRanges(ctx, HILL_RANGES, palette);
    for (const spine of MOUNTAIN_SPINES) {
      drawMountainRange(ctx, spine, palette, rng);
    }
  }

  ctx.restore(); // end continent clip

  // Crisp Shoreline Casing (Norgeskart crisp blue-slate coastal edge in Relief; sepia/gold ink in Parchment/Dark)
  ctx.save();
  traceOpenPath(ctx, CRAGGY_WEST_COAST);
  ctx.strokeStyle = palette.useReliefPixels ? 'rgba(30, 82, 112, 0.78)' : palette.coastStroke;
  ctx.lineWidth = palette.useReliefPixels ? 1.25 : 1.85;
  ctx.lineJoin = 'round';
  ctx.stroke();

  for (const isl of craggyIslands) {
    traceClosedPath(ctx, isl.pts);
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }
  if (isSecondAge) {
    traceClosedPath(ctx, craggyNumenor);
    ctx.lineWidth = 1.45;
    ctx.stroke();
  }
  ctx.restore();

  drawPaperGrain(ctx, palette.paperGrainAlpha);

  // Subtle edge vignette
  const vig = ctx.createRadialGradient(
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_HEIGHT * 0.48,
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_WIDTH * 0.72
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, palette.vignetteColor);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  ctx.restore();

  bakedCache.set(cacheKey, canvas);
  return canvas;
}
