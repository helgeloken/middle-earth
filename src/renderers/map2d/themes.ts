import { LocationCategory, MapThemeId } from '../../types/world';

export interface MapThemePalette {
  id: MapThemeId;
  label: string;
  seaBase: string;
  seaDeep: string;
  seaCoastTint: string;
  landBase: string;
  landHigh: string;
  coastStroke: string;
  coastRipple: string;
  riverStroke: string;
  riverGlow: string;
  mountainFillLight: string;
  mountainFillShadow: string;
  mountainStroke: string;
  mountainSnow: string;
  forestFill: string;
  forestDarkFill: string;
  forestGoldenFill: string;
  forestStroke: string;
  marshFill: string;
  desertFill: string;
  ashFill: string;
  greenHillsFill: string;
  tundraFill: string;
  rhumbLine: string;
  compassPrimary: string;
  compassSecondary: string;
  regionText: string;
  regionWaterText: string;
  regionHalo: string;
  labelText: string;
  labelHalo: string;
  labelSubtle: string;
  markerBg: string;
  markerBorder: string;
  markerSelectedGlow: string;
  volcanoGlow: string;
  sunkenNumenorStroke: string;
  vignetteColor: string;
  useReliefPixels: boolean;
  paperGrainAlpha: number;
  categoryColors: Record<LocationCategory, string>;
}

export const MAP_THEMES: Record<MapThemeId, MapThemePalette> = {
  parchment: {
    id: 'parchment',
    label: 'Parchment',
    seaBase: '#d6c8ad',
    seaDeep: '#c4b393',
    seaCoastTint: '#cbb998',
    landBase: '#ebdec5',
    landHigh: '#dcc8a6',
    coastStroke: '#4a3521',
    coastRipple: 'rgba(84, 62, 39, 0.24)',
    riverStroke: '#517383',
    riverGlow: 'rgba(81, 115, 131, 0.18)',
    mountainFillLight: '#e5d4b7',
    mountainFillShadow: '#b79e7a',
    mountainStroke: '#4c3825',
    mountainSnow: '#f7f1e3',
    forestFill: 'rgba(104, 126, 78, 0.34)',
    forestDarkFill: 'rgba(62, 74, 58, 0.44)',
    forestGoldenFill: 'rgba(204, 159, 62, 0.42)',
    forestStroke: 'rgba(64, 72, 46, 0.55)',
    marshFill: 'rgba(116, 118, 92, 0.38)',
    desertFill: 'rgba(208, 177, 124, 0.42)',
    ashFill: 'rgba(92, 78, 70, 0.38)',
    greenHillsFill: 'rgba(130, 152, 92, 0.32)',
    tundraFill: 'rgba(220, 224, 222, 0.5)',
    rhumbLine: 'rgba(92, 69, 44, 0.11)',
    compassPrimary: '#4a3521',
    compassSecondary: '#9c7848',
    regionText: 'rgba(72, 48, 28, 0.62)',
    regionWaterText: 'rgba(74, 62, 46, 0.48)',
    regionHalo: 'rgba(235, 222, 197, 0.65)',
    labelText: '#2c1e12',
    labelHalo: 'rgba(241, 231, 211, 0.92)',
    labelSubtle: '#5c4632',
    markerBg: '#f6ecd8',
    markerBorder: '#4c3520',
    markerSelectedGlow: '#b83c24',
    volcanoGlow: 'rgba(196, 62, 24, 0.35)',
    sunkenNumenorStroke: 'rgba(86, 68, 48, 0.25)',
    vignetteColor: 'rgba(56, 36, 18, 0.34)',
    useReliefPixels: false,
    paperGrainAlpha: 0.065,
    categoryColors: {
      capital: '#9c2d1f',
      city: '#7a4b22',
      stronghold: '#47362a',
      haven: '#2a5f7a',
      landmark: '#4c6638',
      region: '#7c6244',
      battle: '#a63428',
    },
  },

  relief: {
    id: 'relief',
    label: 'Relief',
    seaBase: '#31607c',
    seaDeep: '#1d3f57',
    seaCoastTint: '#558ca4',
    landBase: '#a8b587',
    landHigh: '#c7b89c',
    coastStroke: '#29404a',
    coastRipple: 'rgba(218, 240, 248, 0.22)',
    riverStroke: '#4888aa',
    riverGlow: 'rgba(128, 192, 222, 0.3)',
    mountainFillLight: '#c8bfb2',
    mountainFillShadow: '#736c63',
    mountainStroke: 'rgba(58, 52, 46, 0.55)',
    mountainSnow: '#f3f6f8',
    forestFill: 'rgba(52, 102, 58, 0.54)',
    forestDarkFill: 'rgba(30, 52, 42, 0.68)',
    forestGoldenFill: 'rgba(218, 174, 62, 0.62)',
    forestStroke: 'rgba(32, 62, 36, 0.52)',
    marshFill: 'rgba(84, 98, 76, 0.56)',
    desertFill: 'rgba(212, 178, 120, 0.62)',
    ashFill: 'rgba(66, 56, 54, 0.68)',
    greenHillsFill: 'rgba(104, 148, 74, 0.45)',
    tundraFill: 'rgba(224, 234, 240, 0.62)',
    rhumbLine: 'rgba(230, 242, 248, 0.08)',
    compassPrimary: '#e4d8bd',
    compassSecondary: '#9ab9c9',
    regionText: 'rgba(255, 250, 238, 0.82)',
    regionWaterText: 'rgba(200, 228, 242, 0.52)',
    regionHalo: 'rgba(22, 34, 38, 0.55)',
    labelText: '#1a211d',
    labelHalo: 'rgba(246, 244, 236, 0.9)',
    labelSubtle: '#2f3c35',
    markerBg: '#faf7ef',
    markerBorder: '#24302b',
    markerSelectedGlow: '#d9481f',
    volcanoGlow: 'rgba(244, 92, 28, 0.5)',
    sunkenNumenorStroke: 'rgba(176, 214, 230, 0.28)',
    vignetteColor: 'rgba(12, 24, 34, 0.34)',
    useReliefPixels: true,
    paperGrainAlpha: 0.025,
    categoryColors: {
      capital: '#b83227',
      city: '#8a5824',
      stronghold: '#3b424c',
      haven: '#1f6c96',
      landmark: '#2d7a4a',
      region: '#6f6448',
      battle: '#c23a2b',
    },
  },

  'dark-atlas': {
    id: 'dark-atlas',
    label: 'Dark Atlas',
    seaBase: '#111720',
    seaDeep: '#0a0e15',
    seaCoastTint: '#1c2836',
    landBase: '#1d2229',
    landHigh: '#2a303a',
    coastStroke: '#c9a664',
    coastRipple: 'rgba(201, 166, 100, 0.14)',
    riverStroke: '#4c84a3',
    riverGlow: 'rgba(76, 132, 163, 0.25)',
    mountainFillLight: '#343b46',
    mountainFillShadow: '#161a21',
    mountainStroke: 'rgba(201, 166, 100, 0.45)',
    mountainSnow: '#8894a3',
    forestFill: 'rgba(46, 86, 62, 0.38)',
    forestDarkFill: 'rgba(28, 46, 40, 0.58)',
    forestGoldenFill: 'rgba(201, 158, 66, 0.32)',
    forestStroke: 'rgba(92, 138, 104, 0.38)',
    marshFill: 'rgba(66, 78, 68, 0.42)',
    desertFill: 'rgba(134, 106, 68, 0.24)',
    ashFill: 'rgba(54, 34, 30, 0.54)',
    greenHillsFill: 'rgba(62, 98, 64, 0.32)',
    tundraFill: 'rgba(148, 166, 184, 0.18)',
    rhumbLine: 'rgba(201, 166, 100, 0.08)',
    compassPrimary: '#d9b878',
    compassSecondary: '#6d5c3e',
    regionText: 'rgba(217, 184, 120, 0.54)',
    regionWaterText: 'rgba(136, 168, 196, 0.38)',
    regionHalo: 'rgba(12, 16, 22, 0.82)',
    labelText: '#ece4d4',
    labelHalo: 'rgba(14, 18, 24, 0.92)',
    labelSubtle: '#a9a293',
    markerBg: '#1c2129',
    markerBorder: '#d9b878',
    markerSelectedGlow: '#e89c3c',
    volcanoGlow: 'rgba(235, 86, 30, 0.52)',
    sunkenNumenorStroke: 'rgba(201, 166, 100, 0.24)',
    vignetteColor: 'rgba(0, 0, 0, 0.55)',
    useReliefPixels: false,
    paperGrainAlpha: 0.03,
    categoryColors: {
      capital: '#e0b35e',
      city: '#c99352',
      stronghold: '#9aa7b8',
      haven: '#5aa6cc',
      landmark: '#6cb37e',
      region: '#b8a074',
      battle: '#e05d46',
    },
  },
};
