import { describe, expect, it } from 'vitest';
import { LOCATIONS, LOCATIONS_BY_ID } from '../src/data/locations';
import { distanceMiles, estimateTravel } from '../src/utils/distance';
import { getDisplayNameForEra, searchLocations } from '../src/utils/search';

describe('Location search & alias matching', () => {
  it('resolves aliases and diacritic-insensitive names accurately', () => {
    const moriaHits = searchLocations(LOCATIONS, 'Moria', 'lotr');
    expect(moriaHits[0]?.location.id).toBe('khazad-dum');
    expect(getDisplayNameForEra(moriaHits[0].location, 'lotr')).toBe('Mines of Moria');

    const orodruinHits = searchLocations(LOCATIONS, 'Orodruin', 'lotr');
    expect(orodruinHits[0]?.location.id).toBe('mount-doom');

    const lothlorienHits = searchLocations(LOCATIONS, 'lothlorien', 'lotr');
    expect(lothlorienHits[0]?.location.id).toBe('caras-galadhon');

    const whiteCityHits = searchLocations(LOCATIONS, 'White City', 'lotr');
    expect(whiteCityHits[0]?.location.id).toBe('minas-tirith');
  });
});

describe('Middle-earth distance & travel estimates', () => {
  it('produces realistic canonical mileages across Middle-earth', () => {
    const hobbiton = LOCATIONS_BY_ID.get('hobbiton')!;
    const rivendell = LOCATIONS_BY_ID.get('rivendell')!;
    const mountDoom = LOCATIONS_BY_ID.get('mount-doom')!;

    const shireToRivendell = distanceMiles(hobbiton.coords, rivendell.coords);
    expect(shireToRivendell).toBeGreaterThan(360);
    expect(shireToRivendell).toBeLessThan(500);

    const shireToMountDoom = distanceMiles(hobbiton.coords, mountDoom.coords);
    expect(shireToMountDoom).toBeGreaterThan(1150);
    expect(shireToMountDoom).toBeLessThan(1500);

    const travel = estimateTravel(shireToMountDoom);
    expect(travel.footDays).toBeGreaterThan(55);
    expect(travel.horseDays).toBeLessThan(travel.footDays);
    expect(travel.eagleHours).toBeGreaterThan(8);
  });
});
