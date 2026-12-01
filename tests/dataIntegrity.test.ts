import { describe, expect, it } from 'vitest';
import { JOURNEYS } from '../src/data/journeys';
import { LOCATIONS, LOCATIONS_BY_ID } from '../src/data/locations';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../src/types/world';

describe('Middle-earth dataset integrity', () => {
  it('has unique location IDs and valid coordinates within world bounds', () => {
    const ids = new Set<string>();
    expect(LOCATIONS.length).toBeGreaterThanOrEqual(45);

    for (const loc of LOCATIONS) {
      expect(ids.has(loc.id), `Duplicate location id: ${loc.id}`).toBe(false);
      ids.add(loc.id);

      const [x, y] = loc.coords;
      expect(x, `${loc.id} x out of bounds`).toBeGreaterThanOrEqual(0);
      expect(x, `${loc.id} x out of bounds`).toBeLessThanOrEqual(WORLD_WIDTH);
      expect(y, `${loc.id} y out of bounds`).toBeGreaterThanOrEqual(0);
      expect(y, `${loc.id} y out of bounds`).toBeLessThanOrEqual(WORLD_HEIGHT);

      expect(loc.elevation).toBeGreaterThanOrEqual(0);
      expect(loc.elevation).toBeLessThanOrEqual(1);
      expect(loc.works.length).toBeGreaterThan(0);
      expect(loc.eraLore.length).toBeGreaterThan(0);
    }
  });

  it('has valid relatedIds references across all locations', () => {
    for (const loc of LOCATIONS) {
      for (const relId of loc.relatedIds) {
        expect(LOCATIONS_BY_ID.has(relId), `Missing relatedId "${relId}" on "${loc.id}"`).toBe(true);
      }
    }
  });

  it('contains rich LOTR Third Age coverage', () => {
    const lotrPlaces = LOCATIONS.filter((l) => l.works.includes('lotr'));
    expect(lotrPlaces.length).toBeGreaterThanOrEqual(40);

    const requiredIds = [
      'hobbiton',
      'bree',
      'weathertop',
      'rivendell',
      'khazad-dum',
      'caras-galadhon',
      'fangorn',
      'isengard',
      'edoras',
      'helms-deep',
      'minas-tirith',
      'osgiliath',
      'dead-marshes',
      'black-gate',
      'minas-morgul',
      'cirith-ungol',
      'mount-doom',
      'barad-dur',
      'mithlond',
    ];
    for (const id of requiredIds) {
      expect(LOCATIONS_BY_ID.has(id), `Missing canonical LOTR location: ${id}`).toBe(true);
    }
  });

  it('has valid journey waypoints and references', () => {
    const lotrJourneys = JOURNEYS.filter((j) => j.work === 'lotr');
    expect(lotrJourneys.length).toBeGreaterThanOrEqual(3);

    for (const journey of JOURNEYS) {
      expect(journey.waypoints.length).toBeGreaterThanOrEqual(2);
      for (const wp of journey.waypoints) {
        expect(wp.coords[0]).toBeGreaterThanOrEqual(0);
        expect(wp.coords[0]).toBeLessThanOrEqual(WORLD_WIDTH);
        expect(wp.coords[1]).toBeGreaterThanOrEqual(0);
        expect(wp.coords[1]).toBeLessThanOrEqual(WORLD_HEIGHT);
        if (wp.locationId) {
          expect(
            LOCATIONS_BY_ID.has(wp.locationId),
            `Invalid journey locationId "${wp.locationId}" in "${journey.id}"`
          ).toBe(true);
        }
      }
    }
  });
});
