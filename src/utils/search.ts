import { EraId, Location, WorkId } from '../types/world';

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function getDisplayNameForEra(loc: Location, era: EraId): string {
  return loc.eraNames?.[era] ?? loc.name;
}

export function eraMatchesWork(era: EraId, works: readonly WorkId[]): boolean {
  if (era === 'all') return true;
  if (era === 'second-age') return works.includes('rings-of-power');
  if (era === 'hobbit') return works.includes('hobbit');
  return works.includes('lotr');
}

export interface SearchHit {
  location: Location;
  score: number;
  matchedAlias?: string;
}

/**
 * Ranks locations by relevance across primary name, era-specific names,
 * Elvish names, canonical aliases (e.g. "Moria", "Orodruin"), and realm.
 */
export function searchLocations(
  locations: readonly Location[],
  query: string,
  era: EraId = 'all',
  limit = 10
): SearchHit[] {
  const q = normalize(query);
  if (!q) return [];

  const hits: SearchHit[] = [];

  for (const loc of locations) {
    const primary = normalize(getDisplayNameForEra(loc, era));
    const baseName = normalize(loc.name);
    const elvish = loc.elvishName ? normalize(loc.elvishName) : '';
    const realm = normalize(loc.realmLabel);
    const aliases = loc.aliases ?? [];

    let score = 0;
    let matchedAlias: string | undefined;

    if (primary === q || baseName === q) {
      score = 100;
    } else if (primary.startsWith(q) || baseName.startsWith(q)) {
      score = 85;
    } else if (primary.includes(q) || baseName.includes(q)) {
      score = 70;
    }

    if (elvish && (elvish === q || elvish.startsWith(q) || elvish.includes(q))) {
      const elvishScore = elvish === q ? 95 : elvish.startsWith(q) ? 80 : 62;
      if (elvishScore > score) {
        score = elvishScore;
        matchedAlias = loc.elvishName;
      }
    }

    for (const alias of aliases) {
      const na = normalize(alias);
      if (na === q || na.startsWith(q) || na.includes(q)) {
        const aliasScore = na === q ? 92 : na.startsWith(q) ? 78 : 64;
        if (aliasScore > score) {
          score = aliasScore;
          matchedAlias = alias;
        }
      }
    }

    if (score === 0 && realm.includes(q)) {
      score = 40;
      matchedAlias = loc.realmLabel;
    }

    if (score === 0 && normalize(loc.summary).includes(q)) {
      score = 22;
    }

    if (score > 0) {
      // Slightly prefer places belonging to the currently active era
      if (eraMatchesWork(era, loc.works)) {
        score += 8;
      }
      hits.push({ location: loc, score, matchedAlias });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.location.tier - b.location.tier);
  return hits.slice(0, limit);
}
