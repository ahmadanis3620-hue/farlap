/** Android, browsers and tests. The iPhone uses health.ios.ts instead. */
import type { HealthApi } from './types';

const notHere = async (): Promise<never> => {
  throw new Error('Apple Health is only on iPhone.');
};

export const health: HealthApi = { available: () => false, ask: notHere, list: notHere, save: notHere };
