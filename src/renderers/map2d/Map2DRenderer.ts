import {
  EraId,
  Journey,
  JourneyWaypoint,
  Location,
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
import { RenderedMarkerHit, UnifiedLabelEngine } from './labelEngine';
import { LivingWorldLayer } from './livingWorld';
import { getBakedTerrainCanvas } from './terrainBaker';
import { MAP_THEMES, MapThemePalette } from './themes';

const MAX_ZOOM = 5.5;
const DEFAULT_CAMERA: ViewportCameraState = {
  centerX: 1120,
  centerY: 755,
  zoom: 0.92,
};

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
  private labelEngine = new UnifiedLabelEngine();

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

  private renderedMarkers: RenderedMarkerHit[] = [];
  private rafId = 0;
  private animTime = 0;
  private lastTimestamp = 0;
  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    callbacks: MapRendererCallbacks,
    initialEra: EraId = 'lotr',
    initialTheme: MapThemeId = 'relief'
  ) {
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
    const idealZoom = Math.max(minZoom, Math.min(1.06, Math.min(this.width / 1580, this.height / 980)));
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
    const idealZoom = Math.max(minZoom, Math.min(1.06, Math.min(this.width / 1580, this.height / 980)));
    this.targetCamera = this.clampCamera({
      centerX: this.era === 'second-age' ? 1020 : 1120,
      centerY: this.era === 'second-age' ? 820 : 755,
      zoom: this.era === 'second-age' ? minZoom : idealZoom,
    });
  }

  public getCameraState(): ViewportCameraState {
    return { ...this.camera };
  }

  private worldToScreen = (wx: number, wy: number): [number, number] => {
    const sx = (wx - this.camera.centerX) * this.camera.zoom + this.width * 0.5;
    const sy = (wy - this.camera.centerY) * this.camera.zoom + this.height * 0.5;
    return [sx, sy];
  };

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

  private hitTestMarker(sx: number, sy: number): Location | null {
    for (let i = 0; i < this.renderedMarkers.length; i++) {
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

  private loop = (timestamp: number): void => {
    const dt = Math.min(0.05, (timestamp - this.lastTimestamp) / 1000);
    this.lastTimestamp = timestamp;
    this.animTime += dt;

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

    ctx.fillStyle = palette.seaDeep;
    ctx.fillRect(0, 0, this.width, this.height);

    // 1. High-DPI text-free terrain + world-space zoom LOD layers
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.centerX, -this.camera.centerY);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (this.previousTerrain && this.terrainFade < 1) {
      ctx.drawImage(this.previousTerrain, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      ctx.globalAlpha = this.terrainFade;
      ctx.drawImage(this.bakedTerrain, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      ctx.globalAlpha = 1;
    } else {
      ctx.drawImage(this.bakedTerrain, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    }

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

    // 2. Crisp Native-DPR Screen-Space Journeys, Ruler & Unified Collision-Free Label Engine!
    this.drawJourneys(ctx, palette);
    this.drawRuler(ctx, palette);
    this.renderedMarkers = this.labelEngine.renderAll(
      ctx,
      palette,
      this.era,
      this.camera.zoom,
      this.animTime,
      this.width,
      this.height,
      this.locations,
      this.selectedId,
      this.hoveredId,
      this.worldToScreen
    );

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

      this.traceScreenCurve(ctx, pts);
      ctx.strokeStyle = palette.labelHalo;
      ctx.lineWidth = isPlaying ? 6.5 : 5.0;
      ctx.globalAlpha = 0.78;
      ctx.stroke();

      this.traceScreenCurve(ctx, pts);
      ctx.strokeStyle = journey.color;
      ctx.lineWidth = isPlaying ? 3.2 : 2.5;
      ctx.globalAlpha = 0.95;
      ctx.setLineDash([9, 5.5]);
      ctx.lineDashOffset = -this.animTime * (isPlaying ? 36 : 15);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let i = 0; i < pts.length; i++) {
        const [px, py] = pts[i];
        const isEndpoint = i === 0 || i === pts.length - 1;
        ctx.beginPath();
        ctx.arc(px, py, isEndpoint ? 4.5 : 2.6, 0, Math.PI * 2);
        ctx.fillStyle = palette.markerBg;
        ctx.fill();
        ctx.strokeStyle = journey.color;
        ctx.lineWidth = isEndpoint ? 2.2 : 1.5;
        ctx.stroke();
      }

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
