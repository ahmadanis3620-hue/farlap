import { describe, expect, it, vi } from 'vitest';
import { noticeText } from '../LocationNotice';

vi.mock('react-native', () => ({ Modal: 'Modal', View: 'View', Platform: { OS: 'ios' } }));
vi.mock('../kit', () => ({}));
vi.mock('../theme', () => ({ space: {} }));

describe('the notice before the location question', () => {
  it('always leads to the system question on iPhone', () => {
    const ios = noticeText('ios');
    expect(ios.canDecline).toBe(false);
    expect(ios.lines.join(' ')).not.toContain('notification');
    expect(ios.lines.join(' ')).toContain('location indicator');
  });
  it('offers a clear choice on Android, and names the notification', () => {
    const android = noticeText('android');
    expect(android.canDecline).toBe(true);
    expect(android.lines).toContain('A notification stays visible the whole time.');
  });
  it('says what Google needs on the phone: location, also when not in use, and what for', () => {
    for (const os of ['android', 'ios'] as const) {
      const { body } = noticeText(os);
      expect(body).toContain('location');
      expect(body).toContain('not in use');
      expect(body).toContain('draw your route');
    }
  });
  it('says in a browser that the page has to stay open', () => {
    const web = noticeText('web');
    expect(web.body).not.toContain('not in use');
    expect(web.lines.join(' ')).toContain('page has to stay open');
  });
  it('has no exclamation marks', () => {
    for (const os of ['android', 'ios', 'web'] as const) {
      const all = [noticeText(os).body, ...noticeText(os).lines].join(' ');
      expect(all).not.toContain('!');
    }
  });
});
