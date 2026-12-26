import { afterEach, describe, expect, it, vi } from 'vitest';
import { canAddPhotos, pickPhotos } from '../photos';

const rn = vi.hoisted(() => ({ Platform: { OS: 'ios' as string } }));
const picker = vi.hoisted(() => ({ opened: 0 }));
vi.mock('react-native', () => rn);
vi.mock('expo-file-system', () => ({}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: async () => { picker.opened++; return { canceled: true, assets: [] }; } }));
vi.mock('../../db/activities', () => ({}));
vi.mock('../../db/library', () => ({}));

afterEach(() => { rn.Platform.OS = 'ios'; });

describe('adding photos', () => {
  it('is offered in the phone apps', async () => {
    expect(canAddPhotos()).toBe(true);
    expect(await pickPhotos('a')).toBe(0);
    expect(picker.opened).toBe(1);
  });
  it('is not offered in the browser, which has no folder to keep them in', async () => {
    rn.Platform.OS = 'web';
    expect(canAddPhotos()).toBe(false);
    await expect(pickPhotos('a')).rejects.toThrow('phone app');
    expect(picker.opened).toBe(1);
  });
});
