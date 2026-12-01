import { LOCATIONS_BY_ID } from '../data/locations';
import { EraId, Location, LocationCategory } from '../types/world';
import { eraMatchesWork, getDisplayNameForEra } from '../utils/search';

const CATEGORY_LABELS: Record<LocationCategory, string> = {
  capital: 'Capital & Seat',
  city: 'City & Town',
  stronghold: 'Stronghold',
  haven: 'Haven & Port',
  landmark: 'Landmark',
  region: 'Region',
  battle: 'Battlefield',
};

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface LoreDrawerCallbacks {
  onClose: () => void;
  onSelectRelated: (location: Location) => void;
  onMeasureFrom: (location: Location) => void;
}

export class LoreDrawer {
  private el: HTMLElement;
  private callbacks: LoreDrawerCallbacks;

  constructor(el: HTMLElement, callbacks: LoreDrawerCallbacks) {
    this.el = el;
    this.callbacks = callbacks;
  }

  public render(location: Location | null, era: EraId): void {
    if (!location) {
      this.el.hidden = true;
      this.el.innerHTML = '';
      return;
    }

    const displayName = getDisplayNameForEra(location, era);
    const catLabel = CATEGORY_LABELS[location.category];
    const elevationFt = Math.round(location.elevation * 14500);

    // Prioritize Third Age LOTR chronicle entry when in LOTR mode
    const matchingChronicles = location.eraLore.filter((entry) => {
      if (era === 'lotr') return entry.eraId === 'lotr';
      if (era === 'hobbit') return entry.eraId === 'hobbit';
      if (era === 'second-age') return entry.eraId === 'rings-of-power';
      return true;
    });
    const chroniclesToShow = matchingChronicles.length > 0 ? matchingChronicles : location.eraLore.slice(0, 1);

    const relatedLocations = location.relatedIds
      .map((id) => LOCATIONS_BY_ID.get(id))
      .filter((loc): loc is Location => Boolean(loc) && eraMatchesWork(era, loc!.works));

    const aliasesLine =
      location.aliases && location.aliases.length > 0
        ? `Also known as: ${location.aliases.slice(0, 3).join(' · ')}`
        : '';

    this.el.innerHTML = `
      <div class="lore-header">
        <div>
          <div class="lore-eyebrow">
            <span>${escapeHtml(catLabel)}</span>
            <span>&bull;</span>
            <span>${escapeHtml(location.realmLabel)}</span>
          </div>
          <h2 class="lore-title">${escapeHtml(displayName)}</h2>
          ${
            location.elvishName
              ? `<div class="lore-elvish">Elvish: ${escapeHtml(location.elvishName)}</div>`
              : ''
          }
          ${aliasesLine ? `<div class="lore-elvish">${escapeHtml(aliasesLine)}</div>` : ''}
        </div>
        <button type="button" class="drawer-close-btn" id="lore-close-btn" aria-label="Close location details">&times;</button>
      </div>

      <div class="lore-body">
        <p class="lore-summary">${escapeHtml(location.summary)}</p>

        ${location.quote ? `<blockquote class="lore-quote">${escapeHtml(location.quote)}</blockquote>` : ''}

        <div class="lore-meta-strip">
          <div class="meta-box">
            <div class="meta-label">Realm</div>
            <div class="meta-value">${escapeHtml(location.realmLabel)}</div>
          </div>
          <div class="meta-box">
            <div class="meta-label">Est. Elevation</div>
            <div class="meta-value">${elevationFt.toLocaleString()} ft</div>
          </div>
        </div>

        ${chroniclesToShow
          .map(
            (c) => `
          <section>
            <h3 class="lore-section-title">${escapeHtml(c.eraLabel)} Chronicle</h3>
            <div class="lore-chronicle-card">
              <div class="lore-chronicle-heading">${escapeHtml(c.heading)}</div>
              <p class="lore-chronicle-text">${escapeHtml(c.text)}</p>
            </div>
          </section>
        `
          )
          .join('')}

        ${
          location.keyEvents.length > 0
            ? `
          <section>
            <h3 class="lore-section-title">Key Events</h3>
            <ul class="lore-list">
              ${location.keyEvents.map((ev) => `<li>${escapeHtml(ev)}</li>`).join('')}
            </ul>
          </section>
        `
            : ''
        }

        ${
          location.notableFigures.length > 0
            ? `
          <section>
            <h3 class="lore-section-title">Notable Figures</h3>
            <div class="chip-row">
              ${location.notableFigures.map((fig) => `<span class="figure-chip">${escapeHtml(fig)}</span>`).join('')}
            </div>
          </section>
        `
            : ''
        }

        ${
          relatedLocations.length > 0
            ? `
          <section>
            <h3 class="lore-section-title">Nearby &amp; Connected Places</h3>
            <div class="chip-row">
              ${relatedLocations
                .map(
                  (rel) =>
                    `<button type="button" class="related-btn" data-related-id="${escapeHtml(rel.id)}">${escapeHtml(
                      getDisplayNameForEra(rel, era)
                    )}</button>`
                )
                .join('')}
            </div>
          </section>
        `
            : ''
        }

        <div class="lore-actions">
          <button type="button" class="action-btn" id="lore-measure-btn">Measure distance from here</button>
        </div>
      </div>
    `;

    this.el.hidden = false;

    this.el.querySelector('#lore-close-btn')?.addEventListener('click', () => {
      this.callbacks.onClose();
    });

    this.el.querySelector('#lore-measure-btn')?.addEventListener('click', () => {
      this.callbacks.onMeasureFrom(location);
    });

    this.el.querySelectorAll<HTMLButtonElement>('[data-related-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.relatedId;
        if (!id) return;
        const target = LOCATIONS_BY_ID.get(id);
        if (target) this.callbacks.onSelectRelated(target);
      });
    });
  }
}
