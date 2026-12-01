import {
  BIOMES,
  HILL_RANGES,
  ISLAND_POLYGONS,
  MOUNTAIN_SPINES,
  NUMENOR_POLYGON,
  REGION_LABELS,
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
import { MAP_THEMES, MapThemePalette } from './themes';

const bakedCache = new Map<string, HTMLCanvasElement>();

/** Deterministic PRNG so hand-inked coastlines, mountains, hills, and trees stay stable */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Deterministic fractal displacement for craggy natural Tolkien coastlines */
function subdivideOpenPolyline(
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
      if (len > 8) {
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

function subdivideClosedPolygon(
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
      if (len > 10) {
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

const CRAGGY_WEST_COAST = subdivideOpenPolyline(WEST_COASTLINE, 0.17, 2, 77123);
const CRAGGY_CONTINENT_FILL: Point2D[] = [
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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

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

  // Precompute a fast shallow-water coastal distance field (in grid cells) for turquoise coastal shelves!
  const coastDist = new Uint8Array(width * height);
  coastDist.fill(255);
  for (let gy = 0; gy < height; gy++) {
    for (let gx = 0; gx < width; gx++) {
      const idx = gy * width + gx;
      if (elevations[idx] > 0) coastDist[idx] = 0;
    }
  }
  // Two-pass chamfer distance transform (fast O(W*H))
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

  // Precompute forest canopy masks for lush natural Relief woodlands
  const activeForests = BIOMES.filter(
    (b) =>
      (b.type === 'forest' || b.type === 'dark-forest' || b.type === 'golden-forest') &&
      (b.eraOnly === undefined || (isSecondAge ? b.eraOnly === 'second-age' : b.eraOnly === 'third-age'))
  ).map((b) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of b.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { biome: b, minX: minX - 24, minY: minY - 24, maxX: maxX + 24, maxY: maxY + 24 };
  });

  // Warm golden NW sunlight direction
  const lx = -0.68;
  const ly = -0.54;
  const lz = 0.49;

  for (let gy = 0; gy < height; gy++) {
    const wy = (gy / height) * WORLD_HEIGHT;
    for (let gx = 0; gx < width; gx++) {
      const wx = (gx / width) * WORLD_WIDTH;
      const idx = gy * width + gx;
      const h = elevations[idx];
      const pIdx = idx * 4;

      if (h <= 0) {
        // Luminous turquoise shallow shelf blending smoothly into deep sapphire Belegaer
        const cd = coastDist[idx];
        const shallow = Math.exp(-(cd * cd) / 220);
        const midShelf = Math.exp(-(cd * cd) / 2400);
        const swell = fbmNoise(wx * 0.012, wy * 0.012, 3);
        const depth = clamp01(-h / 0.85);

        let r = 18 + (1 - depth) * 18 + midShelf * 28 + shallow * 54 + swell * 8;
        let g = 50 + (1 - depth) * 32 + midShelf * 52 + shallow * 76 + swell * 12;
        let b = 78 + (1 - depth) * 34 + midShelf * 52 + shallow * 58 + swell * 10;

        // Delicate bright shoreline foam kiss right at the water's edge
        if (cd <= 3) {
          const foam = (4 - cd) / 4;
          r = r + (222 - r) * foam * 0.45;
          g = g + (244 - g) * foam * 0.45;
          b = b + (248 - b) * foam * 0.45;
        }

        data[pIdx] = Math.min(255, Math.max(0, Math.round(r)));
        data[pIdx + 1] = Math.min(255, Math.max(0, Math.round(g)));
        data[pIdx + 2] = Math.min(255, Math.max(0, Math.round(b)));
        data[pIdx + 3] = 255;
        continue;
      }

      // High-contrast 3D-sculpted physical hillshade + subtle micro-crag grain
      const micro = (fbmNoise(wx * 0.09, wy * 0.09, 2) - 0.5) * 0.09;
      const dzdx = slopes[idx * 2] * 13.5 + micro * 0.25;
      const dzdy = slopes[idx * 2 + 1] * 13.5 + micro * 0.25;
      const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
      const nx = -dzdx * invLen;
      const ny = -dzdy * invLen;
      const nz = invLen;
      const dot = nx * lx + ny * ly + nz * lz;

      // Warm sunlight on NW-facing slopes, cool atmospheric shadow on SE-facing slopes
      const sunBoost = Math.max(0, dot - 0.35) * 0.42;
      const shadowDepth = Math.max(0, 0.45 - dot) * 0.65;
      const shade = Math.max(0.46, Math.min(1.26, 0.78 + dot * 0.52));

      const climateNoise = (fbmNoise(wx * 0.005, wy * 0.005, 3) - 0.5) * 165;
      const northFrost = 1 - smoothstep(90, 245, wy + climateNoise * 0.55);
      const southArid = smoothstep(1190, 1460, wy + climateNoise * 0.72);
      const eastSteppe = smoothstep(1720, 2180, wx + climateNoise * 0.85);
      const slopeSteepness = clamp01(Math.hypot(slopes[idx * 2], slopes[idx * 2 + 1]) * 18);

      let r: number;
      let g: number;
      let b: number;

      if (h > 0.6) {
        // High alpine snowpack with exposed dark granite cliffs on steep slopes!
        const snowCover = smoothstep(0.58, 0.76, h - slopeSteepness * 0.14 + micro * 0.4);
        const rockR = 132 + micro * 40;
        const rockG = 128 + micro * 38;
        const rockB = 122 + micro * 34;
        r = rockR + (246 - rockR) * snowCover;
        g = rockG + (250 - rockG) * snowCover;
        b = rockB + (254 - rockB) * snowCover;
      } else if (h > 0.34) {
        // Alpine rocky highlands & heather slopes
        const t = smoothstep(0.34, 0.6, h);
        r = 122 + (146 - 122) * t + micro * 32;
        g = 138 + (136 - 138) * t + micro * 28;
        b = 88 + (120 - 88) * t + micro * 24;
      } else {
        // Lush living emerald lowlands, sunlit Shire meadows, golden Rohan steppes, Harad dunes
        const meadowVar = fbmNoise(wx * 0.025, wy * 0.025, 3);
        r = 104 + meadowVar * 32 + h * 48 + southArid * 88 + eastSteppe * 58 + northFrost * 96;
        g = 142 + meadowVar * 26 + h * 18 + southArid * 26 + eastSteppe * 20 + northFrost * 74;
        b = 78 + meadowVar * 16 + h * 16 - southArid * 16 - eastSteppe * 12 + northFrost * 124;
      }

      // Bake textured sunlit forest canopies organically into the relief pixels!
      if (h < 0.56) {
        const fwX = wx + (fbmNoise(wx * 0.018, wy * 0.018, 2) - 0.5) * 18;
        const fwY = wy + (fbmNoise(wx * 0.018 + 9.4, wy * 0.018 + 3.7, 2) - 0.5) * 18;
        for (let fi = 0; fi < activeForests.length; fi++) {
          const af = activeForests[fi];
          if (wx < af.minX || wx > af.maxX || wy < af.minY || wy > af.maxY) continue;
          if (pointInPolygon(fwX, fwY, af.biome.points)) {
            const canopyBump = fbmNoise(wx * 0.14, wy * 0.14, 3);
            if (af.biome.type === 'golden-forest') {
              // Shimmering golden mallorn canopy of Lothlórien
              r = r * 0.25 + (192 + canopyBump * 54) * 0.75;
              g = g * 0.25 + (148 + canopyBump * 44) * 0.75;
              b = b * 0.25 + (42 + canopyBump * 24) * 0.75;
            } else if (af.biome.type === 'dark-forest') {
              // Dense ancient brooding Mirkwood canopy
              r = r * 0.22 + (28 + canopyBump * 30) * 0.78;
              g = g * 0.22 + (58 + canopyBump * 38) * 0.78;
              b = b * 0.22 + (36 + canopyBump * 24) * 0.78;
            } else {
              // Lush sunlit Fangorn / Old Forest / Ithilien / Trollshaws woodlands
              r = r * 0.28 + (48 + canopyBump * 36) * 0.72;
              g = g * 0.28 + (94 + canopyBump * 44) * 0.72;
              b = b * 0.28 + (42 + canopyBump * 24) * 0.72;
            }
            break;
          }
        }
      }

      // Organic Mordor volcanic ash basin & obsidian crust in Third Age
      if (!isSecondAge) {
        const mdx = (wx - 1742) / 165;
        const mdy = (wy - 1054) / 118;
        const mDist = Math.sqrt(mdx * mdx + mdy * mdy) + (fbmNoise(wx * 0.015, wy * 0.015, 2) - 0.5) * 0.24;
        const mordorMask = 1 - smoothstep(0.62, 1.15, mDist);
        if (mordorMask > 0.01) {
          const ash = 0.72 * mordorMask;
          r = r * (1 - ash) + (56 + micro * 25) * ash;
          g = g * (1 - ash) + (48 + micro * 22) * ash;
          b = b * (1 - ash) + (46 + micro * 22) * ash;
        }
      }

      // Apply warm sunlit highlights & cool shadowed valley atmosphere
      const finalR = r * shade + sunBoost * 24 - shadowDepth * 14;
      const finalG = g * shade + sunBoost * 16 - shadowDepth * 6;
      const finalB = b * shade - sunBoost * 6 + shadowDepth * 16;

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

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function drawAgedParchmentTexture(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
  // Subtle organic tea-stain mottled clouds so parchment feels authentic & aged
  const rng = createRng(40491);
  ctx.save();
  for (let i = 0; i < 34; i++) {
    const cx = rng() * WORLD_WIDTH;
    const cy = rng() * WORLD_HEIGHT;
    const r = 160 + rng() * 340;
    const warm = rng() > 0.45;
    const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, r);
    grad.addColorStop(
      0,
      warm
        ? palette.id === 'dark-atlas'
          ? 'rgba(201, 166, 100, 0.025)'
          : 'rgba(154, 112, 58, 0.055)'
        : palette.id === 'dark-atlas'
          ? 'rgba(10, 14, 20, 0.06)'
          : 'rgba(255, 248, 232, 0.065)'
    );
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawOceanWaveHatches(ctx: CanvasRenderingContext2D, palette: MapThemePalette, isSecondAge: boolean): void {
  const rng = createRng(55219);
  ctx.save();
  ctx.strokeStyle = palette.coastRipple;
  ctx.lineWidth = 0.85;
  ctx.lineCap = 'round';
  ctx.globalAlpha = palette.useReliefPixels ? 0.35 : 0.6;

  // Delicate Tolkien horizontal sea-ripple clusters across Belegaer & Bay of Belfalas
  for (let i = 0; i < 165; i++) {
    const x = 40 + rng() * 1340;
    const y = 80 + rng() * 1440;
    if (pointInPolygon(x, y, CRAGGY_CONTINENT_FILL)) continue;
    if (isSecondAge && pointInPolygon(x, y, NUMENOR_POLYGON)) continue;

    const lines = 2 + Math.floor(rng() * 2);
    const baseW = 14 + rng() * 26;
    for (let k = 0; k < lines; k++) {
      const ly = y + k * 4.2;
      const w = baseW * (1 - k * 0.22);
      ctx.beginPath();
      ctx.moveTo(x - w * 0.5, ly);
      ctx.quadraticCurveTo(x, ly - 1.4, x + w * 0.5, ly);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number, palette: MapThemePalette): void {
  ctx.save();
  ctx.translate(cx, cy);

  // Subtle radiating rhumb lines across the Great Sea
  ctx.strokeStyle = palette.rhumbLine;
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 16; i++) {
    const angle = (i * Math.PI) / 8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 58, Math.sin(angle) * 58);
    ctx.lineTo(Math.cos(angle) * 760, Math.sin(angle) * 760);
    ctx.stroke();
  }

  ctx.strokeStyle = palette.compassSecondary;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16;
    const inner = i % 4 === 0 ? 44 : 48;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * 56, Math.sin(a) * 56);
    ctx.stroke();
  }

  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -40);
    ctx.lineTo(7, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = palette.compassSecondary;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -40);
    ctx.lineTo(-7, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = palette.landBase;
    ctx.fill();
    ctx.strokeStyle = palette.compassPrimary;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -58);
    ctx.lineTo(10, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = palette.compassPrimary;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -58);
    ctx.lineTo(-10, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = palette.markerBg;
    ctx.fill();
    ctx.strokeStyle = palette.compassPrimary;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = palette.compassPrimary;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
  ctx.fillStyle = palette.markerBg;
  ctx.fill();

  ctx.font = '600 13px "Cinzel", serif';
  ctx.fillStyle = palette.compassPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', 0, -70);
  ctx.fillText('S', 0, 71);
  ctx.fillText('E', 70, 0);
  ctx.fillText('W', -71, 0);

  ctx.restore();
}

function drawCartouche(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
  const cx = 310;
  const cy = 1280;
  const w = 316;
  const h = 112;

  ctx.save();
  ctx.translate(cx, cy);

  // Subtle parchment backing panel inside the sea
  ctx.fillStyle = palette.id === 'dark-atlas'
    ? 'rgba(20, 25, 33, 0.72)'
    : palette.useReliefPixels
      ? 'rgba(23, 52, 72, 0.64)'
      : 'rgba(234, 217, 183, 0.72)';
  ctx.fillRect(-w / 2, -h / 2, w, h);

  // Double engraved cartouche frame
  ctx.strokeStyle = palette.compassPrimary;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(-w / 2, -h / 2, w, h);

  ctx.lineWidth = 0.85;
  ctx.strokeRect(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12);

  // Ornamental corner diamonds
  const corners: Array<[number, number]> = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ];
  ctx.fillStyle = palette.compassSecondary;
  for (const [x, y] of corners) {
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x + 5, y);
    ctx.lineTo(x, y + 5);
    ctx.lineTo(x - 5, y);
    ctx.closePath();
    ctx.fill();
  }

  ctx.globalAlpha = 0.92;
  ctx.fillStyle = palette.compassPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = '600 11px "Cinzel", serif';
  ctx.fillText('THE WEST OF', 0, -28);

  ctx.font = '700 22px "Cinzel", serif';
  ctx.fillText('MIDDLE-EARTH', 0, -3);

  // Decorative divider rule
  ctx.strokeStyle = palette.compassSecondary;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-78, 15);
  ctx.lineTo(78, 15);
  ctx.stroke();

  ctx.font = 'italic 500 13px "EB Garamond", Georgia, serif';
  ctx.fillText('At the End of the Third Age', 0, 31);

  ctx.restore();
}

/**
 * Hand-inked asymmetrical Tolkien / Daniel Reeve mountain illustration:
 * curved concave slopes, wavy central ridge, fine diagonal slope hachures, and natural foothills!
 */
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
  const isRelief = palette.useReliefPixels;

  for (let i = 0; i < spine.points.length - 1; i++) {
    const [x0, y0] = spine.points[i];
    const [x1, y1] = spine.points[i + 1];
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const count = Math.max(2, Math.round((segLen / 28) * (spine.density / 12)));

    for (let k = 0; k < count; k++) {
      const t = (k + rng() * 0.72) / count;
      const baseX = x0 + (x1 - x0) * t;
      const baseY = y0 + (y1 - y0) * t;

      // Primary ridge peak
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

      // Organic flanking foothills tapering outward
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

  // Sort North-to-South so southern ridges naturally overlap northern peaks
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

    if (!isRelief) {
      // Sunlit western concave flank
      ctx.beginPath();
      ctx.moveTo(leftX, baseY);
      ctx.quadraticCurveTo(apexX - p.wl * 0.42, baseY - p.h * 0.26, apexX, apexY);
      ctx.quadraticCurveTo(midRidgeX, midRidgeY, p.x, baseY + 1);
      ctx.closePath();
      ctx.fillStyle = palette.mountainFillLight;
      ctx.fill();

      // Shaded eastern concave flank
      ctx.beginPath();
      ctx.moveTo(apexX, apexY);
      ctx.quadraticCurveTo(apexX + p.wr * 0.44, baseY - p.h * 0.25, rightX, baseY);
      ctx.lineTo(p.x, baseY + 1);
      ctx.quadraticCurveTo(midRidgeX, midRidgeY, apexX, apexY);
      ctx.closePath();
      ctx.fillStyle = palette.mountainFillShadow;
      ctx.fill();
    } else if (!p.isFoothill) {
      // Subtle sculpted ridge tint over Relief hillshading
      ctx.beginPath();
      ctx.moveTo(apexX, apexY);
      ctx.quadraticCurveTo(apexX + p.wr * 0.44, baseY - p.h * 0.25, rightX, baseY);
      ctx.lineTo(p.x, baseY + 1);
      ctx.closePath();
      ctx.fillStyle = 'rgba(32, 28, 24, 0.16)';
      ctx.fill();
    }

    // Crisp hand-inked concave outer silhouette
    ctx.strokeStyle = palette.mountainStroke;
    ctx.lineWidth = p.isFoothill ? 0.75 : isRelief ? 0.7 : 1.05;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(leftX, baseY);
    ctx.quadraticCurveTo(apexX - p.wl * 0.42, baseY - p.h * 0.26, apexX, apexY);
    ctx.quadraticCurveTo(apexX + p.wr * 0.44, baseY - p.h * 0.25, rightX, baseY);
    ctx.stroke();

    // Wavy central ridge crease
    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.quadraticCurveTo(midRidgeX, midRidgeY, p.x, baseY);
    ctx.lineWidth = p.isFoothill ? 0.55 : 0.75;
    ctx.globalAlpha = isRelief ? 0.4 : 0.7;
    ctx.stroke();

    // Fine Tolkien ink hachures along shaded eastern slope
    if (!p.isFoothill) {
      const hatchCount = isRelief ? 2 : 4;
      ctx.strokeStyle = palette.mountainHatch;
      ctx.lineWidth = 0.65;
      for (let hIdx = 1; hIdx <= hatchCount; hIdx++) {
        const frac = hIdx / (hatchCount + 1);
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
      ctx.globalAlpha = palette.useReliefPixels ? 0.35 : 0.58;
      ctx.beginPath();
      ctx.arc(hx, hy + r * 0.55, r, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();

      // Tiny right-slope shadow tick
      ctx.lineWidth = 0.6;
      ctx.globalAlpha = palette.useReliefPixels ? 0.25 : 0.4;
      ctx.beginPath();
      ctx.moveTo(hx + r * 0.15, hy - r * 0.28);
      ctx.lineTo(hx + r * 0.48, hy + r * 0.05);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Renders forests in authentic Tolkien clustered scalloped tree-canopy illustration
 * instead of flat oval blobs!
 */
function drawBiomeOverlay(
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

    // 1. Soft watercolor woodland base wash (feathered gently so no sharp blob perimeter)
    ctx.save();
    traceClosedPath(ctx, organicPts);
    ctx.filter = 'blur(8px)';
    ctx.fillStyle = canopyColor;
    ctx.fill();
    ctx.restore();

    // 2. Collect dense clustered tree-canopy puffs inside the organic woodland boundary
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

    // Painter's sort north-to-south so front canopies overlap back canopies organically!
    trees.sort((a, b) => a.y - b.y);

    ctx.save();
    ctx.lineCap = 'round';
    for (const t of trees) {
      // Soft filled canopy puff
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      ctx.fillStyle = canopyColor;
      ctx.fill();

      // Sunlit upper-left canopy puff highlight
      if (!palette.useReliefPixels) {
        ctx.beginPath();
        ctx.arc(t.x - t.r * 0.22, t.y - t.r * 0.22, t.r * 0.62, 0, Math.PI * 2);
        ctx.fillStyle =
          biome.type === 'golden-forest'
            ? 'rgba(232, 186, 76, 0.34)'
            : palette.forestCanopyLight;
        ctx.fill();
      }

      // Crisp hand-inked scalloped crown arc
      ctx.strokeStyle = palette.forestStroke;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, Math.PI * 0.92, Math.PI * 2.08);
      ctx.stroke();

      // Subtle tiny trunk stroke on sparse foreground trees
      if (rng() < 0.32) {
        ctx.beginPath();
        ctx.moveTo(t.x, t.y + t.r * 0.45);
        ctx.lineTo(t.x, t.y + t.r * 1.1);
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  // Non-forest biomes (marshes, dunes, Shire rolling hills, ash plain, tundra)
  // Skip flat polygon fills for tundra/desert/ash in Relief mode because pixel shader handles them seamlessly!
  if (
    palette.useReliefPixels &&
    (biome.type === 'tundra' || biome.type === 'desert' || biome.type === 'ash-plain')
  ) {
    return;
  }

  ctx.save();
  let fill = palette.greenHillsFill;
  if (biome.type === 'marsh') fill = palette.marshFill;
  else if (biome.type === 'desert') fill = palette.desertFill;
  else if (biome.type === 'ash-plain') fill = palette.ashFill;
  else if (biome.type === 'tundra') fill = palette.tundraFill;

  // Soft wide feather so biome tint melts naturally into parchment
  ctx.save();
  traceClosedPath(ctx, organicPts);
  ctx.filter = 'blur(14px)';
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  traceClosedPath(ctx, organicPts);
  ctx.clip();

  if (biome.type === 'marsh') {
    ctx.strokeStyle = palette.forestStroke;
    ctx.lineWidth = 0.8;
    for (let y = minY; y <= maxY; y += 13) {
      for (let x = minX; x <= maxX; x += 20) {
        const mx = x + (rng() - 0.5) * 10;
        const my = y + (rng() - 0.5) * 6;
        ctx.beginPath();
        ctx.moveTo(mx - 6, my);
        ctx.lineTo(mx + 6, my);
        ctx.moveTo(mx - 2, my);
        ctx.lineTo(mx - 3, my - 4);
        ctx.moveTo(mx + 2, my);
        ctx.lineTo(mx + 3, my - 4);
        ctx.stroke();
      }
    }
  } else if (biome.type === 'desert') {
    ctx.strokeStyle = palette.coastRipple;
    ctx.lineWidth = 0.9;
    for (let y = minY; y <= maxY; y += 28) {
      for (let x = minX; x <= maxX; x += 50) {
        const dx = x + (rng() - 0.5) * 20;
        const dy = y + (rng() - 0.5) * 12;
        ctx.beginPath();
        ctx.moveTo(dx - 14, dy);
        ctx.quadraticCurveTo(dx, dy - 5, dx + 14, dy);
        ctx.stroke();
      }
    }
  } else if (biome.type === 'green-hills') {
    ctx.strokeStyle = palette.forestStroke;
    ctx.lineWidth = 0.75;
    ctx.globalAlpha = 0.42;
    for (let y = minY; y <= maxY; y += 18) {
      for (let x = minX; x <= maxX; x += 26) {
        const hx = x + (rng() - 0.5) * 12;
        const hy = y + (rng() - 0.5) * 8;
        ctx.beginPath();
        ctx.arc(hx, hy + 4, 7, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}

function drawRoads(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
  ctx.save();
  ctx.strokeStyle = palette.roadStroke;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const road of ROADS) {
    traceSmoothPolyline(ctx, road.points);
    ctx.lineWidth = road.major ? 1.55 : 1.15;
    ctx.setLineDash(road.major ? [5, 5] : [3, 5]);
    ctx.stroke();
  }
  ctx.setLineDash([]);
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

function drawRegionCalligraphy(ctx: CanvasRenderingContext2D, palette: MapThemePalette, era: EraId): void {
  const isSecondAge = isSecondAgeGeography(era);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const lbl of REGION_LABELS) {
    if (lbl.eraOnly === 'second-age' && !isSecondAge) continue;
    if (lbl.eraOnly === 'third-age' && isSecondAge) continue;

    const text = lbl.eraText?.[era] ?? lbl.text;
    const lines = text.split('\n');

    ctx.save();
    ctx.translate(lbl.coords[0], lbl.coords[1]);
    if (lbl.rotation) ctx.rotate(lbl.rotation);

    const fontSize = lbl.size === 'lg' ? 23 : lbl.size === 'md' ? 15.5 : 11.5;
    const weight = lbl.isWater ? '500' : '600';
    const fontStyle = lbl.isWater ? 'italic ' : '';
    ctx.font = `${fontStyle}${weight} ${fontSize}px "Cinzel", Georgia, serif`;
    ctx.fillStyle = lbl.isWater ? palette.regionWaterText : palette.regionText;
    ctx.strokeStyle = palette.regionHalo;
    ctx.lineWidth = lbl.isWater ? 2.2 : 3.4;
    ctx.lineJoin = 'round';

    const spacing = lbl.size === 'lg' ? 6.5 : lbl.size === 'md' ? 4.2 : 2.6;
    const lineHeight = fontSize * 1.28;

    lines.forEach((line, idx) => {
      const y = (idx - (lines.length - 1) / 2) * lineHeight;
      drawSpacedText(ctx, line, 0, y, spacing);
    });

    ctx.restore();
  }

  ctx.restore();
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  letterSpacing: number
): void {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) + letterSpacing * Math.max(0, chars.length - 1);
  let cursor = centerX - totalWidth / 2;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cx = cursor + widths[i] / 2;
    ctx.strokeText(ch, cx, y);
    ctx.fillText(ch, cx, y);
    cursor += widths[i] + letterSpacing;
  }
}

/**
 * Bakes and caches a full 2400x1600 artisanal cartographic terrain canvas for a given theme + era.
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
  canvas.width = WORLD_WIDTH;
  canvas.height = WORLD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  if (palette.useReliefPixels) {
    sampleReliefPixels(ctx, heightmap, isSecondAge);
  } else {
    // 1. Ocean backdrop gradient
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

  if (!palette.useReliefPixels) {
    // 2. Compass Rose, rhumb lines, and Tolkien sea wave hatches (Parchment & Dark Atlas)
    drawCompassRose(ctx, 275, 925, palette);
    drawOceanWaveHatches(ctx, palette, isSecondAge);
  } else {
    // Subtle translucent compass watermark in Belegaer for Relief
    ctx.save();
    ctx.globalAlpha = 0.55;
    drawCompassRose(ctx, 275, 925, palette);
    ctx.restore();
  }

  // 3. Concentric Tolkien shoreline wave ripples (Parchment & Dark Atlas; Relief uses real turquoise coastal shelf + live surf!)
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

  const drawClosedCoastRipples = (pts: readonly Point2D[]) => {
    ctx.save();
    ctx.lineJoin = 'round';
    const widths = [5, 11, 18];
    const alphas = [0.38, 0.2, 0.1];
    for (let i = 0; i < widths.length; i++) {
      traceClosedPath(ctx, pts);
      ctx.strokeStyle = palette.coastRipple;
      ctx.lineWidth = widths[i];
      ctx.globalAlpha = alphas[i];
      ctx.stroke();
    }
    ctx.restore();
  };

  const craggyIslands = ISLAND_POLYGONS.map((isl, i) => ({
    ...isl,
    pts: subdivideClosedPolygon(isl.points, 0.16, 1, 900 + i * 37),
  }));
  const craggyNumenor = subdivideClosedPolygon(NUMENOR_POLYGON, 0.14, 1, 999);

  if (!palette.useReliefPixels) {
    drawOpenCoastRipples(CRAGGY_WEST_COAST);
    for (const isl of craggyIslands) {
      drawClosedCoastRipples(isl.pts);
    }
    if (isSecondAge) {
      drawClosedCoastRipples(craggyNumenor);
    }

    // 4. Fill Landmasses (Parchment & Dark Atlas)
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
    for (const isl of craggyIslands) {
      fillLand(isl.pts);
    }
    if (isSecondAge) {
      fillLand(craggyNumenor);
    }
  }

  // 5. Biomes, Roads, Inland Waters, Rivers, Hills, and Mountains (clipped to continent!)
  ctx.save();
  traceClosedPath(ctx, CRAGGY_CONTINENT_FILL);
  ctx.clip();

  if (!palette.useReliefPixels) {
    for (const biome of BIOMES) {
      if (biome.eraOnly === 'second-age' && !isSecondAge) continue;
      if (biome.eraOnly === 'third-age' && isSecondAge) continue;
      drawBiomeOverlay(ctx, biome, palette, rng);
    }
  } else {
    // In Relief mode, only softly tint the Dead Marshes bog (forests & biomes are baked naturally into relief pixels!)
    for (const biome of BIOMES) {
      if (biome.type === 'marsh') {
        drawBiomeOverlay(ctx, biome, palette, rng);
      }
    }
  }

  // Volcanic ember glow around Mount Doom in Third Age
  if (!isSecondAge) {
    const glow = ctx.createRadialGradient(1664, 1016, 4, 1664, 1016, 76);
    glow.addColorStop(0, palette.volcanoGlow);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(1664, 1016, 76, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Inland Seas & Lakes (smooth vector shores in ALL modes so 5x zoom stays razor-sharp!)
  for (let i = 0; i < WATER_BODIES.length; i++) {
    const body = WATER_BODIES[i];
    const pts = subdivideClosedPolygon(body.points, 0.14, 2, 1200 + i * 53);
    ctx.save();
    traceClosedPath(ctx, pts);
    if (palette.useReliefPixels) {
      // Soft turquoise shallow rim + deep inland sea center
      let cx = 0;
      let cy = 0;
      for (const [x, y] of pts) {
        cx += x;
        cy += y;
      }
      cx /= pts.length;
      cy /= pts.length;
      const lakeGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 78);
      lakeGrad.addColorStop(0, '#1e4e6e');
      lakeGrad.addColorStop(0.7, '#2f6d8c');
      lakeGrad.addColorStop(1, '#5ba0b4');
      ctx.fillStyle = lakeGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(218, 244, 248, 0.35)';
      ctx.lineWidth = 2.0;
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

  // 7. Rivers (crisp glowing waterways with soft valley bank shading in Relief)
  for (const river of RIVERS) {
    ctx.save();
    traceSmoothPolyline(ctx, river.points);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.useReliefPixels ? 'rgba(28, 72, 92, 0.42)' : palette.riverGlow;
    ctx.lineWidth = river.widthEnd + (palette.useReliefPixels ? 3.2 : 2.6);
    ctx.stroke();

    ctx.strokeStyle = palette.useReliefPixels ? '#469bc2' : palette.riverStroke;
    ctx.lineWidth = (river.widthStart + river.widthEnd) * 0.48;
    ctx.stroke();
    ctx.restore();
  }

  // 8. Canonical Roads
  drawRoads(ctx, palette);

  // 9 & 10. Hand-inked Hills & Mountain Chains (Parchment & Dark Atlas only; Relief uses sculpted 3D-lit alpine heightmap!)
  if (!palette.useReliefPixels) {
    drawHillRanges(ctx, HILL_RANGES, palette);
    for (const spine of MOUNTAIN_SPINES) {
      drawMountainRange(ctx, spine, palette, rng);
    }
  }

  ctx.restore(); // end continent clip

  // Meneltarma peak on Númenor in Second Age (Parchment & Dark Atlas)
  if (isSecondAge && !palette.useReliefPixels) {
    drawMountainRange(
      ctx,
      {
        id: 'meneltarma-spine',
        name: 'Meneltarma',
        points: [
          [214, 1184],
          [234, 1184],
        ],
        spread: 18,
        peakHeight: 0.85,
        density: 5,
      },
      palette,
      rng
    );
  }

  // 11. Crisp Inked Coastlines (Parchment & Dark Atlas only; Relief uses organic heightmap shore + turquoise shelf)
  if (!palette.useReliefPixels) {
    ctx.save();
    traceOpenPath(ctx, CRAGGY_WEST_COAST);
    ctx.strokeStyle = palette.coastStroke;
    ctx.lineWidth = 1.9;
    ctx.lineJoin = 'round';
    ctx.stroke();

    for (const isl of craggyIslands) {
      traceClosedPath(ctx, isl.pts);
      ctx.lineWidth = 1.35;
      ctx.stroke();
    }

    if (isSecondAge) {
      traceClosedPath(ctx, craggyNumenor);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 12. Third Age Decorative Cartouche (Parchment & Dark Atlas)
  if (!isSecondAge && !palette.useReliefPixels) {
    drawCartouche(ctx, palette);
  }

  // 13. Region Calligraphy (baked for Parchment/Dark Atlas; drawn razor-sharp in screen-space for Relief!)
  if (!palette.useReliefPixels) {
    drawRegionCalligraphy(ctx, palette, era);
  }

  // 14. Aged Parchment Mottling, Paper Grain & Subtle Vignette
  if (!palette.useReliefPixels) {
    drawAgedParchmentTexture(ctx, palette);
  }
  drawPaperGrain(ctx, palette.paperGrainAlpha);

  const vig = ctx.createRadialGradient(
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_HEIGHT * 0.45,
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_WIDTH * 0.68
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, palette.vignetteColor);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // Ornate antique border frame for Parchment & Dark Atlas only
  if (!palette.useReliefPixels) {
    ctx.save();
    ctx.strokeStyle = palette.coastStroke;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, WORLD_WIDTH - 28, WORLD_HEIGHT - 28);
    ctx.lineWidth = 0.9;
    ctx.strokeRect(22, 22, WORLD_WIDTH - 44, WORLD_HEIGHT - 44);
    ctx.restore();
  }

  bakedCache.set(cacheKey, canvas);
  return canvas;
}
