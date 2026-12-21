import { Modal, View } from 'react-native';
import { BRAND } from '../config/brand';
import { Button, Icon, Row, Screen, T } from './kit';
import { space } from './theme';

/**
 * Shown before the system asks for location. Google Play requires an explanation
 * inside the app that names location, says it continues when the app is not in
 * use, and lists what it is for. Keep those three parts if you edit the text.
 */
export function LocationNotice({ visible, onAccept, onCancel }: { visible: boolean; onAccept: () => void; onCancel: () => void }) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      <Screen top footer={<>
        <Button title="Continue" onPress={onAccept} />
        <Button title="Not now" kind="quiet" onPress={onCancel} />
      </>}>
        <View style={{ gap: space.l, paddingTop: space.xl }}>
          <Icon name="crosshairs-gps" size={44} tone="go" />
          <T v="title" accessibilityRole="header">{BRAND.name} needs your location to record</T>
          <T>
            {BRAND.name} collects location data to draw your route and measure distance, pace and climb while you record
            an activity, even when the app is closed or not in use.
          </T>
          {[
            'It starts only when you tap Start and stops when you finish.',
            'A notification stays visible the whole time.',
            'Your route is saved on this phone. It is only uploaded if you choose to share it.',
            'It is never used for ads and never sold.',
          ].map((line) => (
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
