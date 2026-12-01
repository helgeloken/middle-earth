import { MAP_THEMES } from '../renderers/map2d/themes';
import {
  EraId,
  Location,
  LocationCategory,
  MapThemeId,
  MILES_PER_UNIT,
  Point2D,
  RulerPoint,
} from '../types/world';
import { estimateTravel, polylineMiles } from '../utils/distance';
import { getDisplayNameForEra, searchLocations } from '../utils/search';

export interface RegionPreset {
  id: string;
  label: string;
  coords: Point2D;
  zoom: number;
}

export const LOTR_REGION_PRESETS: RegionPreset[] = [
  { id: 'all', label: 'Middle-earth', coords: [1185, 790], zoom: 0.92 },
  { id: 'eriador', label: 'Shire & Eriador', coords: [865, 545], zoom: 1.72 },
  { id: 'misty', label: 'Moria & Lórien', coords: [1145, 685], zoom: 1.95 },
  { id: 'rohan-gondor', label: 'Rohan & Gondor', coords: [1315, 1005], zoom: 1.65 },
  { id: 'mordor', label: 'Mordor', coords: [1635, 1010], zoom: 2.05 },
];

const CATEGORY_LIST: Array<{ id: LocationCategory; label: string }> = [
  { id: 'capital', label: 'Capitals' },
  { id: 'city', label: 'Cities' },
  { id: 'stronghold', label: 'Strongholds' },
  { id: 'haven', label: 'Havens' },
  { id: 'landmark', label: 'Landmarks' },
  { id: 'battle', label: 'Battlefields' },
  { id: 'region', label: 'Regions' },
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface ControlsCallbacks {
  onSelectRegion: (preset: RegionPreset) => void;
  onSelectTheme: (theme: MapThemeId) => void;
  onToggleCategory: (category: LocationCategory) => void;
  onSelectSearchResult: (location: Location) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onToggleJourneysPanel: () => void;
  onToggleRuler: () => void;
  onClearRuler: () => void;
}

export class ControlsBar {
  private callbacks: ControlsCallbacks;
  private searchInput: HTMLInputElement;
  private searchResultsEl: HTMLUListElement;
  private filtersEl: HTMLElement;
  private toggleFiltersBtn: HTMLButtonElement;
  private regionBarEl: HTMLElement;
  private themeSwitcherEl: HTMLElement;
  private countBadgeEl: HTMLElement;
  private scaleLabelEl: HTMLElement;
  private scaleLineEl: HTMLElement;
  private rulerBannerEl: HTMLElement;
  private legendPanelEl: HTMLElement;
  private legendBtn: HTMLButtonElement;

  private activeSearchIndex = -1;
  private currentSearchHits: Location[] = [];

  constructor(callbacks: ControlsCallbacks) {
    this.callbacks = callbacks;
    this.searchInput = document.getElementById('location-search') as HTMLInputElement;
    this.searchResultsEl = document.getElementById('search-results') as HTMLUListElement;
    this.filtersEl = document.getElementById('category-filters') as HTMLElement;
    this.toggleFiltersBtn = document.getElementById('toggle-filters-btn') as HTMLButtonElement;
    this.regionBarEl = document.getElementById('era-switcher') as HTMLElement;
    this.themeSwitcherEl = document.getElementById('theme-switcher') as HTMLElement;
    this.countBadgeEl = document.getElementById('location-count-badge') as HTMLElement;
    this.scaleLabelEl = document.getElementById('scale-bar-label') as HTMLElement;
    this.scaleLineEl = document.querySelector('.scale-bar-line') as HTMLElement;
    this.rulerBannerEl = document.getElementById('ruler-banner') as HTMLElement;
    this.legendPanelEl = document.getElementById('legend-panel') as HTMLElement;
    this.legendBtn = document.getElementById('btn-legend') as HTMLButtonElement;

    this.bindStaticControls();
  }

  private bindStaticControls(): void {
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => this.callbacks.onZoomIn());
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => this.callbacks.onZoomOut());
    document.getElementById('btn-reset-view')?.addEventListener('click', () => this.callbacks.onResetView());
    document.getElementById('btn-journeys')?.addEventListener('click', () => this.callbacks.onToggleJourneysPanel());
    document.getElementById('btn-ruler')?.addEventListener('click', () => this.callbacks.onToggleRuler());

    this.toggleFiltersBtn.addEventListener('click', () => {
      const nextHidden = !this.filtersEl.hidden;
      this.filtersEl.hidden = nextHidden;
      this.toggleFiltersBtn.setAttribute('aria-expanded', String(!nextHidden));
    });

    this.legendBtn.addEventListener('click', () => {
      const nextHidden = !this.legendPanelEl.hidden;
      this.legendPanelEl.hidden = nextHidden;
      this.legendBtn.setAttribute('aria-pressed', String(!nextHidden));
    });
  }

  public bindSearch(getLocations: () => readonly Location[], getEra: () => EraId): void {
    const updateResults = () => {
      const q = this.searchInput.value;
      if (!q.trim()) {
        this.searchResultsEl.hidden = true;
        this.searchResultsEl.innerHTML = '';
        this.currentSearchHits = [];
        this.activeSearchIndex = -1;
        return;
      }

      const era = getEra();
      const hits = searchLocations(getLocations(), q, era, 8);
      this.currentSearchHits = hits.map((h) => h.location);
      this.activeSearchIndex = hits.length > 0 ? 0 : -1;

      if (hits.length === 0) {
        this.searchResultsEl.innerHTML = `<li class="search-result-item"><span class="search-result-meta">No matching places found</span></li>`;
        this.searchResultsEl.hidden = false;
        return;
      }

      this.searchResultsEl.innerHTML = hits
        .map((hit, idx) => {
          const name = getDisplayNameForEra(hit.location, era);
          const subtitle = hit.matchedAlias
            ? `Matches "${hit.matchedAlias}" · ${hit.location.realmLabel}`
            : hit.location.realmLabel;
          return `
            <li>
              <button
                type="button"
                class="search-result-item ${idx === 0 ? 'is-active' : ''}"
                data-hit-index="${idx}"
              >
                <span class="search-result-main">
                  <span class="search-result-name">${escapeHtml(name)}</span>
                  <span class="search-result-meta">${escapeHtml(subtitle)}</span>
                </span>
                <span class="search-result-tag">${escapeHtml(hit.location.category)}</span>
              </button>
            </li>
          `;
        })
        .join('');

      this.searchResultsEl.hidden = false;

      this.searchResultsEl.querySelectorAll<HTMLButtonElement>('[data-hit-index]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.hitIndex);
          const loc = this.currentSearchHits[idx];
          if (loc) {
            this.pickSearchLocation(loc);
          }
        });
      });
    };

    this.searchInput.addEventListener('input', updateResults);

    this.searchInput.addEventListener('keydown', (e) => {
      if (this.currentSearchHits.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.activeSearchIndex = (this.activeSearchIndex + 1) % this.currentSearchHits.length;
        this.highlightSearchRow();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.activeSearchIndex =
          (this.activeSearchIndex - 1 + this.currentSearchHits.length) % this.currentSearchHits.length;
        this.highlightSearchRow();
      } else if (e.key === 'Enter' && this.activeSearchIndex >= 0) {
        e.preventDefault();
        this.pickSearchLocation(this.currentSearchHits[this.activeSearchIndex]);
      } else if (e.key === 'Escape') {
        this.clearSearchDropdown();
      }
    });

    document.addEventListener('click', (e) => {
      if (!this.searchInput.contains(e.target as Node) && !this.searchResultsEl.contains(e.target as Node)) {
        this.clearSearchDropdown();
      }
    });
  }

  private highlightSearchRow(): void {
    this.searchResultsEl.querySelectorAll<HTMLButtonElement>('[data-hit-index]').forEach((btn, idx) => {
      btn.classList.toggle('is-active', idx === this.activeSearchIndex);
    });
  }

  private pickSearchLocation(loc: Location): void {
    this.callbacks.onSelectSearchResult(loc);
    this.searchInput.value = '';
    this.clearSearchDropdown();
  }

  private clearSearchDropdown(): void {
    this.searchResultsEl.hidden = true;
    this.currentSearchHits = [];
    this.activeSearchIndex = -1;
  }

  public renderRegionPresets(activeId: string): void {
    this.regionBarEl.innerHTML = LOTR_REGION_PRESETS.map(
      (preset) => `
        <button
          type="button"
          class="region-pill ${preset.id === activeId ? 'is-active' : ''}"
          data-region-id="${preset.id}"
        >
          ${escapeHtml(preset.label)}
        </button>
      `
    ).join('');

    this.regionBarEl.querySelectorAll<HTMLButtonElement>('[data-region-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = LOTR_REGION_PRESETS.find((p) => p.id === btn.dataset.regionId);
        if (preset) this.callbacks.onSelectRegion(preset);
      });
    });
  }

  public renderThemeSwitcher(activeTheme: MapThemeId): void {
    const themes: MapThemeId[] = ['relief', 'parchment', 'dark-atlas'];
    this.themeSwitcherEl.innerHTML = themes
      .map(
        (id) => `
        <button
          type="button"
          class="theme-btn ${id === activeTheme ? 'is-active' : ''}"
          data-theme-id="${id}"
        >
          ${escapeHtml(MAP_THEMES[id].label)}
        </button>
      `
      )
      .join('');

    this.themeSwitcherEl.querySelectorAll<HTMLButtonElement>('[data-theme-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.themeId as MapThemeId | undefined;
        if (id) this.callbacks.onSelectTheme(id);
      });
    });
  }

  public updateTelemetry(biome: string, elevText: string, zoom: number): void {
    const biomeEl = document.getElementById('telemetry-biome');
    const elevEl = document.getElementById('telemetry-elev');
    const zoomEl = document.getElementById('telemetry-zoom');
    if (biomeEl) biomeEl.textContent = biome;
    if (elevEl) elevEl.textContent = elevText;
    if (zoomEl) zoomEl.textContent = `${zoom.toFixed(1)}×`;
  }

  public renderCategoryFilters(activeCategories: ReadonlySet<LocationCategory>, themeId: MapThemeId): void {
    const palette = MAP_THEMES[themeId];
    this.filtersEl.innerHTML = CATEGORY_LIST.map((cat) => {
      const isActive = activeCategories.has(cat.id);
      const color = palette.categoryColors[cat.id];
      return `
        <button
          type="button"
          class="cat-chip ${isActive ? 'is-active' : ''}"
          data-cat-id="${cat.id}"
        >
          <span class="cat-dot" style="background:${isActive ? 'currentColor' : color}"></span>
          <span>${escapeHtml(cat.label)}</span>
        </button>
      `;
    }).join('');

    this.filtersEl.querySelectorAll<HTMLButtonElement>('[data-cat-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.catId as LocationCategory | undefined;
        if (id) this.callbacks.onToggleCategory(id);
      });
    });
  }

  public renderLegend(themeId: MapThemeId): void {
    const palette = MAP_THEMES[themeId];
    this.legendPanelEl.innerHTML = `
      <div class="panel-heading-row">
        <h2 class="panel-heading">Map Key</h2>
      </div>
      <div class="legend-grid">
        ${CATEGORY_LIST.map(
          (cat) => `
          <div class="legend-item">
            <span class="legend-swatch" style="background:${palette.categoryColors[cat.id]}"></span>
            <span>${escapeHtml(cat.label)}</span>
          </div>
        `
        ).join('')}
      </div>
    `;
  }

  public updateLocationCount(visibleCount: number): void {
    this.countBadgeEl.textContent = `${visibleCount}`;
  }

  public updateScaleBar(zoom: number): void {
    const niceSteps = [25, 50, 100, 200, 250, 400, 500];
    const targetPixels = 92;
    const rawMiles = (targetPixels / zoom) * MILES_PER_UNIT;
    const chosenMiles = niceSteps.reduce((best, step) =>
      Math.abs(step - rawMiles) < Math.abs(best - rawMiles) ? step : best
    );
    const barPx = Math.max(46, Math.min(130, (chosenMiles / MILES_PER_UNIT) * zoom));
    this.scaleLineEl.style.width = `${Math.round(barPx)}px`;
    this.scaleLabelEl.textContent = `${chosenMiles} miles`;
  }

  public updateRulerBanner(enabled: boolean, points: readonly RulerPoint[]): void {
    document.getElementById('btn-ruler')?.setAttribute('aria-pressed', String(enabled));

    if (!enabled && points.length === 0) {
      this.rulerBannerEl.hidden = true;
      return;
    }

    this.rulerBannerEl.hidden = false;
    if (points.length === 0) {
      this.rulerBannerEl.innerHTML = `
        <span>Click any two places on the map to measure Middle-earth distance &amp; travel time.</span>
      `;
      return;
    }

    if (points.length === 1) {
      const from = points[0].label ?? 'Starting point';
      this.rulerBannerEl.innerHTML = `
        <span>From <strong>${escapeHtml(from)}</strong> — click a destination to measure.</span>
        <button type="button" class="ruler-clear-btn" id="ruler-clear-btn">Clear</button>
      `;
    } else {
      const miles = polylineMiles(points.map((p) => p.coords));
      const est = estimateTravel(miles);
      this.rulerBannerEl.innerHTML = `
        <div class="ruler-stats">
          <span class="ruler-primary">${est.miles.toLocaleString()} mi (${est.leagues} leagues)</span>
          <span class="ruler-sep">|</span>
          <span>On foot: ~${est.footDays}d</span>
          <span class="ruler-sep">&bull;</span>
          <span>Horseback: ~${est.horseDays}d</span>
          <span class="ruler-sep">&bull;</span>
          <span>Great Eagle: ~${est.eagleHours}h</span>
        </div>
        <button type="button" class="ruler-clear-btn" id="ruler-clear-btn">Clear</button>
      `;
    }

    this.rulerBannerEl.querySelector('#ruler-clear-btn')?.addEventListener('click', () => {
      this.callbacks.onClearRuler();
    });
  }
}
