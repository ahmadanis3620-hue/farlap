import { Alert, type AlertButton } from 'react-native';

// Browsers have no native alert with buttons, and react-native-web ignores the
// call. Without this, every "are you sure" question would do nothing.
Alert.alert = (title: string, message?: string, buttons?: AlertButton[]) => {
  const text = [title, message].filter(Boolean).join('\n\n');
  const act = buttons?.filter((b) => b.style !== 'cancel') ?? [];
  const cancel = buttons?.find((b) => b.style === 'cancel');
  if (!act.length || (act.length === 1 && !cancel)) {
    window.alert(text);
    act[0]?.onPress?.();
    return;
  }
  for (const b of act) {
    if (window.confirm(act.length > 1 ? `${text}\n\n${b.text}?` : text)) { b.onPress?.(); return; }
  }
  cancel?.onPress?.();
};
