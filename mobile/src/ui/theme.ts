import { useColorScheme } from 'react-native';
import { useSettings } from '../db/settings';
import type { Sport } from '../core/types';

const light = {
  bg: '#F4F2F7', card: '#FFFFFF', sunken: '#E9E5EF', line: '#D9D3E2',
  ink: '#1D1326', soft: '#5E5269', faint: '#7A6E86',
  brand: '#5B2A78', onBrand: '#FFFFFF', brandSoft: '#EBDFF3',
  go: '#0B7A62', onGo: '#FFFFFF', goSoft: '#D5F0E7',
  warn: '#8A5A00', warnSoft: '#FBEBC8', bad: '#B3263A', onBad: '#FFFFFF', badSoft: '#FADDE1',
  route: '#5B2A78', scrim: 'rgba(29,19,38,0.45)',
};
export type Palette = typeof light;

const dark: Palette = {
  bg: '#140F19', card: '#1F1826', sunken: '#2A2133', line: '#3A2F45',
  ink: '#F3EEF7', soft: '#BDB1C9', faint: '#9A8DA7',
  brand: '#C79BE3', onBrand: '#231030', brandSoft: '#3A2549',
  go: '#4FD6B0', onGo: '#05291F', goSoft: '#123A30',
  warn: '#F0C468', warnSoft: '#3D2F10', bad: '#FF8D9B', onBad: '#3A060E', badSoft: '#451821',
  route: '#D3A6F0', scrim: 'rgba(0,0,0,0.6)',
};

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 36 } as const;
export const radius = { s: 8, m: 14, l: 22, full: 999 } as const;
export const font = { display: 'BricolageGrotesque_700Bold', displaySemi: 'BricolageGrotesque_600SemiBold' } as const;

export interface Theme { dark: boolean; c: Palette; mapStyle: string }

export function useTheme(): Theme {
  const system = useColorScheme();
  const pick = useSettings((s) => s.appearance);
  const isDark = pick === 'system' ? system === 'dark' : pick === 'dark';
  return {
    dark: isDark, c: isDark ? dark : light,
    mapStyle: `https://tiles.openfreemap.org/styles/${isDark ? 'dark' : 'positron'}`,
  };
}

/** Icon names from MaterialCommunityIcons. */
export const SPORT_ICON = {
  run: 'run', trail_run: 'run-fast', walk: 'walk', hike: 'hiking', ride: 'bike', gravel_ride: 'bike-fast',
  mountain_ride: 'image-filter-hdr', ebike: 'bicycle-electric', swim: 'swim', row: 'rowing', ski: 'ski', skate: 'rollerblade',
} as const satisfies Record<Sport, string>;
