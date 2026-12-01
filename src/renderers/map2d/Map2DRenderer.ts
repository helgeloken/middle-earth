import { REGION_LABELS } from '../../data/geography';
import { isSecondAgeGeography } from '../../terrain/heightmap';
import {
  EraId,
  Journey,
  JourneyWaypoint,
  Location,
  LocationCategory,
  MapRenderer,
  MapRendererCallbacks,
  MapThemeId,
  Point2D,
  RulerPoint,
  ViewportCameraState,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../../types/world';
import { distanceMiles } from '../../utils/distance';
import { getDisplayNameForEra } from '../../utils/search';
import { LivingWorldLayer } from './livingWorld';
import { getBakedTerrainCanvas } from './terrainBaker';
import { MAP_THEMES, MapThemePalette } from './themes';

interface ScreenMarker {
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

const MAX_ZOOM = 5.5;
const DEFAULT_CAMERA: ViewportCameraState = {
  centerX: 1120,
  centerY: 755,
  zoom: 0.92,
};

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

function boxesOverlap(a: BBox, b: BBox): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

/** Evaluates a point along a polyline at normalized progress [0..1] */
export function sampleJourneyProgress(
  waypoints: readonly JourneyWaypoint[],
  progress: number
): { coords: Point2D; waypointIndex: number } {
  if (waypoints.length === 0) return { coords: [WORLD_WIDTH / 2, WORLD_HEIGHT / 2], waypointIndex: 0 };
  if (waypoints.length === 1) return { coords: waypoints[0].coords, waypointIndex: 0 };

  const clamped = Math.max(0, Math.min(1, progress));
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const len = Math.hypot(
      waypoints[i + 1].coords[0] - waypoints[i].coords[0],
      waypoints[i + 1].coords[1] - waypoints[i].coords[1]
    );
    segLengths.push(len);
    total += len;
  }

  if (total < 1e-6) return { coords: waypoints[0].coords, waypointIndex: 0 };

  const targetDist = clamped * total;
  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const seg = segLengths[i];
    if (accum + seg >= targetDist || i === segLengths.length - 1) {
      const localT = seg > 1e-6 ? (targetDist - accum) / seg : 0;
      const a = waypoints[i].coords;
      const b = waypoints[i + 1].coords;
      return {
        coords: [a[0] + (b[0] - a[0]) * localT, a[1] + (b[1] - a[1]) * localT],
        waypointIndex: localT > 0.72 ? i + 1 : i,
      };
    }
    accum += seg;
  }
  return { coords: waypoints[waypoints.length - 1].coords, waypointIndex: waypoints.length - 1 };
}

export class Map2DRenderer implements MapRenderer {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: MapRendererCallbacks;

  private era: EraId = 'lotr';
  private themeId: MapThemeId = 'relief';
  private bakedTerrain: HTMLCanvasElement;
  private previousTerrain: HTMLCanvasElement | null = null;
  private terrainFade = 1;
  private livingWorld = new LivingWorldLayer();

  private locations: Location[] = [];
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private activeJourneys: Journey[] = [];
  private playingJourney: Journey | null = null;
  private playProgress = 0;

  private rulerMode = false;
  private rulerPoints: RulerPoint[] = [];
  private pointerWorld: Point2D | null = null;

  private camera: ViewportCameraState = { ...DEFAULT_CAMERA };
  private targetCamera: ViewportCameraState = { ...DEFAULT_CAMERA };

  private width = 1;
  private height = 1;
  private dpr = 1;

  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginCenterX = 0;
  private dragOriginCenterY = 0;

  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 1;

  private renderedMarkers: ScreenMarker[] = [];
  private rafId = 0;
  private animTime = 0;
  private lastTimestamp = 0;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: MapRendererCallbacks, initialEra: EraId = 'lotr', initialTheme: MapThemeId = 'parchment') {
    this.container = container;
    this.callbacks = callbacks;
    this.era = initialEra;
    this.themeId = initialTheme;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'Interactive Middle-earth Cartographic Viewport');
    this.container.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;

    this.bakedTerrain = getBakedTerrainCanvas(this.themeId, this.era);

    this.handleResize();
    this.fitInitialCamera();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.bindEvents();
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private getMinZoom(): number {
    return Math.max(this.width / WORLD_WIDTH, this.height / WORLD_HEIGHT);
  }

  private fitInitialCamera(): void {
    const minZoom = this.getMinZoom();
    const idealZoom = Math.max(minZoom, Math.min(1.04, Math.min(this.width / 1600, this.height / 1000)));
    this.camera = this.clampCamera({ centerX: 1120, centerY: 755, zoom: idealZoom });
    this.targetCamera = { ...this.camera };
    this.callbacks.onCameraChange({ ...this.camera });
  }

  private handleResize(): void {
    const rect = this.container.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    // Re-clamp camera on resize so viewport never exposes void outside the map
    this.targetCamera = this.clampCamera(this.targetCamera);
    this.camera = this.clampCamera(this.camera);
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('dblclick', this.onDoubleClick);
    this.canvas.addEventListener('keydown', this.onKeyDown);
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    this.canvas.removeEventListener('keydown', this.onKeyDown);
    this.canvas.remove();
  }

  // ==================== PUBLIC MapRenderer INTERFACE ====================

  public setEra(era: EraId): void {
    if (this.era === era) return;
    this.era = era;
    this.swapTerrain();
  }

  public setTheme(theme: MapThemeId): void {
    if (this.themeId === theme) return;
    this.themeId = theme;
    this.swapTerrain();
  }

  private swapTerrain(): void {
    this.previousTerrain = this.bakedTerrain;
    this.bakedTerrain = getBakedTerrainCanvas(this.themeId, this.era);
    this.terrainFade = 0;
  }

  public setVisibleLocations(locations: Location[]): void {
    this.locations = locations;
  }

  public setSelectedLocation(locationId: string | null): void {
    this.selectedId = locationId;
  }

  public setActiveJourneys(journeys: Journey[]): void {
    this.activeJourneys = journeys;
  }

  public setPlayingJourney(journey: Journey | null, progress: number): void {
    this.playingJourney = journey;
    this.playProgress = progress;
  }

  public setRulerMode(enabled: boolean): void {
    this.rulerMode = enabled;
    this.canvas.style.cursor = enabled ? 'crosshair' : 'grab';
  }

  public setRulerPoints(points: RulerPoint[]): void {
    this.rulerPoints = points;
  }

  public flyTo(coords: Point2D, targetZoom?: number): void {
    if (this.hoveredId !== null) {
      this.hoveredId = null;
      this.callbacks.onHoverLocation(null, 0, 0);
    }
    const zoom = targetZoom !== undefined ? this.clampZoom(targetZoom) : Math.max(this.targetCamera.zoom, 1.55);
    this.targetCamera = this.clampCamera({
      centerX: coords[0],
      centerY: coords[1],
      zoom,
    });
  }

  public zoomBy(factor: number): void {
    this.targetCamera = this.clampCamera({
      ...this.targetCamera,
      zoom: this.clampZoom(this.targetCamera.zoom * factor),
    });
  }

  public resetView(): void {
    const minZoom = this.getMinZoom();
    const idealZoom = Math.max(minZoom, Math.min(1.04, Math.min(this.width / 1600, this.height / 1000)));
    this.targetCamera = this.clampCamera({
      centerX: this.era === 'second-age' ? 1020 : 1120,
      centerY: this.era === 'second-age' ? 820 : 755,
      zoom: this.era === 'second-age' ? minZoom : idealZoom,
    });
  }

  public getCameraState(): ViewportCameraState {
    return { ...this.camera };
  }

  // ==================== COORDINATE CONVERSION ====================

  private worldToScreen(wx: number, wy: number): [number, number] {
    const sx = (wx - this.camera.centerX) * this.camera.zoom + this.width * 0.5;
    const sy = (wy - this.camera.centerY) * this.camera.zoom + this.height * 0.5;
    return [sx, sy];
  }

  private screenToWorld(sx: number, sy: number): Point2D {
    const wx = (sx - this.width * 0.5) / this.camera.zoom + this.camera.centerX;
    const wy = (sy - this.height * 0.5) / this.camera.zoom + this.camera.centerY;
    return [wx, wy];
  }

  private clampZoom(zoom: number): number {
    return Math.max(this.getMinZoom(), Math.min(MAX_ZOOM, zoom));
  }

  private clampCamera(cam: ViewportCameraState): ViewportCameraState {
    const zoom = this.clampZoom(cam.zoom);
    const halfViewW = (this.width * 0.5) / zoom;
    const halfViewH = (this.height * 0.5) / zoom;

    const minCenterX = Math.min(WORLD_WIDTH * 0.5, halfViewW);
    const maxCenterX = Math.max(WORLD_WIDTH * 0.5, WORLD_WIDTH - halfViewW);
    const minCenterY = Math.min(WORLD_HEIGHT * 0.5, halfViewH);
    const maxCenterY = Math.max(WORLD_HEIGHT * 0.5, WORLD_HEIGHT - halfViewH);

    return {
      centerX: Math.max(minCenterX, Math.min(maxCenterX, cam.centerX)),
      centerY: Math.max(minCenterY, Math.min(maxCenterY, cam.centerY)),
      zoom,
    };
  }

  // ==================== INPUT HANDLERS ====================

  private hitTestMarker(sx: number, sy: number): Location | null {
    // Check in reverse paint order (topmost first)
    for (let i = this.renderedMarkers.length - 1; i >= 0; i--) {
      const m = this.renderedMarkers[i];
      const hitR = Math.max(15, m.radius + 7);
      if (Math.hypot(sx - m.sx, sy - m.sy) <= hitR) {
        return m.location;
      }
    }
    return null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    this.activePointers.set(e.pointerId, { x: sx, y: sy });

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.pinchStartZoom = this.targetCamera.zoom;
      this.isDragging = false;
      return;
    }

    if (e.button !== 0) return;

    this.isDragging = true;
    this.dragMoved = false;
    this.dragStartX = sx;
    this.dragStartY = sy;
    this.dragOriginCenterX = this.targetCamera.centerX;
    this.dragOriginCenterY = this.targetCamera.centerY;

    if (!this.rulerMode) {
      this.canvas.style.cursor = 'grabbing';
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: sx, y: sy });
    }

    if (this.activePointers.size === 2 && this.pinchStartDist > 0) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const scale = dist / this.pinchStartDist;
      this.targetCamera = this.clampCamera({
        ...this.targetCamera,
        zoom: this.clampZoom(this.pinchStartZoom * scale),
      });
      return;
    }

    if (this.isDragging) {
      const dx = sx - this.dragStartX;
      const dy = sy - this.dragStartY;
      if (Math.hypot(dx, dy) > 4) {
        this.dragMoved = true;
      }
      if (this.dragMoved) {
        this.targetCamera = this.clampCamera({
          ...this.targetCamera,
          centerX: this.dragOriginCenterX - dx / this.camera.zoom,
          centerY: this.dragOriginCenterY - dy / this.camera.zoom,
        });
      }
      return;
    }

    // Track pointer for ruler preview, terrain probe & marker hover
    const inside = sx >= 0 && sx <= this.width && sy >= 0 && sy <= this.height;
    if (!inside) {
      this.pointerWorld = null;
      this.callbacks.onCursorTerrainChange?.(null);
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this.callbacks.onHoverLocation(null, 0, 0);
      }
      return;
    }

    this.pointerWorld = this.screenToWorld(sx, sy);
    this.callbacks.onCursorTerrainChange?.(this.pointerWorld);
    const hit = this.hitTestMarker(sx, sy);
    const nextHoverId = hit?.id ?? null;

    if (nextHoverId !== this.hoveredId || hit) {
      this.hoveredId = nextHoverId;
      this.callbacks.onHoverLocation(hit, e.clientX, e.clientY);
    }

    if (this.rulerMode) {
      this.canvas.style.cursor = 'crosshair';
    } else {
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);

    if (!this.isDragging) return;
    this.isDragging = false;
    this.canvas.style.cursor = this.rulerMode ? 'crosshair' : 'grab';

    if (!this.dragMoved) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (sx < 0 || sx > this.width || sy < 0 || sy > this.height) return;

      const hit = this.hitTestMarker(sx, sy);

      if (this.rulerMode) {
        const coords = hit ? hit.coords : this.screenToWorld(sx, sy);
        const label = hit ? getDisplayNameForEra(hit, this.era) : undefined;
        this.callbacks.onRulerAddPoint({ coords, label });
      } else {
        this.callbacks.onSelectLocation(hit);
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const beforeWorld = this.screenToWorld(sx, sy);
    const zoomFactor = Math.exp(-e.deltaY * 0.0014);
    const nextZoom = this.clampZoom(this.targetCamera.zoom * zoomFactor);

    const nextCenterX = beforeWorld[0] - (sx - this.width * 0.5) / nextZoom;
    const nextCenterY = beforeWorld[1] - (sy - this.height * 0.5) / nextZoom;

    this.targetCamera = this.clampCamera({
      centerX: nextCenterX,
      centerY: nextCenterY,
      zoom: nextZoom,
    });
  };

  private onDoubleClick = (e: MouseEvent): void => {
    if (this.rulerMode) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = this.screenToWorld(sx, sy);
    this.flyTo(world, this.clampZoom(this.targetCamera.zoom * 1.65));
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const panStep = 120 / this.camera.zoom;
    switch (e.key) {
      case '+':
      case '=':
        this.zoomBy(1.3);
        break;
      case '-':
      case '_':
        this.zoomBy(1 / 1.3);
        break;
      case '0':
        this.resetView();
        break;
      case 'ArrowLeft':
        this.targetCamera = this.clampCamera({ ...this.targetCamera, centerX: this.targetCamera.centerX - panStep });
        break;
      case 'ArrowRight':
        this.targetCamera = this.clampCamera({ ...this.targetCamera, centerX: this.targetCamera.centerX + panStep });
        break;
      case 'ArrowUp':
        this.targetCamera = this.clampCamera({ ...this.targetCamera, centerY: this.targetCamera.centerY - panStep });
        break;
      case 'ArrowDown':
        this.targetCamera = this.clampCamera({ ...this.targetCamera, centerY: this.targetCamera.centerY + panStep });
        break;
    }
  };

  // ==================== RENDER LOOP ====================

  private loop = (timestamp: number): void => {
    const dt = Math.min(0.05, (timestamp - this.lastTimestamp) / 1000);
    this.lastTimestamp = timestamp;
    this.animTime += dt;

    // Smooth camera interpolation
    const ease = 1 - Math.exp(-dt * 11);
    const prevZoom = this.camera.zoom;
    const prevX = this.camera.centerX;
    const prevY = this.camera.centerY;

    this.camera.centerX += (this.targetCamera.centerX - this.camera.centerX) * ease;
    this.camera.centerY += (this.targetCamera.centerY - this.camera.centerY) * ease;
    this.camera.zoom += (this.targetCamera.zoom - this.camera.zoom) * ease;

    if (
      Math.abs(this.camera.zoom - prevZoom) > 0.0005 ||
      Math.abs(this.camera.centerX - prevX) > 0.1 ||
      Math.abs(this.camera.centerY - prevY) > 0.1
    ) {
      this.callbacks.onCameraChange({ ...this.camera });
    }

    if (this.terrainFade < 1) {
      this.terrainFade = Math.min(1, this.terrainFade + dt * 3.8);
      if (this.terrainFade >= 1) {
        this.previousTerrain = null;
      }
    }

    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  private render(): void {
    const ctx = this.ctx;
    const palette = MAP_THEMES[this.themeId];

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Ocean background outside map bounds
    ctx.fillStyle = palette.seaDeep;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Draw cached terrain canvas in world space
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.centerX, -this.camera.centerY);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (this.previousTerrain && this.terrainFade < 1) {
      ctx.drawImage(this.previousTerrain, 0, 0);
      ctx.globalAlpha = this.terrainFade;
      ctx.drawImage(this.bakedTerrain, 0, 0);
      ctx.globalAlpha = 1;
    } else {
      ctx.drawImage(this.bakedTerrain, 0, 0);
    }

    // Subtle breathing volcanic glow on Mount Doom in Third Age
    if (this.era !== 'second-age') {
      const pulse = 0.55 + Math.sin(this.animTime * 2.2) * 0.25;
      const r = 34 + pulse * 14;
      const g = ctx.createRadialGradient(1664, 1016, 2, 1664, 1016, r);
      g.addColorStop(0, `rgba(245, 95, 28, ${0.42 * pulse})`);
      g.addColorStop(1, 'rgba(245, 95, 28, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(1664, 1016, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2.5 Living World & Progressive Zoom Detail (LOD) in world space
    const halfW = (this.width * 0.5) / this.camera.zoom;
    const halfH = (this.height * 0.5) / this.camera.zoom;
    this.livingWorld.renderWorldLayer(
      ctx,
      this.themeId,
      this.era,
      this.camera.zoom,
      this.animTime,
      this.camera.centerX - halfW,
      this.camera.centerY - halfH,
      this.camera.centerX + halfW,
      this.camera.centerY + halfH
    );

    ctx.restore();

    // 3. Screen-space overlays (crisp at all zoom levels)
    if (palette.useReliefPixels) {
      this.drawReliefRegionLabels(ctx, palette);
    }
    this.drawJourneys(ctx, palette);
    this.drawRuler(ctx, palette);
    this.drawMarkersAndLabels(ctx, palette);

    ctx.restore();
  }

  private drawReliefRegionLabels(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
    // Stay crisp from 0.5x to 2.2x, then fade gracefully as you dive into ground-level micro-detail
    const fade = 1 - Math.max(0, Math.min(1, (this.camera.zoom - 2.0) / 1.1));
    if (fade <= 0.02) return;

    const isSecondAge = isSecondAgeGeography(this.era);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const lbl of REGION_LABELS) {
      if (lbl.eraOnly === 'second-age' && !isSecondAge) continue;
      if (lbl.eraOnly === 'third-age' && isSecondAge) continue;

      const [sx, sy] = this.worldToScreen(lbl.coords[0], lbl.coords[1]);
      if (sx < -160 || sx > this.width + 160 || sy < -80 || sy > this.height + 80) continue;

      const text = lbl.eraText?.[this.era] ?? lbl.text;
      const lines = text.split('\n');
      const basePx = lbl.size === 'lg' ? 18 : lbl.size === 'md' ? 13 : 10.5;
      const fontSize = Math.round(basePx * Math.max(0.85, Math.min(1.35, 0.72 + this.camera.zoom * 0.35)));
      const weight = lbl.isWater ? '500' : '600';
      const style = lbl.isWater ? 'italic ' : '';

      ctx.save();
      ctx.translate(sx, sy);
      if (lbl.rotation) ctx.rotate(lbl.rotation);
      ctx.globalAlpha = fade * (lbl.isWater ? 0.62 : 0.85);
      ctx.font = `${style}${weight} ${fontSize}px "Cinzel", Georgia, serif`;
      ctx.fillStyle = lbl.isWater ? palette.regionWaterText : palette.regionText;
      ctx.strokeStyle = palette.regionHalo;
      ctx.lineWidth = 3.2;
      ctx.lineJoin = 'round';

      const spacing = lbl.size === 'lg' ? 5 : lbl.size === 'md' ? 3.2 : 2;
      const lineH = fontSize * 1.28;
      lines.forEach((line, idx) => {
        const y = (idx - (lines.length - 1) / 2) * lineH;
        const chars = Array.from(line);
        const widths = chars.map((ch) => ctx.measureText(ch).width);
        const totalW = widths.reduce((sum, w) => sum + w, 0) + spacing * Math.max(0, chars.length - 1);
        let cursor = -totalW * 0.5;
        for (let i = 0; i < chars.length; i++) {
          const cx = cursor + widths[i] * 0.5;
          ctx.strokeText(chars[i], cx, y);
          ctx.fillText(chars[i], cx, y);
          cursor += widths[i] + spacing;
        }
      });

      ctx.restore();
    }

    ctx.restore();
  }

  private drawJourneys(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
    if (this.activeJourneys.length === 0) return;

    for (const journey of this.activeJourneys) {
      const pts = journey.waypoints.map((w) => this.worldToScreen(w.coords[0], w.coords[1]));
      if (pts.length < 2) continue;

      const isPlaying = this.playingJourney?.id === journey.id;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Soft dark halo for readability over any theme
      this.traceScreenCurve(ctx, pts);
      ctx.strokeStyle = palette.labelHalo;
      ctx.lineWidth = isPlaying ? 7 : 5.5;
      ctx.globalAlpha = 0.72;
      ctx.stroke();

      // Main animated dashed journey trail
      this.traceScreenCurve(ctx, pts);
      ctx.strokeStyle = journey.color;
      ctx.lineWidth = isPlaying ? 3.5 : 2.8;
      ctx.globalAlpha = 0.95;
      ctx.setLineDash([10, 6]);
      ctx.lineDashOffset = -this.animTime * (isPlaying ? 36 : 16);
      ctx.stroke();
      ctx.setLineDash([]);

      // Waypoint pearls
      for (let i = 0; i < pts.length; i++) {
        const [px, py] = pts[i];
        const isEndpoint = i === 0 || i === pts.length - 1;
        ctx.beginPath();
        ctx.arc(px, py, isEndpoint ? 4.8 : 2.8, 0, Math.PI * 2);
        ctx.fillStyle = palette.markerBg;
        ctx.fill();
        ctx.strokeStyle = journey.color;
        ctx.lineWidth = isEndpoint ? 2.4 : 1.6;
        ctx.stroke();
      }

      // Animated traveling playhead beacon
      if (isPlaying) {
        const sample = sampleJourneyProgress(journey.waypoints, this.playProgress);
        const [bx, by] = this.worldToScreen(sample.coords[0], sample.coords[1]);
        const pulseR = 11 + Math.sin(this.animTime * 6) * 3.5;

        ctx.beginPath();
        ctx.arc(bx, by, pulseR, 0, Math.PI * 2);
        ctx.fillStyle = journey.color;
        ctx.globalAlpha = 0.28;
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
        ctx.fillStyle = '#fff9ec';
        ctx.fill();
        ctx.strokeStyle = journey.color;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private traceScreenCurve(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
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

  private drawRuler(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
    if (this.rulerPoints.length === 0) return;

    const screenPts = this.rulerPoints.map((p) => this.worldToScreen(p.coords[0], p.coords[1]));

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Committed ruler segments
    if (screenPts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(screenPts[0][0], screenPts[0][1]);
      for (let i = 1; i < screenPts.length; i++) {
        ctx.lineTo(screenPts[i][0], screenPts[i][1]);
      }
      ctx.strokeStyle = palette.labelHalo;
      ctx.lineWidth = 5;
      ctx.stroke();

      ctx.strokeStyle = palette.markerSelectedGlow;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Segment distance pills
      ctx.font = '600 11px "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < this.rulerPoints.length - 1; i++) {
        const miles = Math.round(distanceMiles(this.rulerPoints[i].coords, this.rulerPoints[i + 1].coords));
        const mx = (screenPts[i][0] + screenPts[i + 1][0]) * 0.5;
        const my = (screenPts[i][1] + screenPts[i + 1][1]) * 0.5 - 10;
        const text = `${miles} mi`;
        const w = ctx.measureText(text).width + 12;

        ctx.fillStyle = palette.markerBg;
        ctx.strokeStyle = palette.markerSelectedGlow;
        ctx.lineWidth = 1.2;
        this.roundRect(ctx, mx - w / 2, my - 9, w, 18, 9);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = palette.labelText;
        ctx.fillText(text, mx, my + 0.5);
      }
    }

    // Live rubber-band preview line to cursor while measuring
    if (this.rulerMode && this.pointerWorld && screenPts.length > 0) {
      const last = screenPts[screenPts.length - 1];
      const [px, py] = this.worldToScreen(this.pointerWorld[0], this.pointerWorld[1]);
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(px, py);
      ctx.strokeStyle = palette.markerSelectedGlow;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // Ruler pins
    for (let i = 0; i < screenPts.length; i++) {
      const [px, py] = screenPts[i];
      ctx.beginPath();
      ctx.arc(px, py, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.markerSelectedGlow;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawMarkersAndLabels(ctx: CanvasRenderingContext2D, palette: MapThemePalette): void {
    this.renderedMarkers = [];

    // Progressive zoom disclosure thresholds
    const zoom = this.camera.zoom;
    const maxTier = zoom >= 1.52 ? 3 : zoom >= 1.02 ? 2 : 1;
    const zoomScale = Math.max(0.76, Math.min(1.08, 0.62 + zoom * 0.36));

    // Sort so selected & hovered always paint last (on top) and tier 1 wins label priority
    const visible = this.locations
      .filter((loc) => loc.tier <= maxTier || loc.id === this.selectedId || loc.id === this.hoveredId)
      .slice()
      .sort((a, b) => {
        const pa = a.id === this.selectedId ? 3 : a.id === this.hoveredId ? 2 : 0;
        const pb = b.id === this.selectedId ? 3 : b.id === this.hoveredId ? 2 : 0;
        if (pa !== pb) return pa - pb;
        return b.tier - a.tier;
      });

    // Reserve label priority for selected -> hovered -> tier 1 -> tier 2 -> tier 3
    const labelOrder = visible.slice().reverse();
    const placedLabels: BBox[] = [];
    const allowedLabelIds = new Set<string>();

    ctx.font = '600 12.5px "EB Garamond", Georgia, serif';
    for (const loc of labelOrder) {
      const [sx, sy] = this.worldToScreen(loc.coords[0], loc.coords[1]);
      if (sx < -80 || sx > this.width + 80 || sy < -60 || sy > this.height + 60) continue;

      const label = getDisplayNameForEra(loc, this.era);
      const isHighlight = loc.id === this.selectedId || loc.id === this.hoveredId;
      const fontSize = loc.tier === 1 || isHighlight ? 13.5 : 12;
      ctx.font = `${loc.tier === 1 || isHighlight ? '600' : '500'} ${fontSize}px "EB Garamond", Georgia, serif`;
      const textW = ctx.measureText(label).width;
      const box: BBox = {
        x1: sx - textW * 0.5 - 6,
        y1: sy + 9,
        x2: sx + textW * 0.5 + 6,
        y2: sy + 9 + fontSize + 6,
      };

      if (isHighlight || !placedLabels.some((b) => boxesOverlap(b, box))) {
        placedLabels.push(box);
        allowedLabelIds.add(loc.id);
      }
    }

    for (const loc of visible) {
      const [sx, sy] = this.worldToScreen(loc.coords[0], loc.coords[1]);
      if (sx < -60 || sx > this.width + 60 || sy < -60 || sy > this.height + 60) continue;

      const isSelected = loc.id === this.selectedId;
      const isHovered = loc.id === this.hoveredId;
      const hasLandmark = LANDMARK_IDS.has(loc.id);
      const landmarkReveal = hasLandmark ? Math.max(0, Math.min(1, (zoom - 1.75) / 0.65)) : 0;
      const baseR = (loc.tier === 1 ? 8.0 : loc.tier === 2 ? 6.4 : 5.2) * zoomScale;
      const radius = isSelected ? baseR + 3.2 : isHovered ? baseR + 2 : baseR;
      const catColor = palette.categoryColors[loc.category];

      this.renderedMarkers.push({ location: loc, sx, sy, radius: Math.max(radius, hasLandmark ? 12 : radius) });

      // Animated pulse halo for selected or hovered marker
      if (isSelected || isHovered) {
        const pulse = (Math.sin(this.animTime * 4.2) + 1) * 0.5;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, radius + 6 + pulse * 5, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? palette.markerSelectedGlow : catColor;
        ctx.globalAlpha = isSelected ? 0.25 * (1 - pulse * 0.45) : 0.18;
        ctx.fill();
        ctx.restore();
      }

      // Marker medallion (gently steps aside on close zoom so custom miniature landmarks shine!)
      const pinAlpha = isSelected || isHovered ? Math.max(0.85, 1 - landmarkReveal * 0.5) : 1 - landmarkReveal * 0.88;
      if (pinAlpha > 0.05) {
        ctx.save();
        ctx.globalAlpha = pinAlpha;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
        ctx.shadowBlur = isSelected ? 10 : 5;
        ctx.shadowOffsetY = 1.5;

        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? catColor : palette.markerBg;
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = isSelected ? '#fff8eb' : catColor;
        ctx.lineWidth = isSelected ? 2.4 : 1.9;
        ctx.stroke();

        // Category glyph inside medallion
        this.drawCategoryGlyph(
          ctx,
          loc.category,
          sx,
          sy,
          radius * 0.52,
          isSelected ? '#fff8eb' : catColor
        );
        ctx.restore();
      }

      // Crisp calligraphy label (shifts neatly below miniature architecture when zoomed close)
      if (allowedLabelIds.has(loc.id)) {
        const label = getDisplayNameForEra(loc, this.era);
        const fontSize = isSelected ? 14.5 : loc.tier === 1 ? 13.5 : 12;
        const labelOffsetY = radius + 6 + landmarkReveal * Math.min(28, zoom * 5.6);
        ctx.save();
        ctx.font = `${loc.tier === 1 || isSelected || isHovered ? '600' : '500'} ${fontSize}px "EB Garamond", Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = palette.labelHalo;
        ctx.lineWidth = 3.8;
        ctx.strokeText(label, sx, sy + labelOffsetY);
        ctx.fillStyle = isSelected ? catColor : palette.labelText;
        ctx.fillText(label, sx, sy + labelOffsetY);
        ctx.restore();
      }
    }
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
        // 4-point star crown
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
        // Battlement fortress square
        ctx.fillRect(x - r * 0.72, y - r * 0.72, r * 1.44, r * 1.44);
        break;
      }
      case 'haven': {
        // Anchor / crescent wave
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
        // Crossed blades
        ctx.beginPath();
        ctx.moveTo(x - r * 0.78, y - r * 0.78);
        ctx.lineTo(x + r * 0.78, y + r * 0.78);
        ctx.moveTo(x + r * 0.78, y - r * 0.78);
        ctx.lineTo(x - r * 0.78, y + r * 0.78);
        ctx.stroke();
        break;
      }
      case 'landmark': {
        // Peak triangle
        ctx.beginPath();
        ctx.moveTo(x, y - r * 0.9);
        ctx.lineTo(x + r * 0.85, y + r * 0.7);
        ctx.lineTo(x - r * 0.85, y + r * 0.7);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'region': {
        // Diamond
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
        // City solid dot
        ctx.beginPath();
        ctx.arc(x, y, r * 0.58, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}
