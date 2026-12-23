/** Shared building blocks. Screens use these so spacing, colour, and touch size stay consistent. */
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type RefreshControlProps, type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font, radius, space, useTheme, type Palette } from './theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];
type Tone = keyof Pick<Palette, 'ink' | 'soft' | 'faint' | 'brand' | 'go' | 'warn' | 'bad' | 'onBrand' | 'onGo' | 'onBad'>;

const TEXT = {
  hero: { fontFamily: font.display, fontSize: 40, lineHeight: 46 },
  title: { fontFamily: font.display, fontSize: 26, lineHeight: 32 },
  heading: { fontFamily: font.displaySemi, fontSize: 18, lineHeight: 24 },
  body: { fontSize: 16, lineHeight: 23 },
  strong: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20 },
  /** Numbers that change or line up in columns. */
  figure: { fontSize: 22, lineHeight: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
} as const;

export function T({ v = 'body', tone = 'ink', center, style, ...rest }: TextProps & { v?: keyof typeof TEXT; tone?: Tone; center?: boolean }) {
  const { c } = useTheme();
  return <Text {...rest} style={[TEXT[v] as object, { color: c[tone] }, center && { textAlign: 'center' }, style]} />;
}

export function Icon({ name, size = 22, tone = 'ink' }: { name: IconName; size?: number; tone?: Tone }) {
  const { c } = useTheme();
  // Icons are font characters. Without this, screen readers and browsers include them in button names.
  return <MaterialCommunityIcons aria-hidden name={name} size={size} color={c[tone]} />;
}

/** Scrolling page with safe margins. `footer` stays fixed at the bottom. */
export function Screen({ children, footer, refresh, flush, top }: {
  children: ReactNode; footer?: ReactNode; refresh?: React.ReactElement<RefreshControlProps>; flush?: boolean;
  /** Add space for the status bar. Use on tabs that have no header. */ top?: boolean;
}) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView enabled={Platform.OS === 'android'} behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets refreshControl={refresh}
        contentContainerStyle={{
          padding: flush ? 0 : space.l, paddingTop: (flush ? 0 : space.l) + (top ? inset.top : 0),
          paddingBottom: space.xxl + (footer ? 0 : inset.bottom), gap: space.l, width: '100%', maxWidth: 720, alignSelf: 'center',
        }}
      >{children}</ScrollView>
      {footer ? (
        <View style={{ padding: space.l, paddingBottom: space.l + inset.bottom, backgroundColor: c.card, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, gap: space.s }}>{footer}</View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

export function Card({ children, style, onPress, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string }) {
  const { c } = useTheme();
  const base: ViewStyle = { backgroundColor: c.card, borderRadius: radius.l, padding: space.l, gap: space.m, overflow: 'hidden' };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.75 }, style]}>
      {children}
    </Pressable>
  );
}

export function Row({ children, gap = space.m, style, wrap }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ gap: space.m }}>
      <Row style={{ justifyContent: 'space-between', minHeight: 32 }}>
        <T v="heading" accessibilityRole="header">{title}</T>{action}
      </Row>
      {children}
    </View>
  );
}

type ButtonKind = 'primary' | 'go' | 'quiet' | 'danger';
export function Button({ title, onPress, onPressIn, kind = 'primary', icon, disabled, busy, style }: {
  title: string; onPress: () => void; onPressIn?: () => void; kind?: ButtonKind; icon?: IconName; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const look = {
    primary: { bg: c.brand, fg: 'onBrand' }, go: { bg: c.go, fg: 'onGo' },
    quiet: { bg: c.sunken, fg: 'ink' }, danger: { bg: c.bad, fg: 'onBad' },
  }[kind] as { bg: string; fg: Tone };
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress} onPressIn={onPressIn}
      style={({ pressed }) => [{
        minHeight: 50, paddingHorizontal: space.l, borderRadius: radius.m, backgroundColor: look.bg,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, opacity: off ? 0.5 : pressed ? 0.8 : 1,
      }, style]}
    >
      {busy ? <ActivityIndicator color={c[look.fg]} /> : icon ? <Icon name={icon} tone={look.fg} /> : null}
      <T v="strong" tone={look.fg}>{title}</T>
    </Pressable>
  );
}

export function IconButton({ name, label, onPress, tone = 'ink' }: { name: IconName; label: string; onPress: () => void; tone?: Tone }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
      <Icon name={name} tone={tone} size={24} />
    </Pressable>
  );
}

export function Stat({ label, value, unit, big }: { label: string; value: string; unit?: string; big?: boolean }) {
  return (
    <View style={{ flexGrow: 1, minWidth: 84 }} accessible accessibilityLabel={`${label}: ${value} ${unit ?? ''}`}>
      <T v="small" tone="soft">{label}</T>
      <Text>
        <T v="figure" style={big ? { fontSize: 34, lineHeight: 42 } : undefined}>{value}</T>
        {unit ? <T v="small" tone="soft">{` ${unit}`}</T> : null}
      </Text>
    </View>
  );
}

/** One line in a list. */
export function ListRow({ title, detail, icon, right, onPress }: { title: string; detail?: string; icon?: IconName; right?: ReactNode; onPress?: () => void }) {
  const body = (
    <Row style={{ minHeight: 52, paddingVertical: space.xs }}>
      {icon ? <Icon name={icon} tone="brand" /> : null}
      <View style={{ flex: 1 }}>
        <T>{title}</T>
        {detail ? <T v="small" tone="soft">{detail}</T> : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-right" tone="faint" /> : null)}
    </Row>
  );
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>{body}</Pressable> : body;
}

/** The whole row flips the switch, and a screen reader hears one switch with its name. */
export function SwitchRow({ title, detail, value, onChange }: { title: string; detail?: string; value: boolean; onChange: (v: boolean) => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={title} accessibilityHint={detail} accessibilityState={{ checked: value }} onPress={() => onChange(!value)}>
      <ListRow title={title} detail={detail} right={
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Switch value={value} trackColor={{ true: c.go, false: c.line }} thumbColor="#FFFFFF" />
        </View>
      } />
    </Pressable>
  );
}

/** Pick one of a few options. */
export function Choice<V extends string | number>({ options, value, onChange, label }: {
  options: readonly { value: V; label: string; icon?: IconName }[]; value: V; onChange: (v: V) => void; label: string;
}) {
  const { c } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => onChange(o.value)}
            style={{ minHeight: 44, paddingHorizontal: space.m, borderRadius: radius.full, flexDirection: 'row', gap: space.xs, alignItems: 'center', backgroundColor: on ? c.brand : c.sunken }}>
            {o.icon ? <Icon name={o.icon} size={18} tone={on ? 'onBrand' : 'soft'} /> : null}
            <T v="small" tone={on ? 'onBrand' : 'ink'} style={{ fontWeight: '600' }}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, hint, error, style, ...rest }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: space.xs }}>
      <T v="small" tone="soft">{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor={c.faint} {...rest}
        style={[{ minHeight: 50, borderRadius: radius.m, borderWidth: 1, borderColor: error ? c.bad : c.line, backgroundColor: c.card, color: c.ink, paddingHorizontal: space.m, paddingVertical: space.s, fontSize: 16 }, rest.multiline && { minHeight: 96, textAlignVertical: 'top' }, style]} />
      {error ? <T v="small" tone="bad">{error}</T> : hint ? <T v="small" tone="faint">{hint}</T> : null}
    </View>
  );
}

/** Shown when a list has nothing in it. Says what to do next. */
export function Empty({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', gap: space.s, paddingVertical: space.xl, paddingHorizontal: space.l }}>
      <Icon name={icon} size={40} tone="brand" />
      <T v="heading" center>{title}</T>
      <T tone="soft" center>{body}</T>
      {action ? <View style={{ marginTop: space.s }}>{action}</View> : null}
    </View>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'bad'; children: ReactNode }) {
  const { c } = useTheme();
  const look = { info: [c.brandSoft, 'brand', 'information-outline'], warn: [c.warnSoft, 'warn', 'alert-outline'], bad: [c.badSoft, 'bad', 'alert-circle-outline'] }[kind] as [string, Tone, IconName];
  return (
    <View accessibilityRole={kind === 'info' ? undefined : 'alert'} style={{ flexDirection: 'row', gap: space.m, padding: space.m, borderRadius: radius.m, backgroundColor: look[0] }}>
      <Icon name={look[2]} tone={look[1]} />
      <T v="small" style={{ flex: 1 }}>{children}</T>
    </View>
  );
}

export function Loading() {
  const { c } = useTheme();
  return <View style={{ padding: space.xxl, alignItems: 'center' }}><ActivityIndicator color={c.brand} accessibilityLabel="Loading" /></View>;
}
