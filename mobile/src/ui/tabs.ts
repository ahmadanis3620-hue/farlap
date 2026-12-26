/** The tabs along the bottom of the app, and which of them show. No React here, so it can be tested on its own. */
import type { IconName } from './kit';

export interface TabInfo {
  name: string;
  title: string;
  icon: IconName;
  /** Shown only when the social features are switched on. */
  social?: boolean;
}

export const TABS: readonly TabInfo[] = [
  { name: 'index', title: 'Today', icon: 'white-balance-sunny' },
  { name: 'journal', title: 'Journal', icon: 'notebook-outline' },
  { name: 'go', title: 'Go', icon: 'play-circle' },
  { name: 'places', title: 'Places', icon: 'map-outline' },
  { name: 'people', title: 'People', icon: 'account-group-outline', social: true },
];

/**
 * Whether a tab shows. Without a server for the social features, People would
 * only say they are not available, which looks unfinished, so it is left out.
 */
export const tabShown = (tab: TabInfo, social: boolean): boolean => !tab.social || social;
