import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMemo, type ComponentRef, type Ref } from 'react';
import { Text, View, type TextStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { BRAND } from '../config/brand';
import { formatDuration, speedParts } from '../core/format';
import { routeDrawing } from '../core/picture';
import { KM, MILE } from '../core/stats';
import { SPORT_INFO, type Units } from '../core/types';
import type { PictureData } from '../features/picture';
import { font, SPORT_ICON } from './theme';

/**
 * The picture is drawn at this size, small enough for a phone 360 points wide, and
 * saved at 1080 by 1920, the size of a story.
 */
export const PICTURE = { width: 324, height: 576, savedWidth: 1080, savedHeight: 1920 } as const;
const PAD = 24;
const ROUTE_H = 260;
/** Fixed colours: a picture looks the same on a light or a dark phone. */
const INK = { back: '#3D1B52', text: '#FFFFFF', soft: 'rgba(255,255,255,0.72)', line: '#5FE0BC' };

const eyebrow: TextStyle = { color: INK.soft, fontSize: 14, letterSpacing: 0.3 };
const title: TextStyle = { color: INK.text, fontFamily: font.display, fontSize: 27, lineHeight: 32 };
const label: TextStyle = { color: INK.soft, fontSize: 13 };
const value: TextStyle = { color: INK.text, fontFamily: font.display, fontSize: 28, lineHeight: 34 };
const unit: TextStyle = { color: INK.soft, fontSize: 14 };

function Figure({ name, amount, per }: { name: string; amount: string; per?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={label}>{name}</Text>
      <Text style={value}>{amount}{per ? <Text style={unit}>{` ${per}`}</Text> : null}</Text>
    </View>
  );
}

/** A picture of an activity to post anywhere. Draw it from pictureOf(), which hides what must stay hidden. */
export type PictureView = ComponentRef<typeof View>;

export function SharePicture({ data, units, ref }: { data: PictureData; units: Units; ref?: Ref<PictureView> }) {
  const { numbers: n, sport } = data;
  const d = useMemo(() => routeDrawing(data.pieces, PICTURE.width - 2 * PAD, ROUTE_H, 8), [data.pieces]);
  const per = units === 'metric' ? KM : MILE;
  const speed = n.movingS > 0 ? speedParts(n.distanceM / n.movingS, sport, units) : null;
  const day = new Date(data.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <View ref={ref} collapsable={false} style={{ width: PICTURE.width, height: PICTURE.height, backgroundColor: INK.back, padding: PAD, justifyContent: 'space-between' }}>
      <View style={{ gap: 6 }}>
        <Text style={eyebrow}>{`${SPORT_INFO[sport].label}  ·  ${day}`}</Text>
        <Text style={title} numberOfLines={2}>{data.title || SPORT_INFO[sport].label}</Text>
      </View>
      <View style={{ height: ROUTE_H, alignItems: 'center', justifyContent: 'center' }}>
        {d ? (
          <Svg width={PICTURE.width - 2 * PAD} height={ROUTE_H}>
            <Path d={d} stroke={INK.line} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </Svg>
        ) : <MaterialCommunityIcons aria-hidden name={SPORT_ICON[sport]} size={120} color={INK.line} />}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {n.distanceM > 0 ? <Figure name="Distance" amount={(n.distanceM / per).toFixed(2)} per={units === 'metric' ? 'km' : 'mi'} /> : null}
        <Figure name="Time" amount={formatDuration(n.movingS)} />
        {speed && n.distanceM > 0 ? <Figure name={SPORT_INFO[sport].speedStyle === 'speed' ? 'Speed' : 'Pace'} amount={speed.value} per={speed.unit} /> : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={{ color: INK.text, fontFamily: font.display, fontSize: 22 }}>{BRAND.name}</Text>
        <Text style={{ color: INK.soft, fontSize: 12 }}>Free. No account needed.</Text>
      </View>
    </View>
  );
}
