import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Linking } from 'react-native';

/**
 * Notes in the phone's log which screens open, which links arrive, and when the
 * app's JavaScript was too busy to answer for a while. A tap that does nothing
 * can then be traced. A timer is late anyway while the app is not active, so
 * only lateness while it stays active counts.
 */
const EVERY_MS = 2000;
const LATE_MS = 3000;
let watching = false;

function watchBusy(): void {
  if (watching) return;
  watching = true;
  let last = Date.now();
  let active = AppState.currentState === 'active';
  AppState.addEventListener('change', (s) => { active = s === 'active'; last = Date.now(); });
  setInterval(() => {
    const now = Date.now();
    const late = now - last - EVERY_MS;
    if (active && late > LATE_MS) console.warn(`App: too busy to answer for ${Math.round(late / 1000)} s`);
    last = now;
  }, EVERY_MS);
  // Only the path, because a link can carry a private key in its query.
  Linking.addEventListener('url', ({ url }) => console.info(`App: link to ${url.split('?')[0]}`));
}

export function useDiagnostics(): void {
  const path = usePathname();
  useEffect(watchBusy, []);
  useEffect(() => { console.info(`App: showing ${path}`); }, [path]);
}
