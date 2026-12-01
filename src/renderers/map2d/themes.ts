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
  roadStroke: string;
  mountainFillLight: string;
  mountainFillShadow: string;
  mountainStroke: string;
  mountainHatch: string;
  mountainSnow: string;
  forestFill: string;
  forestDarkFill: string;
  forestGoldenFill: string;
  forestStroke: string;
  forestCanopyLight: string;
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
    seaBase: '#d8c5a0',
    seaDeep: '#c7b088',
    seaCoastTint: '#ccb68e',
    landBase: '#ead9b7',
    landHigh: '#dcc49b',
    coastStroke: '#3c2817',
    coastRipple: 'rgba(66, 44, 24, 0.3)',
    riverStroke: '#486573',
    riverGlow: 'rgba(72, 101, 115, 0.14)',
    roadStroke: 'rgba(104, 62, 34, 0.44)',
    mountainFillLight: '#e6d3b0',
    mountainFillShadow: '#b99b6f',
    mountainStroke: '#3f2b19',
    mountainHatch: 'rgba(63, 43, 25, 0.48)',
    mountainSnow: '#f5ecd9',
    forestFill: 'rgba(116, 130, 82, 0.24)',
    forestDarkFill: 'rgba(68, 72, 54, 0.34)',
    forestGoldenFill: 'rgba(202, 154, 56, 0.34)',
    forestStroke: 'rgba(62, 54, 34, 0.62)',
    forestCanopyLight: 'rgba(148, 158, 102, 0.42)',
    marshFill: 'rgba(120, 118, 86, 0.3)',
    desertFill: 'rgba(198, 162, 106, 0.3)',
    ashFill: 'rgba(84, 68, 58, 0.3)',
    greenHillsFill: 'rgba(142, 154, 96, 0.22)',
    tundraFill: 'rgba(222, 218, 204, 0.42)',
    rhumbLine: 'rgba(86, 60, 34, 0.1)',
    compassPrimary: '#3e2916',
    compassSecondary: '#98723e',
    regionText: 'rgba(62, 38, 20, 0.72)',
    regionWaterText: 'rgba(70, 54, 36, 0.56)',
    regionHalo: 'rgba(236, 220, 189, 0.72)',
    labelText: '#281a0e',
    labelHalo: 'rgba(241, 228, 202, 0.92)',
    labelSubtle: '#5c442d',
    markerBg: '#f7ecd6',
    markerBorder: '#432d19',
    markerSelectedGlow: '#a82d1c',
    volcanoGlow: 'rgba(186, 56, 22, 0.32)',
    sunkenNumenorStroke: 'rgba(86, 68, 48, 0.24)',
    vignetteColor: 'rgba(54, 32, 14, 0.38)',
    useReliefPixels: false,
    paperGrainAlpha: 0.075,
    categoryColors: {
      capital: '#96291b',
      city: '#78461e',
      stronghold: '#463325',
      haven: '#275970',
      landmark: '#486132',
      region: '#745a3d',
      battle: '#a12f23',
    },
  },

  relief: {
    id: 'relief',
    label: 'Relief',
    seaBase: '#2d5c78',
    seaDeep: '#1a3a50',
    seaCoastTint: '#4f869f',
    landBase: '#a8b689',
    landHigh: '#c7b89c',
    coastStroke: '#223a44',
    coastRipple: 'rgba(218, 240, 248, 0.24)',
    riverStroke: '#3b7fa4',
    riverGlow: 'rgba(130, 194, 224, 0.28)',
    roadStroke: 'rgba(110, 76, 44, 0.42)',
    mountainFillLight: '#d2cabd',
    mountainFillShadow: '#6d665c',
    mountainStroke: 'rgba(48, 42, 36, 0.42)',
    mountainHatch: 'rgba(44, 38, 32, 0.26)',
    mountainSnow: '#f5f8fa',
    forestFill: 'rgba(46, 94, 52, 0.44)',
    forestDarkFill: 'rgba(28, 48, 38, 0.56)',
    forestGoldenFill: 'rgba(212, 166, 54, 0.52)',
    forestStroke: 'rgba(28, 56, 32, 0.48)',
    forestCanopyLight: 'rgba(72, 122, 66, 0.45)',
    marshFill: 'rgba(80, 96, 72, 0.48)',
    desertFill: 'rgba(206, 174, 118, 0.45)',
    ashFill: 'rgba(62, 52, 50, 0.52)',
    greenHillsFill: 'rgba(98, 142, 68, 0.34)',
    tundraFill: 'rgba(222, 232, 238, 0.46)',
    rhumbLine: 'rgba(224, 238, 246, 0.08)',
    compassPrimary: '#e4d8bd',
    compassSecondary: '#9ab9c9',
    regionText: 'rgba(255, 250, 238, 0.84)',
    regionWaterText: 'rgba(204, 230, 244, 0.54)',
    regionHalo: 'rgba(20, 32, 36, 0.58)',
    labelText: '#19211c',
    labelHalo: 'rgba(246, 244, 236, 0.92)',
    labelSubtle: '#2f3c35',
    markerBg: '#faf7ef',
    markerBorder: '#24302b',
    markerSelectedGlow: '#d9481f',
    volcanoGlow: 'rgba(244, 92, 28, 0.48)',
    sunkenNumenorStroke: 'rgba(176, 214, 230, 0.26)',
    vignetteColor: 'rgba(12, 24, 34, 0.32)',
    useReliefPixels: true,
    paperGrainAlpha: 0.02,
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
    landBase: '#1c2128',
    landHigh: '#262d37',
    coastStroke: '#c9a664',
    coastRipple: 'rgba(201, 166, 100, 0.16)',
    riverStroke: '#4c84a3',
    riverGlow: 'rgba(76, 132, 163, 0.24)',
    roadStroke: 'rgba(201, 166, 100, 0.28)',
    mountainFillLight: '#313844',
    mountainFillShadow: '#151920',
    mountainStroke: 'rgba(201, 166, 100, 0.48)',
    mountainHatch: 'rgba(201, 166, 100, 0.26)',
    mountainSnow: '#8894a3',
    forestFill: 'rgba(42, 78, 56, 0.36)',
    forestDarkFill: 'rgba(24, 42, 36, 0.54)',
    forestGoldenFill: 'rgba(198, 154, 62, 0.3)',
    forestStroke: 'rgba(104, 148, 114, 0.42)',
    forestCanopyLight: 'rgba(64, 108, 76, 0.36)',
    marshFill: 'rgba(64, 76, 66, 0.38)',
    desertFill: 'rgba(134, 106, 68, 0.2)',
    ashFill: 'rgba(54, 34, 30, 0.46)',
    greenHillsFill: 'rgba(62, 96, 62, 0.26)',
    tundraFill: 'rgba(148, 166, 184, 0.15)',
    rhumbLine: 'rgba(201, 166, 100, 0.08)',
    compassPrimary: '#d9b878',
    compassSecondary: '#6d5c3e',
    regionText: 'rgba(217, 184, 120, 0.56)',
    regionWaterText: 'rgba(136, 168, 196, 0.42)',
    regionHalo: 'rgba(12, 16, 22, 0.84)',
    labelText: '#ece4d4',
    labelHalo: 'rgba(14, 18, 24, 0.92)',
    labelSubtle: '#a9a293',
    markerBg: '#1c2129',
    markerBorder: '#d9b878',
    markerSelectedGlow: '#e89c3c',
    volcanoGlow: 'rgba(235, 86, 30, 0.5)',
    sunkenNumenorStroke: 'rgba(201, 166, 100, 0.22)',
    vignetteColor: 'rgba(0, 0, 0, 0.52)',
    useReliefPixels: false,
    paperGrainAlpha: 0.025,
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
