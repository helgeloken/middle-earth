import {
  BIOMES,
  HILL_RANGES,
  ISLAND_POLYGONS,
  MAIN_CONTINENT_POLYGON,
  MOUNTAIN_SPINES,
  NUMENOR_POLYGON,
  RIVERS,
  WATER_BODIES,
} from '../data/geography';
import {
  EraId,
  HeightmapData,
  Point2D,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../types/world';

const DEFAULT_GRID_W = 1200;
const DEFAULT_GRID_H = 800;

function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbmNoise(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * smoothNoise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return value / norm;
}

/** Sharp ridged multifractal noise for realistic jagged alpine mountain ridges & valleys */
export function ridgedNoise(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.52;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(smoothNoise(x * freq, y * freq) * 2 - 1);
    signal *= signal * weight;
    weight = Math.max(0.22, Math.min(1, signal * 1.65));
    value += signal * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.12;
  }
  return value / norm;
}

export function pointInPolygon(x: number, y: number, polygon: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

function distToPolyline(px: number, py: number, pts: readonly Point2D[]): number {
  let minSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = distToSegmentSq(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

const heightmapCache = new Map<'second-age' | 'third-age', HeightmapData>();

export function isSecondAgeGeography(era: EraId): boolean {
  return era === 'second-age';
}

/**
 * Generates (and caches) a crisp 1200x800 deterministic Middle-earth heightmap with
 * rolling downs, river gorges, coastal hills, and ridged-multifractal alpine peaks.
 */
export function getHeightmap(era: EraId, width = DEFAULT_GRID_W, height = DEFAULT_GRID_H): HeightmapData {
  const geoKey: 'second-age' | 'third-age' = isSecondAgeGeography(era) ? 'second-age' : 'third-age';
  if (width === DEFAULT_GRID_W && height === DEFAULT_GRID_H) {
    const cached = heightmapCache.get(geoKey);
    if (cached) return cached;
  }

  const elevations = new Float32Array(width * height);
  const slopes = new Float32Array(width * height * 2);
  const includeNumenor = geoKey === 'second-age';

  const cellW = WORLD_WIDTH / width;
  const cellH = WORLD_HEIGHT / height;

  const spineBounds = MOUNTAIN_SPINES.map((spine) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of spine.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = spine.spread * 3.2;
    return { spine, minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  });

  const hillBounds = HILL_RANGES.map((hill) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of hill.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = hill.spread * 2.6;
    return { hill, minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  });

  const riverBounds = RIVERS.map((river) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of river.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = 26;
    return { river, minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  });

  for (let gy = 0; gy < height; gy++) {
    const wy = (gy + 0.5) * cellH;
    for (let gx = 0; gx < width; gx++) {
      const wx = (gx + 0.5) * cellW;
      const idx = gy * width + gx;

      const warpX = (fbmNoise(wx * 0.016, wy * 0.016, 3) - 0.5) * 12;
      const warpY = (fbmNoise(wx * 0.016 + 31.7, wy * 0.016 + 14.2, 3) - 0.5) * 12;
      const swx = wx + warpX;
      const swy = wy + warpY;

      let isLand = pointInPolygon(swx, swy, MAIN_CONTINENT_POLYGON);
      let isNumenor = false;

      if (!isLand && includeNumenor && wx > 95 && wx < 355 && wy > 1055 && wy < 1300) {
        if (pointInPolygon(swx, swy, NUMENOR_POLYGON)) {
          isLand = true;
          isNumenor = true;
        }
      }

      if (!isLand) {
        for (const island of ISLAND_POLYGONS) {
          if (pointInPolygon(wx, wy, island.points)) {
            isLand = true;
            break;
          }
        }
      }

      if (isLand && !isNumenor) {
        for (const body of WATER_BODIES) {
          if (pointInPolygon(swx, swy, body.points)) {
            isLand = false;
            break;
          }
        }
      }

      if (!isLand) {
        const n = fbmNoise(wx * 0.007, wy * 0.007, 3);
        elevations[idx] = -0.24 - n * 0.58;
        continue;
      }

      // Rich multi-octave rolling terrain across all plains & uplands so lowlands never feel flat!
      const macroNoise = fbmNoise(wx * 0.0042, wy * 0.0042, 4);
      const hillNoise = fbmNoise(wx * 0.015 + 11.2, wy * 0.015 + 7.4, 4);
      const localUndulation = ridgedNoise(wx * 0.018 + 3.4, wy * 0.018 + 8.1, 3);
      let h = 0.055 + macroNoise * 0.145 + (hillNoise - 0.35) * 0.095 + localUndulation * 0.045;

      if (isNumenor) {
        const dx = wx - 224;
        const dy = wy - 1184;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 62) {
          const t = 1 - dist / 62;
          const ridge = ridgedNoise(wx * 0.035, wy * 0.035, 3);
          h = Math.max(h, 0.14 + t * t * 0.72 * (0.7 + ridge * 0.45));
        }
      } else {
        // Canonical rolling downs & hill ranges (Weather Hills, Barrow-downs, North/South Downs, Wold)
        for (const hb of hillBounds) {
          if (wx < hb.minX || wx > hb.maxX || wy < hb.minY || wy > hb.maxY) continue;
          const dist = distToPolyline(wx + warpX * 0.6, wy + warpY * 0.6, hb.hill.points);
          const norm = dist / (hb.hill.spread * 1.45);
          if (norm < 1.8) {
            const mound = Math.exp(-norm * norm * 1.4) * (0.14 + 0.12 * localUndulation);
            h += mound;
          }
        }

        // Jagged domain-warped alpine mountain chains
        const mWarpX = (fbmNoise(wx * 0.014 + 5.1, wy * 0.014 + 2.3, 3) - 0.5) * 22;
        const mWarpY = (fbmNoise(wx * 0.014 + 19.7, wy * 0.014 + 8.9, 3) - 0.5) * 22;
        const rNoise = ridgedNoise(wx * 0.028, wy * 0.028, 4);

        for (const sb of spineBounds) {
          if (wx < sb.minX || wx > sb.maxX || wy < sb.minY || wy > sb.maxY) continue;
          const dist = distToPolyline(wx + mWarpX, wy + mWarpY, sb.spine.points);
          const normDist = dist / (sb.spine.spread * 1.42);
          if (normDist < 2.2) {
            const envelope = Math.exp(-normDist * normDist * 1.28);
            const crag = envelope * sb.spine.peakHeight * (0.54 + 0.58 * rNoise);
            if (crag > h) {
              h = Math.max(h, h * 0.2 + crag * 0.95);
            }
          }
        }

        // Distinct river valley carving (gives Norgeskart-style V-shaped contour inflections along rivers!)
        for (const rb of riverBounds) {
          if (wx < rb.minX || wx > rb.maxX || wy < rb.minY || wy > rb.maxY) continue;
          const dist = distToPolyline(wx, wy, rb.river.points);
          const valleyW = 14 + rb.river.widthEnd * 2.4;
          if (dist < valleyW) {
            const t = 1 - dist / valleyW;
            const carve = t * t * (0.065 + rb.river.widthEnd * 0.01);
            h = Math.max(0.016, h - carve);
          }
        }
      }

      elevations[idx] = Math.min(1, Math.max(0.015, h));
    }
  }

  for (let gy = 0; gy < height; gy++) {
    const y0 = Math.max(0, gy - 1);
    const y1 = Math.min(height - 1, gy + 1);
    for (let gx = 0; gx < width; gx++) {
      const x0 = Math.max(0, gx - 1);
      const x1 = Math.min(width - 1, gx + 1);
      const dzdx = (elevations[gy * width + x1] - elevations[gy * width + x0]) * 0.5;
      const dzdy = (elevations[y1 * width + gx] - elevations[y0 * width + gx]) * 0.5;
      const sIdx = (gy * width + gx) * 2;
      slopes[sIdx] = dzdx;
      slopes[sIdx + 1] = dzdy;
    }
  }

  const sampleElevation = (worldX: number, worldY: number): number => {
    const fx = Math.max(0, Math.min(width - 1.001, (worldX / WORLD_WIDTH) * width));
    const fy = Math.max(0, Math.min(height - 1.001, (worldY / WORLD_HEIGHT) * height));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const e00 = elevations[y0 * width + x0];
    const e10 = elevations[y0 * width + x1];
    const e01 = elevations[y1 * width + x0];
    const e11 = elevations[y1 * width + x1];

    return (e00 * (1 - tx) + e10 * tx) * (1 - ty) + (e01 * (1 - tx) + e11 * tx) * ty;
  };

  const result: HeightmapData = { width, height, elevations, slopes, sampleElevation };
  if (width === DEFAULT_GRID_W && height === DEFAULT_GRID_H) {
    heightmapCache.set(geoKey, result);
  }
  return result;
}

export interface TerrainSampleInfo {
  elevation: number;
  elevationFt: number;
  terrainLabel: string;
  isWater: boolean;
}

export function sampleTerrainInfo(worldX: number, worldY: number, era: EraId): TerrainSampleInfo {
  const hm = getHeightmap(era);
  const elev = hm.sampleElevation(worldX, worldY);
  const isSecondAge = isSecondAgeGeography(era);

  if (elev <= 0.005) {
    for (const body of WATER_BODIES) {
      if (pointInPolygon(worldX, worldY, body.points)) {
        return { elevation: elev, elevationFt: 0, terrainLabel: body.name, isWater: true };
      }
    }
    const seaLabel = worldX > 950 && worldY > 1060 ? 'Bay of Belfalas' : 'Belegaer · The Great Sea';
    return { elevation: elev, elevationFt: 0, terrainLabel: seaLabel, isWater: true };
  }

  const elevationFt = Math.round(elev * 14800);

  if (elev > 0.68) {
    return { elevation: elev, elevationFt, terrainLabel: 'Alpine Snow Peaks', isWater: false };
  }
  if (elev > 0.42) {
    return { elevation: elev, elevationFt, terrainLabel: 'Highland Granite Crags', isWater: false };
  }

  for (const biome of BIOMES) {
    if (biome.eraOnly === 'second-age' && !isSecondAge) continue;
    if (biome.eraOnly === 'third-age' && isSecondAge) continue;
    if (pointInPolygon(worldX, worldY, biome.points)) {
      return { elevation: elev, elevationFt, terrainLabel: biome.name, isWater: false };
    }
  }

  if (worldY < 230) return { elevation: elev, elevationFt, terrainLabel: 'Forodwaith Tundra', isWater: false };
  if (worldY > 1340) return { elevation: elev, elevationFt, terrainLabel: 'Haradwaith Sunlands', isWater: false };
  if (worldX > 1860) return { elevation: elev, elevationFt, terrainLabel: 'Steppes of Rhûn', isWater: false };
  if (worldX > 1160 && worldX < 1460 && worldY > 820 && worldY < 1010) {
    return { elevation: elev, elevationFt, terrainLabel: 'Grasslands of Rohan', isWater: false };
  }
  if (worldX > 1200 && worldX < 1540 && worldY >= 1010 && worldY < 1180) {
    return { elevation: elev, elevationFt, terrainLabel: 'Vales of Gondor', isWater: false };
  }
  if (worldX < 1080 && worldY > 340 && worldY < 760) {
    return { elevation: elev, elevationFt, terrainLabel: 'Downs of Eriador', isWater: false };
  }

  return { elevation: elev, elevationFt, terrainLabel: 'Rhovanion Plains', isWater: false };
}
