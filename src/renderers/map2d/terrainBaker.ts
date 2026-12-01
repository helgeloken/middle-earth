import {
  BIOMES,
  ISLAND_POLYGONS,
  MAIN_CONTINENT_POLYGON,
  MOUNTAIN_SPINES,
  NUMENOR_POLYGON,
  REGION_LABELS,
  RIVERS,
  WATER_BODIES,
} from '../../data/geography';
import { getHeightmap, isSecondAgeGeography } from '../../terrain/heightmap';
import {
  BiomePolygon,
  EraId,
  HeightmapData,
  MapThemeId,
  MountainSpine,
  Point2D,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../../types/world';
import { MAP_THEMES, MapThemePalette } from './themes';

const bakedCache = new Map<string, HTMLCanvasElement>();

/** Deterministic pseudo-random generator so hand-drawn mountains & trees never flicker */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function traceSmoothPolygon(ctx: CanvasRenderingContext2D, pts: readonly Point2D[]): void {
  if (pts.length < 3) return;
  const n = pts.length;
  const firstMidX = (pts[n - 1][0] + pts[0][0]) * 0.5;
  const firstMidY = (pts[n - 1][1] + pts[0][1]) * 0.5;
  ctx.beginPath();
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const midX = (curr[0] + next[0]) * 0.5;
    const midY = (curr[1] + next[1]) * 0.5;
    ctx.quadraticCurveTo(curr[0], curr[1], midX, midY);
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

function sampleReliefPixels(
  ctx: CanvasRenderingContext2D,
  heightmap: HeightmapData,
  palette: MapThemePalette,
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

  // Sun vector from Northwest for crisp cartographic hillshading
  const lx = -0.64;
  const ly = -0.58;
  const lz = 0.5;

  for (let gy = 0; gy < height; gy++) {
    const wy = (gy / height) * WORLD_HEIGHT;
    for (let gx = 0; gx < width; gx++) {
      const wx = (gx / width) * WORLD_WIDTH;
      const idx = gy * width + gx;
      const h = elevations[idx];
      const pIdx = idx * 4;

      if (h <= 0) {
        // Ocean bathymetry gradient
        const depth = Math.min(1, Math.max(0, -h / 0.85));
        const r = Math.round(82 * (1 - depth) + 24 * depth);
        const g = Math.round(138 * (1 - depth) + 56 * depth);
        const b = Math.round(162 * (1 - depth) + 84 * depth);
        data[pIdx] = r;
        data[pIdx + 1] = g;
        data[pIdx + 2] = b;
        data[pIdx + 3] = 255;
        continue;
      }

      // Compute directional hillshade
      const dzdx = slopes[idx * 2] * 9.0;
      const dzdy = slopes[idx * 2 + 1] * 9.0;
      const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
      const nx = -dzdx * invLen;
      const ny = -dzdy * invLen;
      const nz = invLen;
      const shade = Math.max(0.45, Math.min(1.24, 0.72 + (nx * lx + ny * ly + nz * lz) * 0.62));

      // Latitude & elevation color ramp
      let r: number;
      let g: number;
      let b: number;

      if (h > 0.72) {
        // Alpine snowcaps
        const t = Math.min(1, (h - 0.72) / 0.22);
        r = 166 + (242 - 166) * t;
        g = 158 + (246 - 158) * t;
        b = 148 + (248 - 148) * t;
      } else if (h > 0.44) {
        // Granite highlands
        const t = (h - 0.44) / 0.28;
        r = 148 + (166 - 148) * t;
        g = 152 + (158 - 152) * t;
        b = 114 + (148 - 114) * t;
      } else {
        // Temperate green lowlands shifting warmer south & drier east
        const southFactor = Math.max(0, Math.min(1, (wy - 1150) / 420));
        const northFactor = Math.max(0, Math.min(1, (240 - wy) / 220));
        const eastDry = Math.max(0, Math.min(1, (wx - 1780) / 480));
        r = 132 + h * 65 + southFactor * 68 + eastDry * 42 + northFactor * 55;
        g = 156 + h * 26 + southFactor * 16 + eastDry * 12 + northFactor * 42;
        b = 104 + h * 15 - southFactor * 24 - eastDry * 16 + northFactor * 78;
      }

      // Mordor volcanic darkening in Third Age
      if (!isSecondAge && wx > 1595 && wx < 1865 && wy > 940 && wy < 1165) {
        const blend = 0.58;
        r = r * (1 - blend) + 64 * blend;
        g = g * (1 - blend) + 54 * blend;
        b = b * (1 - blend) + 52 * blend;
      }

      data[pIdx] = Math.min(255, Math.max(0, Math.round(r * shade)));
      data[pIdx + 1] = Math.min(255, Math.max(0, Math.round(g * shade)));
      data[pIdx + 2] = Math.min(255, Math.max(0, Math.round(b * shade)));
      data[pIdx + 3] = 255;
    }
  }

  sctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(smallCanvas, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  ctx.restore();

  // Subtle highlight on coastal edges
  ctx.save();
  ctx.strokeStyle = palette.coastRipple;
  ctx.lineWidth = 4;
  traceSmoothPolygon(ctx, MAIN_CONTINENT_POLYGON);
  ctx.stroke();
  ctx.restore();
}

function drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number, palette: MapThemePalette): void {
  ctx.save();
  ctx.translate(cx, cy);

  // Subtle radiating rhumb lines across the ocean
  ctx.strokeStyle = palette.rhumbLine;
  ctx.lineWidth = 1;
  for (let i = 0; i < 16; i++) {
    const angle = (i * Math.PI) / 8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 58, Math.sin(angle) * 58);
    ctx.lineTo(Math.cos(angle) * 920, Math.sin(angle) * 920);
    ctx.stroke();
  }

  // Outer engraved rings
  ctx.strokeStyle = palette.compassSecondary;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.stroke();

  // Degree tick marks
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16;
    const inner = i % 4 === 0 ? 44 : 48;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * 56, Math.sin(a) * 56);
    ctx.stroke();
  }

  // Intercardinal points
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

  // Cardinal points (N/E/S/W)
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

  // Center jewel
  ctx.beginPath();
  ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = palette.compassPrimary;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = palette.markerBg;
  ctx.fill();

  // Cardinal labels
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

function drawMountainRange(
  ctx: CanvasRenderingContext2D,
  spine: MountainSpine,
  palette: MapThemePalette,
  rng: () => number
): void {
  const peaks: Array<{ x: number; y: number; h: number; w: number }> = [];

  for (let i = 0; i < spine.points.length - 1; i++) {
    const [x0, y0] = spine.points[i];
    const [x1, y1] = spine.points[i + 1];
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const count = Math.max(2, Math.round((segLen / 40) * (spine.density / 10)));

    for (let k = 0; k < count; k++) {
      const t = (k + rng() * 0.65) / count;
      const px = x0 + (x1 - x0) * t + (rng() - 0.5) * spine.spread * 0.9;
      const py = y0 + (y1 - y0) * t + (rng() - 0.5) * spine.spread * 0.72;
      const scale = (0.65 + rng() * 0.65) * spine.peakHeight;
      peaks.push({
        x: px,
        y: py,
        h: 12 + scale * 18,
        w: 14 + scale * 19,
      });
    }
  }

  // Painter's algorithm: sort north-to-south so southern peaks naturally overlap northern foothills
  peaks.sort((a, b) => a.y - b.y);

  const isRelief = palette.useReliefPixels;

  for (const p of peaks) {
    const apexX = p.x;
    const apexY = p.y - p.h;
    const leftX = p.x - p.w;
    const rightX = p.x + p.w;
    const baseY = p.y;
    const ridgeX = p.x + (rng() - 0.5) * 4;

    ctx.save();
    // Sunlit western slope
    ctx.beginPath();
    ctx.moveTo(leftX, baseY);
    ctx.lineTo(apexX, apexY);
    ctx.lineTo(ridgeX, baseY + 1);
    ctx.closePath();
    ctx.fillStyle = isRelief ? 'rgba(220, 214, 202, 0.34)' : palette.mountainFillLight;
    ctx.fill();

    // Shaded eastern slope (classic Tolkien ink shading)
    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.lineTo(rightX, baseY);
    ctx.lineTo(ridgeX, baseY + 1);
    ctx.closePath();
    ctx.fillStyle = isRelief ? 'rgba(42, 38, 34, 0.28)' : palette.mountainFillShadow;
    ctx.fill();

    // Snow highlight on tall peaks
    if (p.h > 22 && !isRelief) {
      ctx.beginPath();
      ctx.moveTo(apexX, apexY);
      ctx.lineTo(apexX - p.w * 0.34, apexY + p.h * 0.34);
      ctx.lineTo(apexX + p.w * 0.22, apexY + p.h * 0.3);
      ctx.closePath();
      ctx.fillStyle = palette.mountainSnow;
      ctx.globalAlpha = 0.75;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Crisp hand-inked outline & central ridge crease
    ctx.strokeStyle = palette.mountainStroke;
    ctx.lineWidth = isRelief ? 0.85 : 1.15;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(leftX, baseY);
    ctx.lineTo(apexX, apexY);
    ctx.lineTo(rightX, baseY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.lineTo(ridgeX, baseY);
    ctx.lineWidth = 0.75;
    ctx.globalAlpha = 0.65;
    ctx.stroke();
    ctx.restore();
  }
}

function subdivideOrganicPolygon(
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
      if (len > 14) {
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
  const organicPts = subdivideOrganicPolygon(biome.points, 0.28, 2, hash);

  ctx.save();
  traceSmoothPolygon(ctx, organicPts);

  let fill = palette.forestFill;
  switch (biome.type) {
    case 'golden-forest':
      fill = palette.forestGoldenFill;
      break;
    case 'dark-forest':
      fill = palette.forestDarkFill;
      break;
    case 'marsh':
      fill = palette.marshFill;
      break;
    case 'desert':
      fill = palette.desertFill;
      break;
    case 'ash-plain':
      fill = palette.ashFill;
      break;
    case 'green-hills':
      fill = palette.greenHillsFill;
      break;
    case 'tundra':
      fill = palette.tundraFill;
      break;
  }

  // Soft watercolor edge feathering so biomes blend organically into terrain
  ctx.save();
  ctx.filter = palette.useReliefPixels ? 'blur(9px)' : 'blur(4px)';
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();

  // Clip inside organic biome to stamp procedural hand-inked trees, marsh tufts, or dunes
  traceSmoothPolygon(ctx, organicPts);
  ctx.clip();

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

  if (biome.type === 'forest' || biome.type === 'dark-forest' || biome.type === 'golden-forest') {
    const step = biome.type === 'dark-forest' ? 16 : 19;
    ctx.strokeStyle = palette.forestStroke;
    ctx.lineWidth = 0.9;
    for (let y = minY; y <= maxY; y += step) {
      for (let x = minX; x <= maxX; x += step) {
        if (rng() < 0.25) continue;
        const tx = x + (rng() - 0.5) * 11;
        const ty = y + (rng() - 0.5) * 9;
        const r = 4.2 + rng() * 3.6;

        // Tolkien-style scalloped tree canopy puff
        ctx.beginPath();
        ctx.arc(tx, ty, r, Math.PI * 0.95, Math.PI * 2.05);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(tx, ty + 0.5);
        ctx.lineTo(tx, ty + 3.5);
        ctx.stroke();
      }
    }
  } else if (biome.type === 'marsh') {
    ctx.strokeStyle = palette.forestStroke;
    ctx.lineWidth = 0.85;
    for (let y = minY; y <= maxY; y += 14) {
      for (let x = minX; x <= maxX; x += 22) {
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
    ctx.lineWidth = 1;
    for (let y = minY; y <= maxY; y += 26) {
      for (let x = minX; x <= maxX; x += 48) {
        const dx = x + (rng() - 0.5) * 18;
        const dy = y + (rng() - 0.5) * 10;
        ctx.beginPath();
        ctx.moveTo(dx - 14, dy);
        ctx.quadraticCurveTo(dx, dy - 6, dx + 14, dy);
        ctx.stroke();
      }
    }
  } else if (biome.type === 'green-hills') {
    ctx.strokeStyle = palette.forestStroke;
    ctx.lineWidth = 0.8;
    ctx.globalAlpha = 0.45;
    for (let y = minY; y <= maxY; y += 20) {
      for (let x = minX; x <= maxX; x += 30) {
        const hx = x + (rng() - 0.5) * 12;
        const hy = y + (rng() - 0.5) * 8;
        ctx.beginPath();
        ctx.arc(hx, hy + 4, 8, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    }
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
    const v = rng() > 0.5 ? 255 : 30;
    img.data[i] = v;
    img.data[i + 1] = v - 10;
    img.data[i + 2] = v - 20;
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

    const fontSize = lbl.size === 'lg' ? 24 : lbl.size === 'md' ? 16 : 12;
    const weight = lbl.isWater ? '500' : '600';
    const fontStyle = lbl.isWater ? 'italic ' : '';
    ctx.font = `${fontStyle}${weight} ${fontSize}px "Cinzel", Georgia, serif`;
    ctx.fillStyle = lbl.isWater ? palette.regionWaterText : palette.regionText;
    ctx.strokeStyle = palette.regionHalo;
    ctx.lineWidth = lbl.isWater ? 2.5 : 3.5;
    ctx.lineJoin = 'round';

    const spacing = lbl.size === 'lg' ? 6 : lbl.size === 'md' ? 4 : 2.5;
    const lineHeight = fontSize * 1.25;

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
 * Bakes and caches a full 2400x1600 cartographic terrain canvas for a given theme + era.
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
    sampleReliefPixels(ctx, heightmap, palette, isSecondAge);
  } else {
    // 1. Ocean backdrop gradient
    const seaGrad = ctx.createRadialGradient(
      WORLD_WIDTH * 0.25,
      WORLD_HEIGHT * 0.55,
      100,
      WORLD_WIDTH * 0.4,
      WORLD_HEIGHT * 0.5,
      WORLD_WIDTH * 0.9
    );
    seaGrad.addColorStop(0, palette.seaBase);
    seaGrad.addColorStop(1, palette.seaDeep);
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }

  // 2. Compass Rose & radiating rhumb lines in the Sundering Seas
  drawCompassRose(ctx, 290, 895, palette);

  // 3. Concentric coastal wave ripples (classic Tolkien sea hachures)
  const drawCoastRipples = (pts: readonly Point2D[]) => {
    ctx.save();
    for (let ring = 1; ring <= 3; ring++) {
      traceSmoothPolygon(ctx, pts);
      ctx.strokeStyle = palette.coastRipple;
      ctx.lineWidth = ring * 8;
      ctx.globalAlpha = 0.52 / ring;
      ctx.stroke();
    }
    ctx.restore();
  };

  if (!palette.useReliefPixels) {
    drawCoastRipples(MAIN_CONTINENT_POLYGON);
    for (const isl of ISLAND_POLYGONS) {
      drawCoastRipples(isl.points);
    }
    if (isSecondAge) {
      drawCoastRipples(NUMENOR_POLYGON);
    }

    // 4. Fill Landmasses
    const fillLand = (pts: readonly Point2D[]) => {
      ctx.save();
      traceSmoothPolygon(ctx, pts);
      const landGrad = ctx.createLinearGradient(500, 0, 2200, 1600);
      landGrad.addColorStop(0, palette.landBase);
      landGrad.addColorStop(1, palette.landHigh);
      ctx.fillStyle = landGrad;
      ctx.fill();
      ctx.restore();
    };

    fillLand(MAIN_CONTINENT_POLYGON);
    for (const isl of ISLAND_POLYGONS) {
      fillLand(isl.points);
    }
    if (isSecondAge) {
      fillLand(NUMENOR_POLYGON);
    }
  }

  // Sunken Númenor bathymetric ghost outline only when comparing all ages
  if (era === 'all') {
    ctx.save();
    traceSmoothPolygon(ctx, NUMENOR_POLYGON);
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = palette.sunkenNumenorStroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Biomes (clipped to continent so forests/marshes stay neatly on land)
  ctx.save();
  traceSmoothPolygon(ctx, MAIN_CONTINENT_POLYGON);
  ctx.clip();

  for (const biome of BIOMES) {
    if (biome.eraOnly === 'second-age' && !isSecondAge) continue;
    if (biome.eraOnly === 'third-age' && isSecondAge) continue;
    drawBiomeOverlay(ctx, biome, palette, rng);
  }

  // Volcanic ember glow around Mount Doom in Third Age
  if (!isSecondAge) {
    const glow = ctx.createRadialGradient(1664, 1016, 4, 1664, 1016, 78);
    glow.addColorStop(0, palette.volcanoGlow);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(1664, 1016, 78, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Inland Seas & Lakes
  for (const body of WATER_BODIES) {
    ctx.save();
    traceSmoothPolygon(ctx, body.points);
    ctx.fillStyle = palette.seaBase;
    ctx.fill();
    ctx.strokeStyle = palette.coastStroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // 7. Rivers (smooth tapered strokes)
  for (const river of RIVERS) {
    ctx.save();
    traceSmoothPolyline(ctx, river.points);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.riverGlow;
    ctx.lineWidth = river.widthEnd + 3.2;
    ctx.stroke();

    ctx.strokeStyle = palette.riverStroke;
    ctx.lineWidth = (river.widthStart + river.widthEnd) * 0.5;
    ctx.stroke();
    ctx.restore();
  }

  // 8. Mountain Chains
  for (const spine of MOUNTAIN_SPINES) {
    drawMountainRange(ctx, spine, palette, rng);
  }

  ctx.restore(); // end continent clip

  // Númenor's central sacred mountain Meneltarma in Second Age
  if (isSecondAge) {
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
        density: 4,
      },
      palette,
      rng
    );
  }

  // 9. Crisp Inked Coastlines
  const strokeCoast = (pts: readonly Point2D[], width = 1.9) => {
    ctx.save();
    traceSmoothPolygon(ctx, pts);
    ctx.strokeStyle = palette.coastStroke;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  };

  strokeCoast(MAIN_CONTINENT_POLYGON, 2.0);
  for (const isl of ISLAND_POLYGONS) {
    strokeCoast(isl.points, 1.4);
  }
  if (isSecondAge) {
    strokeCoast(NUMENOR_POLYGON, 1.8);
  }

  // 10. Region Calligraphy
  drawRegionCalligraphy(ctx, palette, era);

  // 11. Subtle Paper Grain & Antique Edge Vignette
  drawPaperGrain(ctx, palette.paperGrainAlpha);

  const vig = ctx.createRadialGradient(
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_HEIGHT * 0.42,
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_WIDTH * 0.65
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, palette.vignetteColor);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // Decorative subtle double cartographic border
  ctx.save();
  ctx.strokeStyle = palette.coastStroke;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, WORLD_WIDTH - 36, WORLD_HEIGHT - 36);
  ctx.lineWidth = 1;
  ctx.strokeRect(26, 26, WORLD_WIDTH - 52, WORLD_HEIGHT - 52);
  ctx.restore();

  bakedCache.set(cacheKey, canvas);
  return canvas;
}
