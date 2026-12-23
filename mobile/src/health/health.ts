/** Browsers and tests. The iPhone uses health.ios.ts and Android health.android.ts. */
import type { HealthApi } from './types';

const notHere = async (): Promise<never> => {
  throw new Error('Apple Health and Health Connect only work in the phone app.');
};

export const health: HealthApi = {
  available: () => false,
  words: {
    name: 'Apple Health',
    unavailable: 'Apple Health and Health Connect work in the phone app. Here you can import files from your watch instead.',
    intro: '', saveDetail: '', sources: '', sourcesDetail: '', allow: '',
  },
  ask: notHere, list: notHere, save: notHere,
};
