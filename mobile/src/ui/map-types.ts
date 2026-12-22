import type { StyleProp, ViewStyle } from 'react-native';
import type { Bounds } from '../core/geo';
import type { LatLon } from '../core/types';

export interface MapLine {
  id: string;
  /** One or more separate pieces, so pauses and hidden places leave a gap. */
  pieces: readonly (readonly LatLon[])[];
  color?: string;
  width?: number;
  opacity?: number;
  dashed?: boolean;
}
export interface MapDot extends LatLon { id: string; color?: string; radius?: number }

export interface MapViewProps {
  lines?: readonly MapLine[];
  /**
   * Lines that change often, such as the newest part of a route being recorded. They
   * go to the map on their own, so a change does not send all of `lines` again.
   */
  liveLines?: readonly MapLine[];
  dots?: readonly MapDot[];
  /** Area to show at first, and again whenever `fitKey` changes. */
  fit?: Bounds | null;
  fitKey?: string;
  /** Keep this place in the centre. */
  follow?: LatLon | null;
  interactive?: boolean;
  onPress?: (p: LatLon) => void;
  style?: StyleProp<ViewStyle>;
  /** Describes the map for screen readers. */
  label: string;
}

export const linesToGeoJSON = (lines: readonly MapLine[], fallback: string): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: lines.filter((l) => l.pieces.some((p) => p.length > 1)).map((l) => ({
    type: 'Feature',
    properties: { color: l.color ?? fallback, width: l.width ?? 4, opacity: l.opacity ?? 1, dashed: l.dashed ? 1 : 0 },
    geometry: { type: 'MultiLineString', coordinates: l.pieces.filter((p) => p.length > 1).map((p) => p.map((q) => [q.lon, q.lat])) },
  })),
});

export const dotsToGeoJSON = (dots: readonly MapDot[], fallback: string): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: dots.map((d) => ({
    type: 'Feature', properties: { color: d.color ?? fallback, radius: d.radius ?? 6 },
    geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
  })),
});

/** Paint settings shared by the phone and browser maps. */
export const LINE_PAINT = { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': ['get', 'opacity'] } as const;
export const DOT_PAINT = { 'circle-color': ['get', 'color'], 'circle-radius': ['get', 'radius'], 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 } as const;

/** Plain background used when the map cannot be downloaded, so the route still shows. */
export const blankStyle = (color: string) => ({
  version: 8 as const, sources: {}, layers: [{ id: 'background', type: 'background' as const, paint: { 'background-color': color } }],
});

/** Slightly widened box, so a line never touches the edge and a single point still has an area. */
export const toBox = (b: Bounds): [number, number, number, number] => {
  const padLat = Math.max(0.0008, (b.maxLat - b.minLat) * 0.12);
  const padLon = Math.max(0.0012, (b.maxLon - b.minLon) * 0.12);
  return [b.minLon - padLon, b.minLat - padLat, b.maxLon + padLon, b.maxLat + padLat];
};
