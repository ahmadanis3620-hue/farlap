/** Browser version of the map, used for previews. Same props as the phone version. */
import { Map as GLMap, setWorkerUrl, type GeoJSONSource, type MapMouseEvent, type MapOptions } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { blankStyle, DOT_PAINT, dotsToGeoJSON, LINE_PAINT, linesToGeoJSON, toBox, type MapDot, type MapLine, type MapViewProps } from './map-types';
import { useTheme } from './theme';

// metro.config.js copies this file from the installed library.
setWorkerUrl(new URL(`${process.env.EXPO_BASE_URL ?? ''}/maplibre-worker.js`, window.location.href).href);

const NO_LINES: readonly MapLine[] = [];
const NO_DOTS: readonly MapDot[] = [];

export function MapView({ lines = NO_LINES, liveLines = NO_LINES, dots = NO_DOTS, fit, fitKey = '', follow, interactive = true, onPress, style, label }: MapViewProps) {
  const { c, mapStyle } = useTheme();
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<GLMap | null>(null);
  const press = useRef(onPress);
  const data = useRef({ lines: linesToGeoJSON(lines, c.route), live: linesToGeoJSON(liveLines, c.route), dots: dotsToGeoJSON(dots, c.go) });
  const hasFit = fit != null;
  useEffect(() => { press.current = onPress; });

  useEffect(() => {
    const m = new GLMap({
      container: holder.current!, style: mapStyle, interactive, attributionControl: { compact: true },
      ...(fit ? { bounds: toBox(fit) } : follow ? { center: [follow.lon, follow.lat], zoom: 15 } : { center: [0, 25], zoom: 1 }),
    } as MapOptions);
    map.current = m;
    let failed = false;
    m.on('error', () => {
      if (m.isStyleLoaded() || failed) return;
      failed = true;
      m.setStyle(blankStyle(c.sunken));
    });
    m.on('style.load', () => {
      if (m.getSource('lines')) return;
      m.addSource('lines', { type: 'geojson', data: data.current.lines });
      m.addSource('live', { type: 'geojson', data: data.current.live });
      m.addSource('dots', { type: 'geojson', data: data.current.dots });
      for (const source of ['lines', 'live']) {
        m.addLayer({ id: `${source}-solid`, type: 'line', source, filter: ['==', ['get', 'dashed'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: LINE_PAINT as never });
        m.addLayer({ id: `${source}-dashed`, type: 'line', source, filter: ['==', ['get', 'dashed'], 1], paint: { ...LINE_PAINT, 'line-dasharray': [2, 1.5] } as never });
      }
      m.addLayer({ id: 'dots-circle', type: 'circle', source: 'dots', paint: DOT_PAINT as never });
    });
    m.on('click', (e: MapMouseEvent) => press.current?.({ lat: e.lngLat.lat, lon: e.lngLat.lng }));
    return () => { m.remove(); map.current = null; };
    // The map is created once per style. Later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapStyle, interactive]);

  // Each source is sent again only when its own data changed.
  useEffect(() => {
    data.current.lines = linesToGeoJSON(lines, c.route);
    (map.current?.getSource('lines') as GeoJSONSource | undefined)?.setData(data.current.lines);
  }, [lines, c.route]);
  useEffect(() => {
    data.current.live = linesToGeoJSON(liveLines, c.route);
    (map.current?.getSource('live') as GeoJSONSource | undefined)?.setData(data.current.live);
  }, [liveLines, c.route]);
  useEffect(() => {
    data.current.dots = dotsToGeoJSON(dots, c.go);
    (map.current?.getSource('dots') as GeoJSONSource | undefined)?.setData(data.current.dots);
  }, [dots, c.go]);
  useEffect(() => {
    if (fit) map.current?.fitBounds(toBox(fit), { duration: 400 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, hasFit]);
  useEffect(() => {
    if (follow) map.current?.easeTo({ center: [follow.lon, follow.lat], zoom: 16, duration: 600 });
  }, [follow]);

  return (
    <View style={[{ overflow: 'hidden' }, style]} accessibilityLabel={label}>
      <div ref={holder} style={{ position: 'absolute', inset: 0 }} />
    </View>
  );
}
