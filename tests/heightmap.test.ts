import { describe, expect, it } from 'vitest';
import { getHeightmap } from '../src/terrain/heightmap';

describe('Procedural Middle-earth heightmap (2D relief & future 3D terrain)', () => {
  it('places deep ocean below sea level and canonical peaks high above sea level', () => {
    const hm = getHeightmap('lotr', 240, 160);

    // Belegaer open sea
    expect(hm.sampleElevation(220, 720)).toBeLessThan(0);
    // Bay of Belfalas
    expect(hm.sampleElevation(1160, 1260)).toBeLessThan(0);

    // Misty Mountains (Caradhras)
    expect(hm.sampleElevation(1106, 646)).toBeGreaterThan(0.5);
    // Mount Doom (Orodruin)
    expect(hm.sampleElevation(1664, 1016)).toBeGreaterThan(0.45);
    // Erebor (Lonely Mountain)
    expect(hm.sampleElevation(1538, 386)).toBeGreaterThan(0.45);
    // The Shire gentle lowlands
    const shireElev = hm.sampleElevation(726, 554);
    expect(shireElev).toBeGreaterThan(0);
    expect(shireElev).toBeLessThan(0.4);
  });

  it('raises Númenor above sea level in Second Age and submerges it in Third Age', () => {
    const secondAge = getHeightmap('second-age', 240, 160);
    const thirdAge = getHeightmap('lotr', 240, 160);

    // Meneltarma in central Númenor
    expect(secondAge.sampleElevation(224, 1184)).toBeGreaterThan(0.45);
    expect(thirdAge.sampleElevation(224, 1184)).toBeLessThan(0);
  });
});
