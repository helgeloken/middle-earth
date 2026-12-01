import './styles/tokens.css';
import './styles/app.css';

import { JOURNEYS } from './data/journeys';
import { LOCATIONS, LOCATIONS_BY_ID } from './data/locations';
import { Map2DRenderer, sampleJourneyProgress } from './renderers/map2d/Map2DRenderer';
import { sampleTerrainInfo } from './terrain/heightmap';
import {
  EraId,
  Journey,
  Location,
  LocationCategory,
  MapThemeId,
  RulerPoint,
} from './types/world';
import { ControlsBar, RegionPreset } from './ui/ControlsBar';
import { JourneyPanel } from './ui/JourneyPanel';
import { LoreDrawer } from './ui/LoreDrawer';
import { eraMatchesWork, getDisplayNameForEra } from './utils/search';

const ACTIVE_ERA: EraId = 'lotr';

const LOTR_LOCATIONS: Location[] = LOCATIONS.filter((loc) => eraMatchesWork(ACTIVE_ERA, loc.works));
const LOTR_JOURNEYS: Journey[] = JOURNEYS.filter((j) => j.work === 'lotr');

interface AppState {
  era: EraId;
  theme: MapThemeId;
  activeRegionId: string;
  selectedLocationId: string | null;
  activeCategories: Set<LocationCategory>;
  activeJourneyIds: Set<string>;
  journeysPanelOpen: boolean;
  playingJourneyId: string | null;
  isPlayingJourney: boolean;
  playProgress: number;
  rulerMode: boolean;
  rulerPoints: RulerPoint[];
}

function readInitialHash(): { theme: MapThemeId; locId: string | null } {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const rawTheme = params.get('theme');
  const theme: MapThemeId =
    rawTheme === 'relief' || rawTheme === 'dark-atlas' || rawTheme === 'parchment'
      ? rawTheme
      : 'relief';
  const locId = params.get('loc');
  return { theme, locId };
}

function writeHash(theme: MapThemeId, locId: string | null): void {
  const params = new URLSearchParams();
  if (theme !== 'relief') params.set('theme', theme);
  if (locId) params.set('loc', locId);
  const next = params.toString();
  const target = next ? `#${next}` : window.location.pathname + window.location.search;
  window.history.replaceState(null, '', target);
}

function bootstrap(): void {
  const initial = readInitialHash();

  const state: AppState = {
    era: ACTIVE_ERA,
    theme: initial.theme,
    activeRegionId: 'all',
    selectedLocationId: null,
    activeCategories: new Set<LocationCategory>(),
    activeJourneyIds: new Set<string>(['lotr-fellowship']),
    journeysPanelOpen: false,
    playingJourneyId: null,
    isPlayingJourney: false,
    playProgress: 0,
    rulerMode: false,
    rulerPoints: [],
  };

  document.documentElement.dataset.theme = state.theme;
  const eraSubtitle = document.getElementById('era-subtitle');
  if (eraSubtitle) {
    eraSubtitle.textContent = 'The Lord of the Rings · Third Age';
  }

  const viewportEl = document.getElementById('map-viewport') as HTMLElement;
  const tooltipEl = document.getElementById('map-tooltip') as HTMLElement;
  const loreDrawerEl = document.getElementById('lore-drawer') as HTMLElement;
  const journeyPanelEl = document.getElementById('journey-panel') as HTMLElement;
  const journeyToastEl = document.getElementById('journey-toast') as HTMLElement;
  const journeysBtn = document.getElementById('btn-journeys') as HTMLButtonElement;

  const getFilteredLocations = (): Location[] => {
    if (state.activeCategories.size === 0) return LOTR_LOCATIONS;
    return LOTR_LOCATIONS.filter((loc) => state.activeCategories.has(loc.category));
  };

  const getActiveJourneys = (): Journey[] =>
    LOTR_JOURNEYS.filter((j) => state.activeJourneyIds.has(j.id));

  let playbackRaf = 0;
  let lastPlayTime = 0;

  const stopPlayback = (hideToast = true) => {
    state.isPlayingJourney = false;
    cancelAnimationFrame(playbackRaf);
    if (hideToast) {
      journeyToastEl.hidden = true;
    }
    syncJourneysUI();
  };

  const updateJourneyToast = (journey: Journey, progress: number) => {
    const sample = sampleJourneyProgress(journey.waypoints, progress);
    const wp = journey.waypoints[sample.waypointIndex];
    if (!wp) return;

    const title = wp.label ?? journey.name;
    const note = wp.note ?? journey.eraLabel;
    journeyToastEl.innerHTML = `
      <div class="journey-toast-title">${title}</div>
      <div class="journey-toast-note">${note}</div>
    `;
    journeyToastEl.hidden = false;
  };

  let controls: ControlsBar | null = null;
  let lastTelemetryBiome = 'Middle-earth';
  let lastTelemetryElev = 'Zoom in for landmarks & detail';

  const renderer = new Map2DRenderer(
    viewportEl,
    {
      onSelectLocation: (loc) => {
        selectLocation(loc, false);
      },
      onHoverLocation: (loc, screenX, screenY) => {
        if (!loc) {
          tooltipEl.hidden = true;
          return;
        }
        const name = getDisplayNameForEra(loc, state.era);
        tooltipEl.innerHTML = `
          <div class="tooltip-name">${name}</div>
          <div class="tooltip-sub">${loc.realmLabel}</div>
        `;
        tooltipEl.style.left = `${screenX}px`;
        tooltipEl.style.top = `${screenY}px`;
        tooltipEl.hidden = false;
      },
      onCameraChange: (cam) => {
        controls?.updateScaleBar(cam.zoom);
        controls?.updateTelemetry(lastTelemetryBiome, lastTelemetryElev, cam.zoom);
      },
      onCursorTerrainChange: (worldCoords) => {
        const zoom = renderer.getCameraState().zoom;
        if (!worldCoords) {
          lastTelemetryBiome = 'Middle-earth';
          lastTelemetryElev = zoom < 1.6 ? 'Zoom in for landmarks & detail' : 'Explore the Third Age';
          controls?.updateTelemetry(lastTelemetryBiome, lastTelemetryElev, zoom);
          return;
        }
        const info = sampleTerrainInfo(worldCoords[0], worldCoords[1], state.era);
        lastTelemetryBiome = info.terrainLabel;
        lastTelemetryElev = info.isWater
          ? 'Sea Level'
          : `${info.elevationFt.toLocaleString()} ft`;
        controls?.updateTelemetry(lastTelemetryBiome, lastTelemetryElev, zoom);
      },
      onRulerAddPoint: (point) => {
        state.rulerPoints = [...state.rulerPoints, point];
        renderer.setRulerPoints(state.rulerPoints);
        controls?.updateRulerBanner(state.rulerMode, state.rulerPoints);
      },
    },
    state.era,
    state.theme
  );

  const loreDrawer = new LoreDrawer(loreDrawerEl, {
    onClose: () => selectLocation(null, false),
    onSelectRelated: (loc) => selectLocation(loc, true),
    onMeasureFrom: (loc) => {
      state.rulerMode = true;
      state.rulerPoints = [{ coords: loc.coords, label: getDisplayNameForEra(loc, state.era) }];
      renderer.setRulerMode(true);
      renderer.setRulerPoints(state.rulerPoints);
      controls?.updateRulerBanner(true, state.rulerPoints);
      selectLocation(null, false);
    },
  });

  const journeyPanel = new JourneyPanel(journeyPanelEl, {
    onToggleJourney: (journeyId, enabled) => {
      if (enabled) {
        state.activeJourneyIds.add(journeyId);
      } else {
        state.activeJourneyIds.delete(journeyId);
        if (state.playingJourneyId === journeyId) {
          state.playingJourneyId = null;
          stopPlayback(true);
          renderer.setPlayingJourney(null, 0);
        }
      }
      renderer.setActiveJourneys(getActiveJourneys());
      syncJourneysUI();
    },
    onTogglePlay: (journey) => {
      if (state.playingJourneyId === journey.id && state.isPlayingJourney) {
        stopPlayback(false);
        return;
      }

      if (state.playingJourneyId !== journey.id || state.playProgress >= 0.995) {
        state.playingJourneyId = journey.id;
        state.playProgress = 0;
      }

      state.isPlayingJourney = true;
      lastPlayTime = performance.now();
      syncJourneysUI();
      runPlaybackFrame();
    },
    onScrub: (journey, progress) => {
      state.playingJourneyId = journey.id;
      state.playProgress = progress;
      state.isPlayingJourney = false;
      cancelAnimationFrame(playbackRaf);

      const sample = sampleJourneyProgress(journey.waypoints, progress);
      renderer.setPlayingJourney(journey, progress);
      renderer.flyTo(sample.coords, Math.max(renderer.getCameraState().zoom, 1.45));
      updateJourneyToast(journey, progress);
      syncJourneysUI();
    },
    onClearAll: () => {
      state.activeJourneyIds.clear();
      state.playingJourneyId = null;
      stopPlayback(true);
      renderer.setActiveJourneys([]);
      renderer.setPlayingJourney(null, 0);
      syncJourneysUI();
    },
  });

  const controlsBar = new ControlsBar({
    onSelectRegion: (preset: RegionPreset) => {
      state.activeRegionId = preset.id;
      controlsBar.renderRegionPresets(state.activeRegionId);
      if (preset.id === 'all') {
        renderer.resetView();
      } else {
        renderer.flyTo(preset.coords, preset.zoom);
      }
    },
    onSelectTheme: (theme: MapThemeId) => {
      state.theme = theme;
      document.documentElement.dataset.theme = theme;
      renderer.setTheme(theme);
      controlsBar.renderThemeSwitcher(theme);
      controlsBar.renderCategoryFilters(state.activeCategories, theme);
      controlsBar.renderLegend(theme);
      writeHash(state.theme, state.selectedLocationId);
    },
    onToggleCategory: (cat: LocationCategory) => {
      if (state.activeCategories.has(cat)) {
        state.activeCategories.delete(cat);
      } else {
        state.activeCategories.add(cat);
      }
      syncLocations();
      controlsBar.renderCategoryFilters(state.activeCategories, state.theme);
    },
    onSelectSearchResult: (loc: Location) => {
      selectLocation(loc, true);
    },
    onZoomIn: () => renderer.zoomBy(1.35),
    onZoomOut: () => renderer.zoomBy(1 / 1.35),
    onResetView: () => {
      state.activeRegionId = 'all';
      controlsBar.renderRegionPresets('all');
      renderer.resetView();
    },
    onToggleJourneysPanel: () => {
      state.journeysPanelOpen = !state.journeysPanelOpen;
      journeyPanelEl.hidden = !state.journeysPanelOpen;
      journeysBtn.setAttribute('aria-pressed', String(state.journeysPanelOpen));
      if (state.journeysPanelOpen) {
        // Close lore drawer so right-side panels never collide
        selectLocation(null, false);
        syncJourneysUI();
      }
    },
    onToggleRuler: () => {
      state.rulerMode = !state.rulerMode;
      if (!state.rulerMode) {
        state.rulerPoints = [];
      }
      renderer.setRulerMode(state.rulerMode);
      renderer.setRulerPoints(state.rulerPoints);
      controlsBar.updateRulerBanner(state.rulerMode, state.rulerPoints);
    },
    onClearRuler: () => {
      state.rulerPoints = [];
      renderer.setRulerPoints([]);
      controlsBar.updateRulerBanner(state.rulerMode, []);
    },
  });
  controls = controlsBar;

  function syncLocations(): void {
    const visible = getFilteredLocations();
    renderer.setVisibleLocations(visible);
    controlsBar.updateLocationCount(visible.length);
  }

  function syncJourneysUI(): void {
    journeyPanel.render(
      LOTR_JOURNEYS,
      state.activeJourneyIds,
      state.playingJourneyId,
      state.isPlayingJourney,
      state.playProgress
    );
  }

  function selectLocation(loc: Location | null, shouldFly: boolean): void {
    tooltipEl.hidden = true;
    state.selectedLocationId = loc?.id ?? null;
    renderer.setSelectedLocation(state.selectedLocationId);
    loreDrawer.render(loc, state.era);
    writeHash(state.theme, state.selectedLocationId);

    if (loc) {
      // Close journey panel when inspecting lore
      if (state.journeysPanelOpen) {
        state.journeysPanelOpen = false;
        journeyPanelEl.hidden = true;
        journeysBtn.setAttribute('aria-pressed', 'false');
      }
      if (shouldFly) {
        renderer.flyTo(loc.coords, Math.max(renderer.getCameraState().zoom, 2.65));
      }
    }
  }

  function runPlaybackFrame(): void {
    if (!state.isPlayingJourney || !state.playingJourneyId) return;
    const journey = LOTR_JOURNEYS.find((j) => j.id === state.playingJourneyId);
    if (!journey) return;

    const now = performance.now();
    const dt = Math.min(0.05, (now - lastPlayTime) / 1000);
    lastPlayTime = now;

    // Complete full journey in ~18 seconds
    state.playProgress = Math.min(1, state.playProgress + dt / 18);
    const sample = sampleJourneyProgress(journey.waypoints, state.playProgress);

    renderer.setPlayingJourney(journey, state.playProgress);
    renderer.flyTo(sample.coords, Math.max(renderer.getCameraState().zoom, 1.48));
    updateJourneyToast(journey, state.playProgress);
    journeyPanel.updateScrubber(journey.id, state.playProgress);

    if (state.playProgress >= 1) {
      stopPlayback(false);
      return;
    }

    playbackRaf = requestAnimationFrame(runPlaybackFrame);
  }

  // Keyboard Escape clears active overlays cleanly
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.selectedLocationId) {
        selectLocation(null, false);
      } else if (state.journeysPanelOpen) {
        state.journeysPanelOpen = false;
        journeyPanelEl.hidden = true;
        journeysBtn.setAttribute('aria-pressed', 'false');
      } else if (state.rulerMode) {
        state.rulerMode = false;
        state.rulerPoints = [];
        renderer.setRulerMode(false);
        renderer.setRulerPoints([]);
        controlsBar.updateRulerBanner(false, []);
      }
    }
  });

  // Initial render
  controlsBar.bindSearch(() => LOTR_LOCATIONS, () => state.era);
  controlsBar.renderRegionPresets(state.activeRegionId);
  controlsBar.renderThemeSwitcher(state.theme);
  controlsBar.renderCategoryFilters(state.activeCategories, state.theme);
  controlsBar.renderLegend(state.theme);
  controlsBar.updateScaleBar(renderer.getCameraState().zoom);

  syncLocations();
  renderer.setActiveJourneys(getActiveJourneys());
  syncJourneysUI();

  // Deep-link location from URL hash if present
  if (initial.locId) {
    const target = LOCATIONS_BY_ID.get(initial.locId);
    if (target && eraMatchesWork(state.era, target.works)) {
      selectLocation(target, true);
    }
  }
}

bootstrap();
