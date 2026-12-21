import { Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { formatDistance } from '../core/format';
import { splitLength } from '../core/stats';
import type { Units } from '../core/types';
import { useQuery } from '../db/changes';
import { deleteGear, listGear, saveGear, type Gear, type GearKind } from '../db/library';
import { useSettings } from '../db/settings';
import { parseAmount } from '../features/editing';
import { Meter } from '../ui/charts';
import { Button, Card, Choice, Empty, Field, Icon, IconButton, Loading, Notice, Row, Screen, Section, SwitchRow, T, type IconName } from '../ui/kit';

const KINDS: { value: GearKind; label: string; icon: IconName }[] = [
  { value: 'shoes', label: 'Shoes', icon: 'shoe-sneaker' }, { value: 'bike', label: 'Bike', icon: 'bike' }, { value: 'other', label: 'Other', icon: 'bag-personal-outline' },
];

type Worn = Pick<Gear, 'totalM' | 'retireAtM' | 'retired'>;

const wear = (g: Worn): number => (g.retireAtM ? g.totalM / g.retireAtM : 0);
/** Past nine tenths of the distance the person chose. */
export const isDue = (g: Worn): boolean => !g.retired && wear(g) >= 0.9;

export function wearText(g: Worn, units: Units): string {
  const total = formatDistance(g.totalM, units, 0);
  if (g.retired) return `${total}, retired`;
  if (!g.retireAtM) return total;
  const left = g.retireAtM - g.totalM;
  return left > 0 ? `${total}, ${formatDistance(left, units, 0)} left` : `${total}, time to replace`;
}

export default function GearScreen() {
  const units = useSettings((s) => s.units);
  const [open, setOpen] = useState<Gear | 'new' | null>(null);
  const { data, error } = useQuery('gear', ['gear', 'activity'], listGear);

  const remove = (g: Gear) => Alert.alert(`Delete ${g.name}?`, 'Your activities stay, but they will no longer show this gear. To keep the link, mark it as retired instead.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void deleteGear(g.id).catch(() => Alert.alert('The gear was not deleted', 'Try again.')) },
  ]);
  const show = (g: Gear) => {
    if (open !== 'new' && open?.id === g.id) return <GearForm key={g.id} gear={g} onClose={() => setOpen(null)} />;
    const text = wearText(g, units);
    return (
      <Card key={g.id}>
        <Row gap={0}>
          <View style={{ width: 36 }}><Icon name={KINDS.find((k) => k.value === g.kind)!.icon} tone="brand" /></View>
          <View style={{ flex: 1 }}>
            <T v="heading">{g.name}</T>
            <T v="small" tone="soft">{text}</T>
          </View>
          <IconButton name="pencil-outline" label={`Edit ${g.name}`} onPress={() => setOpen(g)} />
          <IconButton name="trash-can-outline" label={`Delete ${g.name}`} onPress={() => remove(g)} />
        </Row>
        {g.retireAtM && !g.retired ? <Meter ratio={wear(g)} tone={wear(g) >= 1 ? 'bad' : isDue(g) ? 'warn' : 'brand'} label={`${g.name}, ${text}`} /> : null}
      </Card>
    );
  };
  const inUse = data?.filter((g) => !g.retired) ?? [];
  const retired = data?.filter((g) => g.retired) ?? [];

  return (
    <>
      <Stack.Screen options={{ title: 'Gear' }} />
      <Screen footer={data?.length && !open ? <Button title="Add gear" icon="plus" onPress={() => setOpen('new')} /> : undefined}>
        {error ? <Notice kind="bad">Your gear could not be read. Close the app and open it again.</Notice> : !data ? <Loading /> : null}
        {data && !data.length && !open ? (
          <Empty icon="shoe-sneaker" title="No gear yet" body="Add your shoes or bike to see how far they have gone, and get a reminder when it is time to replace them."
            action={<Button title="Add gear" icon="plus" onPress={() => setOpen('new')} />} />
        ) : null}
        {open === 'new' ? <GearForm onClose={() => setOpen(null)} /> : null}
        {inUse.map(show)}
        {retired.length ? <Section title="Retired">{retired.map(show)}</Section> : null}
      </Screen>
    </>
  );
}

function GearForm({ gear, onClose }: { gear?: Gear; onClose: () => void }) {
  const units = useSettings((s) => s.units);
  const unit = units === 'metric' ? 'km' : 'miles';
  const inUnits = (m: number | null | undefined) => (m ? String(Math.round(m / splitLength(units))) : '');
  const [name, setName] = useState(gear?.name ?? '');
  const [kind, setKind] = useState<GearKind>(gear?.kind ?? 'shoes');
  const [start, setStart] = useState(inUnits(gear?.startM));
  const [limit, setLimit] = useState(inUnits(gear?.retireAtM));
  const [retired, setRetired] = useState(gear?.retired ?? false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Text that was not touched keeps the exact saved value, so rounding never adds up. */
  const metres = (text: string, before: number | null | undefined): number | null => {
    if (gear && text === inUnits(before)) return before ?? 0;
    const n = parseAmount(text);
    return n === null ? null : n * splitLength(units);
  };
  const startM = metres(start, gear?.startM);
  const limitM = metres(limit, gear?.retireAtM);

  const save = async () => {
    setTried(true);
    if (!name.trim() || startM === null || limitM === null) return;
    setBusy(true);
    try {
      await saveGear({ id: gear?.id, name: name.trim(), kind, startM, retireAtM: limitM || null, retired });
      onClose();
    } catch {
      Alert.alert('The gear was not saved', 'Try again.');
      setBusy(false);
    }
  };

  return (
    <Card>
      <T v="heading">{gear ? 'Edit gear' : 'New gear'}</T>
      <Choice label="Kind" options={KINDS} value={kind} onChange={setKind} />
      <Field label="Name" value={name} onChangeText={setName} placeholder="Blue trail shoes" maxLength={60} error={tried && !name.trim() ? 'Give it a name.' : null} />
      <Field label={`Distance before Farlap, in ${unit}`} value={start} onChangeText={setStart} keyboardType="decimal-pad" maxLength={8}
        hint="Leave this empty if it is new." error={tried && startM === null ? 'Use a number, like 120.' : null} />
      <Field label={`Replace at, in ${unit}`} value={limit} onChangeText={setLimit} keyboardType="decimal-pad" maxLength={8}
        hint={kind === 'shoes' ? `Many running shoes last ${units === 'metric' ? '500 to 800 km' : '300 to 500 miles'}. Leave this empty for no reminder.` : 'Leave this empty for no reminder.'}
        error={tried && limitM === null ? 'Use a number, like 700.' : null} />
      {gear ? <SwitchRow title="Retired" detail="Hides it when you save an activity" value={retired} onChange={setRetired} /> : null}
      <Row>
        <Button title="Cancel" kind="quiet" onPress={onClose} style={{ flex: 1 }} />
        <Button title="Save" busy={busy} onPress={() => void save()} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}
