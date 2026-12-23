import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useRef, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { useQuery } from '../../../db/changes';
import { useSettings } from '../../../db/settings';
import { pictureOf } from '../../../features/picture';
import { Button, Empty, Loading, Notice, Screen, T } from '../../../ui/kit';
import { PICTURE, SharePicture, type PictureView } from '../../../ui/SharePicture';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A browser cannot hand a picture to other apps, so it saves it instead. */
function download(dataUri: string) {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc) throw new Error('This browser cannot save files.');
  const a = doc.createElement('a');
  a.href = dataUri;
  a.download = 'farlap.png';
  doc.body.appendChild(a);
  a.click();
  a.remove();
}

export default function SharePictureScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const units = useSettings((s) => s.units);
  const { data, error } = useQuery(`picture:${id}`, ['activity', 'zone', 'social'], () => pictureOf(id));
  const picture = useRef<PictureView>(null);
  const [busy, setBusy] = useState(false);
  const web = Platform.OS === 'web';

  const share = async () => {
    setBusy(true);
    try {
      const uri = await captureRef(picture, {
        format: 'png', width: PICTURE.savedWidth, height: PICTURE.savedHeight, result: web ? 'data-uri' : 'tmpfile', fileName: 'farlap',
      });
      if (web) download(uri);
      else await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share picture' });
    } catch (e) {
      Alert.alert('The picture was not made', `Try again. (${message(e)})`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Share a picture' }} />
      <Screen footer={data ? <Button title={web ? 'Save picture' : 'Share picture'} icon={web ? 'download' : 'share-variant'} busy={busy} onPress={() => void share()} /> : undefined}>
        {error ? <Notice kind="bad">{`The picture could not be made. Go back and try again. (${message(error)})`}</Notice>
          : data === undefined ? <Loading />
            : data === null ? (
              <Empty icon="notebook-outline" title="This activity is gone" body="It was probably deleted. Your other activities are in the Journal."
                action={<Button title="Open Journal" onPress={() => router.replace('/journal')} />} />
            ) : (
              <>
                <View style={{ alignItems: 'center' }}>
                  <SharePicture ref={picture} data={data} units={units} />
                </View>
                <T v="small" tone="soft">
                  The start, the end and your private places are left out, as when you share an activity. So the distance and time can differ a little from yours.
                </T>
              </>
            )}
      </Screen>
    </>
  );
}
