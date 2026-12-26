import { describe, expect, it } from 'vitest';
import { TABS, tabShown } from '../tabs';

const shown = (social: boolean) => TABS.filter((t) => tabShown(t, social)).map((t) => t.name);

describe('the tabs along the bottom', () => {
  it('leave out People when the social features are off, so no tab only says "not available"', () => {
    expect(shown(false)).toEqual(['index', 'journal', 'go', 'places']);
  });
  it('show People when the social features are on', () => {
    expect(shown(true)).toEqual(['index', 'journal', 'go', 'places', 'people']);
  });
});
