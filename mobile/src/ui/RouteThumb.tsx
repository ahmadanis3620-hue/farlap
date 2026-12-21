import { useMemo } from 'react';
import Svg, { Path } from 'react-native-svg';
import { boundsOf, decodePolyline, toLocal } from '../core/geo';
import { useTheme } from './theme';

/** Small drawing of a route for lists. It needs no map tiles, so lists stay fast and work offline. */
export function RouteThumb({ line, size = 64, color }: { line: string; size?: number; color?: string }) {
  const { c } = useTheme();
  const d = useMemo(() => {
    let pts: ReturnType<typeof decodePolyline> = [];
    // One damaged line must not take down a whole list.
    try { pts = decodePolyline(line); } catch { return ''; }
    const b = boundsOf(pts);
    if (!b || pts.length < 2) return '';
    const origin = { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 };
    const xy = pts.map((p) => toLocal(origin, p));
    const reach = Math.max(1, ...xy.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
    const k = (size / 2 - 5) / reach;
    return xy.map((p, i) => `${i ? 'L' : 'M'}${(size / 2 + p.x * k).toFixed(1)} ${(size / 2 - p.y * k).toFixed(1)}`).join('');
  }, [line, size]);
  return (
    <Svg width={size} height={size} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d={d} stroke={color ?? c.route} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}
