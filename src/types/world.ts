export const WORLD_WIDTH = 2400;
export const WORLD_HEIGHT = 1600;
/** Calibrated so Hobbiton -> Rivendell ~415 mi and Hobbiton -> Mount Doom ~1,300 mi straight-line */
export const MILES_PER_UNIT = 1.28;

export type Point2D = readonly [number, number];

export type EraId = 'all' | 'second-age' | 'hobbit' | 'lotr';

export type WorkId = 'rings-of-power' | 'hobbit' | 'lotr';

export type MapThemeId = 'parchment' | 'relief' | 'dark-atlas';

export type LocationCategory =
  | 'capital'
  | 'city'
  | 'stronghold'
  | 'haven'
  | 'landmark'
  | 'region'
  | 'battle';

export type RealmId =
  | 'shire'
  | 'eriador'
  | 'lindon'
  | 'eregion'
  | 'numenor'
  | 'dwarves'
  | 'rhovanion'
  | 'rohan'
  | 'gondor'
  | 'mordor'
  | 'southlands'
  | 'rhun'
  | 'harad'
  | 'north';

export interface EraLoreEntry {
  eraLabel: string;
  eraId: WorkId;
  heading: string;
  text: string;
}

export interface Location {
  id: string;
  name: string;
  /** Optional era-specific display names (e.g. Khazad-dûm in 2nd Age vs Mines of Moria in LOTR) */
  eraNames?: Partial<Record<EraId, string>>;
  elvishName?: string;
  aliases?: string[];
  coords: Point2D;
  /** Normalized elevation [0..1] used for display and future 3D terrain placement */
  elevation: number;
  category: LocationCategory;
  realm: RealmId;
  realmLabel: string;
  works: WorkId[];
  /** Zoom visibility tier: 1 = always visible, 2 = medium zoom, 3 = close zoom */
  tier: 1 | 2 | 3;
  summary: string;
  eraLore: EraLoreEntry[];
  notableFigures: string[];
  keyEvents: string[];
  quote?: string;
  relatedIds: string[];
}

export interface JourneyWaypoint {
  coords: Point2D;
  locationId?: string;
  label?: string;
  note?: string;
}

export interface Journey {
  id: string;
  name: string;
  work: WorkId;
  eraLabel: string;
  color: string;
  description: string;
  waypoints: JourneyWaypoint[];
}

export interface MountainSpine {
  id: string;
  name: string;
  points: Point2D[];
  /** Width of the mountain chain in world units */
  spread: number;
  /** Peak elevation [0.45..1.0] */
  peakHeight: number;
  /** Density of hand-drawn peaks in 2D parchment mode */
  density: number;
}

export interface RiverPath {
  id: string;
  name: string;
  points: Point2D[];
  widthStart: number;
  widthEnd: number;
}

export interface RoadPath {
  id: string;
  name: string;
  points: Point2D[];
  kind?: 'highway' | 'road' | 'trail';
  major?: boolean;
}

export interface HillRange {
  id: string;
  name: string;
  points: Point2D[];
  spread: number;
  count: number;
}

export interface BiomePolygon {
  id: string;
  name: string;
  type:
    | 'forest'
    | 'golden-forest'
    | 'dark-forest'
    | 'marsh'
    | 'desert'
    | 'ash-plain'
    | 'green-hills'
    | 'farmland'
    | 'heath'
    | 'tundra';
  points: Point2D[];
  /** If defined, biome transforms depending on era */
  eraOnly?: 'second-age' | 'third-age';
  showLabel?: boolean;
}

export interface WaterBody {
  id: string;
  name: string;
  points: Point2D[];
}

export interface RegionLabel {
  id: string;
  text: string;
  eraText?: Partial<Record<EraId, string>>;
  coords: Point2D;
  size: 'lg' | 'md' | 'sm';
  rotation?: number;
  eraOnly?: 'second-age' | 'third-age';
  isWater?: boolean;
}

export interface HeightmapData {
  width: number;
  height: number;
  elevations: Float32Array;
  /** Normalized X/Y slope components for relief hillshading (length = width * height * 2) */
  slopes: Float32Array;
  sampleElevation: (worldX: number, worldY: number) => number;
}

export interface RulerPoint {
  coords: Point2D;
  label?: string;
}

export interface ViewportCameraState {
  centerX: number;
  centerY: number;
  zoom: number;
}

export interface MapRendererCallbacks {
  onSelectLocation: (location: Location | null) => void;
  onHoverLocation: (location: Location | null, screenX: number, screenY: number) => void;
  onCameraChange: (camera: ViewportCameraState) => void;
  onRulerAddPoint: (point: RulerPoint) => void;
  onCursorTerrainChange?: (worldCoords: Point2D | null) => void;
  onJourneyMilestone?: (journey: Journey, waypoint: JourneyWaypoint, progress: number) => void;
}

/**
 * Renderer-agnostic viewport contract.
 * Phase 1 implements this with a 2D Canvas/Vector cartographic engine (`Map2DRenderer`).
 * Phase 2 will implement this same interface with a Three.js WebGL 3D terrain engine.
 */
export interface MapRenderer {
  setEra(era: EraId): void;
  setTheme(theme: MapThemeId): void;
  setVisibleLocations(locations: Location[]): void;
  setSelectedLocation(locationId: string | null): void;
  setActiveJourneys(journeys: Journey[]): void;
  setPlayingJourney(journey: Journey | null, progress: number): void;
  setRulerMode(enabled: boolean): void;
  setRulerPoints(points: RulerPoint[]): void;
  flyTo(coords: Point2D, targetZoom?: number): void;
  zoomBy(factor: number): void;
  resetView(): void;
  getCameraState(): ViewportCameraState;
  destroy(): void;
}
