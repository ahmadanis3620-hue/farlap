/** Progress and results of bringing in activities, from files or from Apple Health. */
import { View } from 'react-native';
import type { ImportProgress, ImportResult } from '../features/importing';
import { ListRow, Notice, Row, Section, Stat, T, Card } from './kit';
import { radius, useTheme } from './theme';

/** A long list of the same problem helps nobody. */
const SHOWN_PROBLEMS = 20;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is being read, for the words on screen. */
export interface ImportWords { one: string; many: string; again: string }
const FILES: ImportWords = { one: 'file', many: 'files', again: 'Pick the same files again to go on.' };
const upper = (w: string) => w[0]!.toUpperCase() + w.slice(1);

export function Working({ done, total, added, name, words = FILES }: ImportProgress & { words?: ImportWords }) {
  const { c } = useTheme();
  const share = total ? done / total : 0;
  return (
    <Card>
      <T v="heading" accessibilityRole="header">Adding your activities</T>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={`${upper(words.many)} read`} accessibilityValue={{ min: 0, max: total, now: done }}
        style={{ height: 10, borderRadius: radius.full, backgroundColor: c.sunken, overflow: 'hidden' }}>
        <View style={{ width: `${share * 100}%`, height: '100%', borderRadius: radius.full, backgroundColor: c.go }} />
      </View>
      <T tone="soft">{`${upper(words.one)} ${Math.min(done + 1, total)} of ${total}, ${count(added, 'activity', 'activities')} added`}</T>
      {name ? <T v="small" tone="faint" numberOfLines={1}>{name}</T> : null}
      <T v="small" tone="soft">{`Keep the app open until this is done. Long ${words.many} can take a few seconds each.`}</T>
    </Card>
  );
}

export function Result({ added, duplicates, guessed, failed, stopped, words = FILES }: ImportResult & { words?: ImportWords }) {
  const heading = added ? `${count(added, 'activity', 'activities')} added`
    : duplicates && !failed.length ? 'You already have these' : 'Nothing was added';
  const more = failed.length - SHOWN_PROBLEMS;
  return (
    <>
      <T v="title" accessibilityRole="header">{heading}</T>
      {stopped ? <Notice>{`You stopped before all ${words.many} were read. ${words.again} What you already have is skipped.`}</Notice> : null}
      <Card>
        <Row wrap>
          <Stat label="Added" value={String(added)} />
          <Stat label="Already here" value={String(duplicates)} />
          <Stat label="Not added" value={String(failed.length)} />
        </Row>
      </Card>
      {guessed ? (
        <Notice>{`The files did not say which sport ${count(guessed, 'activity was', 'activities were')}, so we guessed from the speed. If a guess is wrong, open the activity and change it.`}</Notice>
      ) : null}
      {failed.length ? (
        <Section title="Not added">
          <Card>
            {failed.slice(0, SHOWN_PROBLEMS).map((f, i) => <ListRow key={i} icon="alert-circle-outline" title={f.name} detail={f.reason} />)}
            {more > 0 ? <T v="small" tone="soft">{`And ${count(more, `more ${words.one}`, `more ${words.many}`)}.`}</T> : null}
          </Card>
        </Section>
      ) : null}
    </>
  );
}
