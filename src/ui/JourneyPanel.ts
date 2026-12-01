import { Journey } from '../types/world';
import { estimateTravel, polylineMiles } from '../utils/distance';

export interface JourneyPanelCallbacks {
  onToggleJourney: (journeyId: string, enabled: boolean) => void;
  onTogglePlay: (journey: Journey) => void;
  onScrub: (journey: Journey, progress: number) => void;
  onClearAll: () => void;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class JourneyPanel {
  private el: HTMLElement;
  private callbacks: JourneyPanelCallbacks;

  constructor(el: HTMLElement, callbacks: JourneyPanelCallbacks) {
    this.el = el;
    this.callbacks = callbacks;
  }

  public render(
    journeys: readonly Journey[],
    activeIds: ReadonlySet<string>,
    playingJourneyId: string | null,
    isPlaying: boolean,
    progress: number
  ): void {
    const anyActive = activeIds.size > 0;

    this.el.innerHTML = `
      <div class="panel-heading-row">
        <h2 class="panel-heading">Journeys of the Ring</h2>
        ${anyActive ? `<button type="button" class="text-link-btn" id="journeys-clear-btn">Hide all</button>` : ''}
      </div>
      ${journeys
        .map((j) => {
          const enabled = activeIds.has(j.id);
          const isCurrent = playingJourneyId === j.id;
          const miles = polylineMiles(j.waypoints.map((w) => w.coords));
          const est = estimateTravel(miles);
          const scrubValue = isCurrent ? Math.round(progress * 1000) : 0;

          return `
            <div class="journey-card ${enabled ? 'is-enabled' : ''}">
              <div class="journey-card-top">
                <label class="journey-toggle-label">
                  <input type="checkbox" data-journey-toggle="${escapeHtml(j.id)}" ${enabled ? 'checked' : ''} />
                  <span class="journey-swatch" style="background:${escapeHtml(j.color)}"></span>
                  <span>
                    <div class="journey-name">${escapeHtml(j.name)}</div>
                    <div class="journey-meta">${escapeHtml(j.eraLabel)} &bull; ~${est.miles.toLocaleString()} mi</div>
                  </span>
                </label>
              </div>
              <p class="journey-desc">${escapeHtml(j.description)}</p>
              ${
                enabled
                  ? `
                <div class="journey-controls">
                  <button
                    type="button"
                    class="play-btn ${isCurrent && isPlaying ? 'is-playing' : ''}"
                    data-journey-play="${escapeHtml(j.id)}"
                  >
                    ${isCurrent && isPlaying ? '&#10074;&#10074; Pause' : '&#9654; Follow'}
                  </button>
                  <input
                    type="range"
                    min="0"
                    max="1000"
                    value="${scrubValue}"
                    class="journey-scrubber"
                    aria-label="Scrub ${escapeHtml(j.name)}"
                    data-journey-scrub="${escapeHtml(j.id)}"
                  />
                </div>
              `
                  : ''
              }
            </div>
          `;
        })
        .join('')}
    `;

    this.el.querySelector('#journeys-clear-btn')?.addEventListener('click', () => {
      this.callbacks.onClearAll();
    });

    this.el.querySelectorAll<HTMLInputElement>('[data-journey-toggle]').forEach((input) => {
      input.addEventListener('change', () => {
        const id = input.dataset.journeyToggle;
        if (id) this.callbacks.onToggleJourney(id, input.checked);
      });
    });

    this.el.querySelectorAll<HTMLButtonElement>('[data-journey-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.journeyPlay;
        const j = journeys.find((item) => item.id === id);
        if (j) this.callbacks.onTogglePlay(j);
      });
    });

    this.el.querySelectorAll<HTMLInputElement>('[data-journey-scrub]').forEach((slider) => {
      slider.addEventListener('input', () => {
        const id = slider.dataset.journeyScrub;
        const j = journeys.find((item) => item.id === id);
        if (j) this.callbacks.onScrub(j, Number(slider.value) / 1000);
      });
    });
  }

  public updateScrubber(journeyId: string, progress: number): void {
    const slider = this.el.querySelector<HTMLInputElement>(`[data-journey-scrub="${journeyId}"]`);
    if (slider) {
      slider.value = String(Math.round(progress * 1000));
    }
  }
}
