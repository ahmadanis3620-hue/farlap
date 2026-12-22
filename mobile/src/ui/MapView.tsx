import { Camera, GeoJSONSource, Layer, Map, type CameraRef } from '@maplibre/maplibre-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { blankStyle, DOT_PAINT, dotsToGeoJSON, LINE_PAINT, linesToGeoJSON, toBox, type MapDot, type MapLine, type MapViewProps } from './map-types';
import { useTheme } from './theme';

const NO_LINES: readonly MapLine[] = [];
const NO_DOTS: readonly MapDot[] = [];

export function MapView({ lines = NO_LINES, liveLines = NO_LINES, dots = NO_DOTS, fit, fitKey = '', follow, interactive = true, onPress, style, label }: MapViewProps) {
  const { c, mapStyle } = useTheme();
  const camera = useRef<CameraRef>(null);
  const [offline, setOffline] = useState(false);
  const plain = useMemo(() => blankStyle(c.sunken), [c.sunken]);
  // Text made once per change. The map library would otherwise turn the data into text on every render.
  const lineData = useMemo(() => JSON.stringify(linesToGeoJSON(lines, c.route)), [lines, c.route]);
  const liveData = useMemo(() => JSON.stringify(linesToGeoJSON(liveLines, c.route)), [liveLines, c.route]);
  const dotData = useMemo(() => JSON.stringify(dotsToGeoJSON(dots, c.go)), [dots, c.go]);
  const hasFit = fit != null;

  useEffect(() => {
    if (fit) camera.current?.fitBounds(toBox(fit), { duration: 400 });
    // The area is only re-applied when the caller says so, or panning would be undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, hasFit]);
  useEffect(() => {
    if (follow) camera.current?.easeTo({ center: [follow.lon, follow.lat], zoom: 16, duration: 600 });
  }, [follow]);

  return (
    <View style={[{ overflow: 'hidden' }, style]} accessible accessibilityRole="image" accessibilityLabel={label}>
      <Map
        style={{ flex: 1 }} mapStyle={offline ? plain : mapStyle} logo={false} attribution attributionPosition={{ bottom: 8, right: 8 }}
        dragPan={interactive} touchZoom={interactive} doubleTapZoom={interactive} touchRotate={false} touchPitch={false} compass={false}
        onDidFailLoadingMap={() => setOffline(true)}
        // Texture maps scroll correctly inside lists on Android.
        androidView="texture"
        onPress={onPress ? (e) => { const [lon, lat] = e.nativeEvent.lngLat; onPress({ lat, lon }); } : undefined}
      >
        <Camera ref={camera} initialViewState={fit ? { bounds: toBox(fit) } : follow ? { center: [follow.lon, follow.lat], zoom: 15 } : { center: [0, 25], zoom: 1 }} />
        <GeoJSONSource id="lines" data={lineData}>
          <Layer id="lines-solid" type="line" filter={['==', ['get', 'dashed'], 0]} layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ ...LINE_PAINT } as never} />
          <Layer id="lines-dashed" type="line" filter={['==', ['get', 'dashed'], 1]} paint={{ ...LINE_PAINT, 'line-dasharray': [2, 1.5] } as never} />
        </GeoJSONSource>
        <GeoJSONSource id="live" data={liveData}>
          <Layer id="live-solid" type="line" filter={['==', ['get', 'dashed'], 0]} layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ ...LINE_PAINT } as never} />
          <Layer id="live-dashed" type="line" filter={['==', ['get', 'dashed'], 1]} paint={{ ...LINE_PAINT, 'line-dasharray': [2, 1.5] } as never} />
        </GeoJSONSource>
        <GeoJSONSource id="dots" data={dotData}>
          <Layer id="dots-circle" type="circle" paint={{ ...DOT_PAINT } as never} />
        </GeoJSONSource>
      </Map>
    </View>
  );
}
