/** Choosing who can see an activity, and the question before older ones show more. */
import { Alert } from 'react-native';
import type { Activity, Privacy } from '../core/types';
import { updateActivity } from '../db/activities';
import { bump } from '../db/changes';
import { useSettings } from '../db/settings';
import { countStricter, setNotesPrivate, showMore } from '../db/sync';
import { messageOf } from '../features/social';
import { Card, Choice, Section, SwitchRow, T, type IconName } from './kit';

export const PRIVACY: { value: Privacy; label: string; icon: IconName; detail: string }[] = [
  { value: 'private', label: 'Only you', icon: 'lock-outline', detail: 'Private. It stays on this phone.' },
  { value: 'followers', label: 'Followers', icon: 'account-multiple-outline', detail: 'People who follow you can see it. This needs an account.' },
  { value: 'public', label: 'Everyone', icon: 'earth', detail: 'Everyone who is signed in to Farlap can see it. This needs an account.' },
];

const READERS: Record<Privacy, string> = { private: 'Only you', followers: 'Your followers', public: 'Everyone who is signed in' };

/** Goes under every field for notes. */
export const notesHint = (privacy: Privacy, notesPrivate: boolean): string => `${READERS[notesPrivate ? 'private' : privacy]} can read these.`;

/** Who can see an activity, and whether its notes go along. Also used when a recording is saved. */
export function SharePicker({ privacy, onPrivacy, notesPrivate, onNotesPrivate }: {
  privacy: Privacy; onPrivacy: (p: Privacy) => void; notesPrivate: boolean; onNotesPrivate: (on: boolean) => void;
}) {
  return (
    <Section title="Who can see it">
      <Choice label="Who can see it" options={PRIVACY} value={privacy} onChange={onPrivacy} />
      <T v="small" tone="soft">{PRIVACY.find((p) => p.value === privacy)!.detail}</T>
      {privacy === 'private' ? null : (
        <>
          <Card>
            <SwitchRow title="Keep notes on this phone" value={notesPrivate} onChange={onNotesPrivate}
              detail={notesPrivate ? 'On. Only you can read them. The title, sport, route, and numbers are still shared.' : `Off. ${READERS[privacy]} can read your notes.`} />
          </Card>
          <T v="small" tone="soft">When part of the route is hidden, such as the start and end, others see a slightly different distance, time, and climb. The exact numbers would give away the hidden part.</T>
        </>
      )}
    </Section>
  );
}

/**
 * Shares an activity that was just saved as private. The notes are held back
 * first, and if a step fails, too few people see it, never too many.
 */
export async function openUp(a: Activity, privacy: Privacy, notesPrivate: boolean): Promise<void> {
  if (privacy === 'private') return;
  try {
    if (notesPrivate) await setNotesPrivate(a.id, true);
    await updateActivity(a.id, { privacy });
  } catch {
    Alert.alert('Saved, but only for you', 'To share it, open the activity, choose Edit, and pick who can see it.');
  }
}

/**
 * Call after less is hidden than before. Activities that are already shared keep
 * what was hidden on them, unless the person says yes here.
 */
export async function askToShowMore(): Promise<void> {
  const { trimM } = useSettings.getState();
  const n = await countStricter(trimM);
  if (!n) return;
  const yes = async () => {
    try {
      await showMore(trimM);
      bump('zone');
    } catch (e) {
      Alert.alert('Nothing was changed', `Your shared activities still hide as much as before. Try again. (${messageOf(e)})`);
    }
  };
  Alert.alert(n === 1 ? 'Show more of 1 shared activity?' : `Show more of ${n.toLocaleString()} shared activities?`,
    `You already shared ${n === 1 ? 'it' : 'them'} with more hidden than your settings ask for now. If you change that, others can see parts of the route that were hidden until today.`, [
      { text: 'No, keep them hidden', style: 'cancel' },
      { text: 'Show more', style: 'destructive', onPress: () => void yes() },
    ]);
}
