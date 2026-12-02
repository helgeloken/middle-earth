import {
  BIOMES,
  MOUNTAIN_SPINES,
  REGION_LABELS,
  RIVERS,
  ROADS,
  WATER_BODIES,
} from '../../data/geography';
import { isSecondAgeGeography } from '../../terrain/heightmap';
import {
  EraId,
  Location,
  LocationCategory,
  Point2D,
} from '../../types/world';
import { getDisplayNameForEra } from '../../utils/search';
import { MapThemePalette } from './themes';

export interface RenderedMarkerHit {
  location: Location;
  sx: number;
  sy: number;
  radius: number;
}

interface BBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function boxesOverlap(a: BBox, b: BBox): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function polygonCentroid(pts: readonly Point2D[]): Point2D {
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  return [sx / pts.length, sy / pts.length];
}

const LANDMARK_IDS = new Set<string>([
  'minas-tirith',
  'barad-dur',
  'mount-doom',
  'hobbiton',
  'rivendell',
  'isengard',
  'edoras',
  'helms-deep',
  'argonath',
  'black-gate',
  'minas-morgul',
  'erebor',
  'mithlond',
]);

/**
 * Unified Norgeskart + Kolmården Screen-Space Cartographic Label & Pin Engine.
 * Zero text is ever baked onto the background canvas — every single label on the map
 * is rendered here at native Retina DPR with unified typography and collision avoidance.
 */
export class UnifiedLabelEngine {
  public renderAll(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    era: EraId,
    zoom: number,
    animTime: number,
    width: number,
    height: number,
    locations: readonly Location[],
    selectedId: string | null,
    hoveredId: string | null,
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): RenderedMarkerHit[] {
    const occupied: BBox[] = [];
    const hits: RenderedMarkerHit[] = [];
    const isSecondAge = isSecondAgeGeography(era);

    // ==================== 1. INTERACTIVE LOCATION PINS & LABELS ====================
    const maxTier = zoom >= 1.48 ? 3 : zoom >= 0.98 ? 2 : 1;
    const zoomScale = Math.max(0.78, Math.min(1.12, 0.66 + zoom * 0.34));

    const visibleLocs = locations
      .filter((loc) => loc.tier <= maxTier || loc.id === selectedId || loc.id === hoveredId)
      .slice()
      .sort((a, b) => {
        const pa = a.id === selectedId ? 3 : a.id === hoveredId ? 2 : 0;
        const pb = b.id === selectedId ? 3 : b.id === hoveredId ? 2 : 0;
        if (pa !== pb) return pa - pb;
        return a.tier - b.tier; // Tier 1 first for label reservation!
      });

    interface PreparedLoc {
      loc: Location;
      sx: number;
      sy: number;
      radius: number;
      isSelected: boolean;
      isHovered: boolean;
      landmarkReveal: number;
      label?: {
        text: string;
        lx: number;
        ly: number;
        align: CanvasTextAlign;
        fontSize: number;
      };
    }

    const prepared: PreparedLoc[] = [];

    for (const loc of visibleLocs) {
      const [sx, sy] = worldToScreen(loc.coords[0], loc.coords[1]);
      if (sx < -70 || sx > width + 70 || sy < -70 || sy > height + 70) continue;

      const isSelected = loc.id === selectedId;
      const isHovered = loc.id === hoveredId;
      const hasLandmark = LANDMARK_IDS.has(loc.id);
      const landmarkReveal = hasLandmark ? clamp01((zoom - 1.7) / 0.65) : 0;
      const baseR = (loc.tier === 1 ? 8.2 : loc.tier === 2 ? 6.6 : 5.4) * zoomScale;
      const radius = isSelected ? baseR + 3.2 : isHovered ? baseR + 2 : baseR;

      // Reserve pin hitbox in spatial index so no region/river/forest label ever crosses a pin!
      const clearR = Math.max(radius + 3, landmarkReveal > 0.2 ? 15 * zoom * 0.45 : radius + 3);
      occupied.push({
        x1: sx - clearR,
        y1: sy - clearR,
        x2: sx + clearR,
        y2: sy + clearR,
      });

      const text = getDisplayNameForEra(loc, era);
      const fontSize = isSelected ? 14 : loc.tier === 1 ? 13 : loc.tier === 2 ? 12 : 11.5;
      const weight = loc.tier === 1 || isSelected || isHovered ? '600' : '500';
      ctx.font = `${weight} ${fontSize}px "Inter", system-ui, sans-serif`;
      const textW = ctx.measureText(text).width;
      const textH = fontSize + 3;

      const vOffset = radius + 6 + landmarkReveal * Math.min(24, zoom * 4.8);
      const hOffset = radius + 7;

      // Multi-anchor candidate placement (Bottom -> Top -> Right -> Left) like Norgeskart / Mapbox!
      const candidates: Array<{ lx: number; ly: number; align: CanvasTextAlign; box: BBox }> = [
        {
          lx: sx,
          ly: sy + vOffset + textH * 0.45,
          align: 'center',
          box: { x1: sx - textW * 0.5 - 4, y1: sy + vOffset - 1, x2: sx + textW * 0.5 + 4, y2: sy + vOffset + textH },
        },
        {
          lx: sx,
          ly: sy - vOffset - textH * 0.45,
          align: 'center',
          box: { x1: sx - textW * 0.5 - 4, y1: sy - vOffset - textH, x2: sx + textW * 0.5 + 4, y2: sy - vOffset + 1 },
        },
        {
          lx: sx + hOffset,
          ly: sy + 1,
          align: 'left',
          box: { x1: sx + hOffset - 2, y1: sy - textH * 0.5, x2: sx + hOffset + textW + 5, y2: sy + textH * 0.5 },
        },
        {
          lx: sx - hOffset,
          ly: sy + 1,
          align: 'right',
          box: { x1: sx - hOffset - textW - 5, y1: sy - textH * 0.5, x2: sx - hOffset + 2, y2: sy + textH * 0.5 },
        },
      ];

      let chosen: PreparedLoc['label'];
      if (isSelected || isHovered) {
        const c = candidates[0];
        occupied.push(c.box);
        chosen = { text, lx: c.lx, ly: c.ly, align: c.align, fontSize };
      } else {
        for (const c of candidates) {
          if (!occupied.some((b) => boxesOverlap(b, c.box))) {
            occupied.push(c.box);
            chosen = { text, lx: c.lx, ly: c.ly, align: c.align, fontSize };
            break;
          }
        }
      }

      prepared.push({
        loc,
        sx,
        sy,
        radius,
        isSelected,
        isHovered,
        landmarkReveal,
        label: chosen,
      });
    }

    // ==================== 2. CURVED RIVER, MOUNTAIN & ROAD SPLINE LABELS ====================
    // Render curved geographic feature labels UNDER location pins so pins always sit crisply on top!
    if (zoom >= 0.92) {
      this.drawWaterBodyLabels(ctx, palette, zoom, width, height, occupied, worldToScreen);
    }
    if (zoom >= 1.12) {
      this.drawBiomeLabels(ctx, palette, era, zoom, width, height, occupied, worldToScreen);
    }
    if (zoom >= 0.85) {
      this.drawCurvedMountainLabels(ctx, palette, zoom, width, height, occupied, worldToScreen);
    }
    if (zoom >= 1.05) {
      this.drawCurvedRiverLabels(ctx, palette, zoom, width, height, occupied, worldToScreen);
    }
    if (zoom >= 1.85) {
      this.drawCurvedRoadLabels(ctx, palette, zoom, width, height, occupied, worldToScreen);
    }

    // ==================== 3. COLLISION-AWARE REALM & SEA REGION LABELS ====================
    const regionFade = 1 - smoothstep(1.95, 2.75, zoom);
    if (regionFade > 0.03) {
      this.drawRegionLabels(ctx, palette, era, isSecondAge, zoom, regionFade, width, height, occupied, worldToScreen);
    }

    // ==================== 4. PAINT CRISP PINS & LOCATION LABELS ON TOP ====================
    // Paint in reverse priority so Tier 1, Hovered, and Selected draw topmost
    for (let i = prepared.length - 1; i >= 0; i--) {
      const item = prepared[i];
      const { loc, sx, sy, radius, isSelected, isHovered, landmarkReveal, label } = item;
      const catColor = palette.categoryColors[loc.category];

      hits.push({
        location: loc,
        sx,
        sy,
        radius: Math.max(radius, LANDMARK_IDS.has(loc.id) ? 13 : radius),
      });

      if (isSelected || isHovered) {
        const pulse = (Math.sin(animTime * 4.2) + 1) * 0.5;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 6 + pulse * 5, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? palette.markerSelectedGlow : catColor;
        ctx.globalAlpha = isSelected ? 0.28 * (1 - pulse * 0.4) : 0.2;
        ctx.fill();
        ctx.restore();
      }

      // Tactile Kolmården-style interactive medallion pin with crisp rim & drop shadow
      const pinAlpha = isSelected || isHovered ? Math.max(0.88, 1 - landmarkReveal * 0.4) : 1 - landmarkReveal * 0.85;
      if (pinAlpha > 0.05) {
        ctx.save();
        ctx.globalAlpha = pinAlpha;
        ctx.shadowColor = 'rgba(12, 18, 22, 0.34)';
        ctx.shadowBlur = isSelected ? 11 : 6;
        ctx.shadowOffsetY = 2;

        // Outer white/cream ring for high contrast against lush terrain
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 1.4, 0, Math.PI * 2);
        ctx.fillStyle = palette.id === 'dark-atlas' ? '#171c24' : '#fbfaf5';
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.beginPath();
        ctx.arc(sx, sy, radius - 0.4, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? palette.markerSelectedGlow : catColor;
        ctx.fill();

        this.drawCategoryGlyph(ctx, loc.category, sx, sy, radius * 0.5, '#ffffff');
        ctx.restore();
      }

      if (label) {
        const weight = loc.tier === 1 || isSelected || isHovered ? '600' : '500';
        ctx.save();
        ctx.font = `${weight} ${label.fontSize}px "Inter", system-ui, sans-serif`;
        ctx.textAlign = label.align;
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;

        ctx.strokeStyle = palette.labelHalo;
        ctx.lineWidth = 3.8;
        ctx.strokeText(label.text, label.lx, label.ly);

        ctx.fillStyle = isSelected ? palette.markerSelectedGlow : palette.labelText;
        ctx.fillText(label.text, label.lx, label.ly);
        ctx.restore();
      }
    }

    // Reverse hits back so hitTestMarker checks topmost painted first
    hits.reverse();
    return hits;
  }

  private drawRegionLabels(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    era: EraId,
    isSecondAge: boolean,
    zoom: number,
    fade: number,
    width: number,
    height: number,
    occupied: BBox[],
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const lbl of REGION_LABELS) {
      if (lbl.eraOnly === 'second-age' && !isSecondAge) continue;
      if (lbl.eraOnly === 'third-age' && isSecondAge) continue;
      if (lbl.size === 'sm' && zoom < 1.05) continue;

      const [baseSx, baseSy] = worldToScreen(lbl.coords[0], lbl.coords[1]);
      if (baseSx < -160 || baseSx > width + 160 || baseSy < -80 || baseSy > height + 80) continue;

      const rawText = lbl.eraText?.[era] ?? lbl.text;
      const text = lbl.isWater ? rawText : rawText.toUpperCase();
      const basePx = lbl.size === 'lg' ? 15 : lbl.size === 'md' ? 12.5 : 11;
      const fontSize = Math.round(basePx * Math.max(0.9, Math.min(1.28, 0.78 + zoom * 0.28)));
      const spacing = lbl.isWater ? 1.8 : lbl.size === 'lg' ? 4.5 : 3.0;

      ctx.font = lbl.isWater
        ? `italic 500 ${fontSize}px "EB Garamond", Georgia, serif`
        : `600 ${fontSize}px "Cinzel", Georgia, serif`;

      const chars = Array.from(text);
      const widths = chars.map((c) => ctx.measureText(c).width);
      const totalW = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
      const textH = fontSize + 4;

      // Try center first, then gentle N/S/E/W nudges if a pin sits on the region center!
      const offsets: Array<[number, number]> = [
        [0, 0],
        [0, 26],
        [0, -26],
        [36, 14],
        [-36, 14],
      ];

      let placed: [number, number] | null = null;
      for (const [ox, oy] of offsets) {
        const cx = baseSx + ox;
        const cy = baseSy + oy;
        const box: BBox = {
          x1: cx - totalW * 0.5 - 4,
          y1: cy - textH * 0.5 - 2,
          x2: cx + totalW * 0.5 + 4,
          y2: cy + textH * 0.5 + 2,
        };
        if (!occupied.some((b) => boxesOverlap(b, box))) {
          occupied.push(box);
          placed = [cx, cy];
          break;
        }
      }

      if (!placed) continue;

      const [px, py] = placed;
      ctx.save();
      ctx.globalAlpha = fade * (lbl.isWater ? 0.78 : 0.88);
      ctx.fillStyle = lbl.isWater
        ? palette.id === 'dark-atlas'
          ? '#8cb6d9'
          : palette.useReliefPixels
            ? '#d9f0fa'
            : '#466173'
        : palette.id === 'dark-atlas'
          ? '#d9b878'
          : palette.useReliefPixels
            ? '#283328'
            : '#4a331e';
      ctx.strokeStyle = lbl.isWater && palette.useReliefPixels ? 'rgba(18, 56, 84, 0.75)' : palette.labelHalo;
      ctx.lineWidth = 3.4;
      ctx.lineJoin = 'round';

      let cursor = px - totalW * 0.5;
      for (let i = 0; i < chars.length; i++) {
        const charX = cursor + widths[i] * 0.5;
        ctx.strokeText(chars[i], charX, py);
        ctx.fillText(chars[i], charX, py);
        cursor += widths[i] + spacing;
      }
      ctx.restore();
    }

    ctx.restore();
  }

  private drawWaterBodyLabels(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    zoom: number,
    width: number,
    height: number,
    occupied: BBox[],
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): void {
    const alpha = smoothstep(0.92, 1.35, zoom);
    ctx.save();
    ctx.font = 'italic 600 12.5px "EB Garamond", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    for (const body of WATER_BODIES) {
      if (body.id === 'nen-hithoel' && zoom < 1.65) continue;
      const center = polygonCentroid(body.points);
      const [sx, sy] = worldToScreen(center[0], center[1]);
      if (sx < -80 || sx > width + 80 || sy < -40 || sy > height + 40) continue;

      const w = ctx.measureText(body.name).width;
      const box: BBox = { x1: sx - w * 0.5 - 4, y1: sy - 8, x2: sx + w * 0.5 + 4, y2: sy + 8 };
      if (occupied.some((b) => boxesOverlap(b, box))) continue;
      occupied.push(box);

      ctx.globalAlpha = alpha * 0.92;
      ctx.strokeStyle = palette.useReliefPixels ? 'rgba(20, 62, 88, 0.82)' : palette.labelHalo;
      ctx.lineWidth = 3.2;
      ctx.strokeText(body.name, sx, sy);
      ctx.fillStyle = palette.useReliefPixels ? '#e6f7ff' : '#2a5a75';
      ctx.fillText(body.name, sx, sy);
    }

    ctx.restore();
  }

  private drawBiomeLabels(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    era: EraId,
    zoom: number,
    width: number,
    height: number,
    occupied: BBox[],
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): void {
    const isSecondAge = isSecondAgeGeography(era);
    const alpha = smoothstep(1.12, 1.65, zoom);

    ctx.save();
    ctx.font = 'italic 500 12px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    for (const biome of BIOMES) {
      if (!biome.showLabel) continue;
      if (biome.eraOnly === 'second-age' && !isSecondAge) continue;
      if (biome.eraOnly === 'third-age' && isSecondAge) continue;

      const center = polygonCentroid(biome.points);
      const [sx, sy] = worldToScreen(center[0], center[1]);
      if (sx < -80 || sx > width + 80 || sy < -40 || sy > height + 40) continue;

      const w = ctx.measureText(biome.name).width;
      const box: BBox = { x1: sx - w * 0.5 - 4, y1: sy - 8, x2: sx + w * 0.5 + 4, y2: sy + 8 };
      if (occupied.some((b) => boxesOverlap(b, box))) continue;
      occupied.push(box);

      ctx.globalAlpha = alpha * 0.86;
      ctx.strokeStyle = palette.labelHalo;
      ctx.lineWidth = 3.2;
      ctx.strokeText(biome.name, sx, sy);
      ctx.fillStyle =
        biome.type === 'forest'
          ? palette.id === 'dark-atlas'
            ? '#8ec99d'
            : '#234d28'
          : biome.type === 'marsh'
            ? '#2b595e'
            : palette.labelSubtle;
      ctx.fillText(biome.name, sx, sy);
    }

    ctx.restore();
  }

  private drawCurvedMountainLabels(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    zoom: number,
    width: number,
    height: number,
    occupied: BBox[],
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): void {
    const alpha = smoothstep(0.85, 1.35, zoom) * (1 - smoothstep(2.8, 3.9, zoom));
    if (alpha <= 0.03) return;

    const majorIds = new Set([
      'misty-mountains',
      'white-mountains',
      'grey-mountains',
      'ered-luin-north',
      'ash-mountains',
      'shadow-mountains-west',
      'red-mountains',
    ]);

    for (const spine of MOUNTAIN_SPINES) {
      if (spine.points.length < 3) continue;
      if (!majorIds.has(spine.id) && zoom < 1.55) continue;

      const screenPts = spine.points.map((p) => worldToScreen(p[0], p[1]));
      this.drawTextAlongSpline(
        ctx,
        spine.name.toUpperCase(),
        screenPts,
        {
          font: '600 10.5px "Inter", system-ui, sans-serif',
          letterSpacing: 3.2,
          fill: palette.id === 'dark-atlas' ? '#b8b2a6' : '#463f38',
          stroke: palette.labelHalo,
          strokeWidth: 3.2,
          alpha: alpha * 0.82,
        },
        width,
        height,
        occupied
      );
    }
  }

  private drawCurvedRiverLabels(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    zoom: number,
    width: number,
    height: number,
    occupied: BBox[],
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): void {
    const alpha = smoothstep(1.05, 1.55, zoom);

    for (const river of RIVERS) {
      if (river.widthEnd < 2.2 && zoom < 1.85) continue;
      if (river.points.length < 3) continue;

      // Offset slightly perpendicular to river centerline so text sits along the bank like Norgeskart!
      const screenPts = river.points.map((p) => {
        const [sx, sy] = worldToScreen(p[0], p[1]);
        return [sx, sy - 7] as [number, number];
      });

      this.drawTextAlongSpline(
        ctx,
        river.name,
        screenPts,
        {
          font: 'italic 500 11.5px "EB Garamond", Georgia, serif',
          letterSpacing: 1.1,
          fill: palette.id === 'dark-atlas' ? '#7ec0e6' : '#1b587a',
          stroke: palette.labelHalo,
          strokeWidth: 3.0,
          alpha: alpha * 0.9,
        },
        width,
        height,
        occupied
      );
    }
  }

  private drawCurvedRoadLabels(
    ctx: CanvasRenderingContext2D,
    palette: MapThemePalette,
    zoom: number,
    width: number,
    height: number,
    occupied: BBox[],
    worldToScreen: (wx: number, wy: number) => [number, number]
  ): void {
    const alpha = smoothstep(1.85, 2.5, zoom);

    for (const road of ROADS) {
      if (!road.major && zoom < 2.6) continue;
      if (road.points.length < 3) continue;

      const screenPts = road.points.map((p) => {
        const [sx, sy] = worldToScreen(p[0], p[1]);
        return [sx, sy - 6] as [number, number];
      });

      this.drawTextAlongSpline(
        ctx,
        road.name,
        screenPts,
        {
          font: '500 10px "Inter", system-ui, sans-serif',
          letterSpacing: 1.0,
          fill: palette.id === 'dark-atlas' ? '#c9a664' : '#664828',
          stroke: palette.labelHalo,
          strokeWidth: 2.8,
          alpha: alpha * 0.82,
        },
        width,
        height,
        occupied
      );
    }
  }

  /**
   * Samples a polyline around its midpoint, orients upright left-to-right, verifies
   * no bounding-box collision with existing labels/pins, and renders curved characters!
   */
  private drawTextAlongSpline(
    ctx: CanvasRenderingContext2D,
    text: string,
    pts: Array<[number, number]>,
    style: {
      font: string;
      letterSpacing: number;
      fill: string;
      stroke: string;
      strokeWidth: number;
      alpha: number;
    },
    width: number,
    height: number,
    occupied: BBox[]
  ): void {
    if (pts.length < 2) return;

    // Build cumulative arc-length table
    const segLens: number[] = [];
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      segLens.push(len);
      totalLen += len;
    }

    ctx.save();
    ctx.font = style.font;
    const chars = Array.from(text);
    const charWidths = chars.map((c) => ctx.measureText(c).width);
    const textSpan =
      charWidths.reduce((a, b) => a + b, 0) + style.letterSpacing * Math.max(0, chars.length - 1);

    if (totalLen < textSpan * 1.25) {
      ctx.restore();
      return;
    }

    const sampleAt = (dist: number): { x: number; y: number; angle: number } => {
      let acc = 0;
      for (let i = 0; i < segLens.length; i++) {
        const sl = segLens[i];
        if (acc + sl >= dist || i === segLens.length - 1) {
          const t = sl > 1e-5 ? clamp01((dist - acc) / sl) : 0;
          const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t;
          const y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
          const angle = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
          return { x, y, angle };
        }
        acc += sl;
      }
      return { x: pts[0][0], y: pts[0][1], angle: 0 };
    };

    // Try 3 positions along the spline (50%, 35%, 65%) to find an unobstructed, on-screen stretch
    for (const frac of [0.5, 0.34, 0.66]) {
      const startDist = totalLen * frac - textSpan * 0.5;
      const endDist = startDist + textSpan;
      if (startDist < 8 || endDist > totalLen - 8) continue;

      const pStart = sampleAt(startDist);
      const pEnd = sampleAt(endDist);
      if (
        pStart.x < 20 ||
        pStart.x > width - 20 ||
        pStart.y < 20 ||
        pStart.y > height - 20 ||
        pEnd.x < 20 ||
        pEnd.x > width - 20 ||
        pEnd.y < 20 ||
        pEnd.y > height - 20
      ) {
        continue;
      }

      // Ensure upright left-to-right reading order
      const reverse = pEnd.x < pStart.x;

      const charPlacements: Array<{ ch: string; x: number; y: number; angle: number; box: BBox }> = [];
      let cursor = 0;
      let collided = false;

      for (let i = 0; i < chars.length; i++) {
        const cw = charWidths[i];
        const d = reverse ? endDist - (cursor + cw * 0.5) : startDist + cursor + cw * 0.5;
        const samp = sampleAt(d);
        const angle = reverse ? samp.angle + Math.PI : samp.angle;
        const box: BBox = {
          x1: samp.x - 7,
          y1: samp.y - 7,
          x2: samp.x + 7,
          y2: samp.y + 7,
        };
        if (occupied.some((b) => boxesOverlap(b, box))) {
          collided = true;
          break;
        }
        charPlacements.push({ ch: chars[i], x: samp.x, y: samp.y, angle, box });
        cursor += cw + style.letterSpacing;
      }

      if (collided) continue;

      // Reserve & draw!
      for (const cp of charPlacements) {
        occupied.push(cp.box);
      }

      ctx.globalAlpha = style.alpha;
      ctx.fillStyle = style.fill;
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = style.strokeWidth;
      ctx.lineJoin = 'round';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const cp of charPlacements) {
        ctx.save();
        ctx.translate(cp.x, cp.y);
        ctx.rotate(cp.angle);
        ctx.strokeText(cp.ch, 0, 0);
        ctx.fillText(cp.ch, 0, 0);
        ctx.restore();
      }

      break;
    }

    ctx.restore();
  }

  private drawCategoryGlyph(
    ctx: CanvasRenderingContext2D,
    category: LocationCategory,
    x: number,
    y: number,
    r: number,
    color: string
  ): void {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    switch (category) {
      case 'capital': {
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          const dist = i % 2 === 0 ? r * 1.15 : r * 0.45;
          const px = x + Math.cos(a) * dist;
          const py = y + Math.sin(a) * dist;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'stronghold': {
        ctx.fillRect(x - r * 0.72, y - r * 0.72, r * 1.44, r * 1.44);
        break;
      }
      case 'haven': {
        ctx.beginPath();
        ctx.arc(x, y - r * 0.1, r * 0.78, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, y - r * 0.75);
        ctx.lineTo(x, y + r * 0.65);
        ctx.stroke();
        break;
      }
      case 'battle': {
        ctx.beginPath();
        ctx.moveTo(x - r * 0.78, y - r * 0.78);
        ctx.lineTo(x + r * 0.78, y + r * 0.78);
        ctx.moveTo(x + r * 0.78, y - r * 0.78);
        ctx.lineTo(x - r * 0.78, y + r * 0.78);
        ctx.stroke();
        break;
      }
      case 'landmark': {
        ctx.beginPath();
        ctx.moveTo(x, y - r * 0.9);
        ctx.lineTo(x + r * 0.85, y + r * 0.7);
        ctx.lineTo(x - r * 0.85, y + r * 0.7);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'region': {
        ctx.beginPath();
        ctx.moveTo(x, y - r * 0.9);
        ctx.lineTo(x + r * 0.85, y);
        ctx.lineTo(x, y + r * 0.9);
        ctx.lineTo(x - r * 0.85, y);
        ctx.closePath();
        ctx.stroke();
        break;
      }
      default: {
        ctx.beginPath();
        ctx.arc(x, y, r * 0.58, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  }
}
