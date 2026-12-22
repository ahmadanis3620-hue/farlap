import { Modal, Platform, View } from 'react-native';
import { BRAND } from '../config/brand';
import { Button, Icon, Row, Screen, T } from './kit';
import { space } from './theme';

/** What the notice says on each platform. Exported for tests. */
export function noticeText(os: typeof Platform.OS): { body: string; lines: string[]; canDecline: boolean } {
  const web = os === 'web';
  const lines = [
    'It starts only when you tap Start and stops when you finish.',
    // Android shows a notification while recording. iPhone shows the location indicator at the top of the screen.
    os === 'android' ? 'A notification stays visible the whole time.'
      : web ? 'This page has to stay open, with the screen on, while you record.'
        : 'The location indicator at the top of the screen shows the whole time.',
    `Your route is saved ${web ? 'in this browser' : 'on this phone'}. It is only uploaded if you choose to share it.`,
    'It is never used for ads and never sold.',
  ];
  const body = web
    ? `${BRAND.name} collects location data to draw your route and measure distance, pace and climb while you record an activity.`
    : `${BRAND.name} collects location data to draw your route and measure distance, pace and climb while you record an activity, even when the app is closed or not in use.`;
  // Apple rejects a notice that lets people put off the system question, so on iPhone it only leads on.
  return { body, lines, canDecline: os !== 'ios' };
}

/**
 * Shown before the system asks for location. Google Play requires an explanation
 * inside the app that names location, says it continues when the app is not in
 * use, and lists what it is for. Keep those three parts if you edit the text.
 * On iPhone every way out of it leads to the system question.
 */
export function LocationNotice({ visible, onAccept, onCancel }: { visible: boolean; onAccept: () => void; onCancel: () => void }) {
  const { body, lines, canDecline } = noticeText(Platform.OS);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={canDecline ? onCancel : onAccept}>
      <Screen top footer={<>
        <Button title="Continue" onPress={onAccept} />
        {canDecline ? <Button title="Not now" kind="quiet" onPress={onCancel} /> : null}
      </>}>
        <View style={{ gap: space.l, paddingTop: space.xl }}>
          <Icon name="crosshairs-gps" size={44} tone="go" />
          <T v="title" accessibilityRole="header">{BRAND.name} needs your location to record</T>
          <T>{body}</T>
          {lines.map((line) => (
            <Row key={line} style={{ alignItems: 'flex-start' }}>
              <Icon name="check" tone="go" />
              <T style={{ flex: 1 }}>{line}</T>
            </Row>
          ))}
        </View>
      </Screen>
    </Modal>
  );
}
