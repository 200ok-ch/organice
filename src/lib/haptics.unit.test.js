jest.mock('@capacitor/haptics', () => ({
  Haptics: { impact: jest.fn() },
  ImpactStyle: { Heavy: 'HEAVY', Medium: 'MEDIUM', Light: 'LIGHT' },
}));

import { Capacitor } from '@capacitor/core';
import { Haptics } from '@capacitor/haptics';

import { hapticImpact } from './haptics';

describe('hapticImpact', () => {
  beforeEach(() => {
    navigator.vibrate = jest.fn();
  });

  afterEach(() => {
    delete navigator.vibrate;
    jest.restoreAllMocks();
  });

  describe('in the native app', () => {
    beforeEach(() => {
      jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    });

    test.each([
      ['light', 'LIGHT'],
      ['medium', 'MEDIUM'],
    ])('gives a %s impact, not a vibration of the browser', (style, impactStyle) => {
      hapticImpact(style);
      expect(Haptics.impact).toHaveBeenCalledWith({ style: impactStyle });
      expect(navigator.vibrate).not.toHaveBeenCalled();
    });

    test('ignores an impact that fails', async () => {
      Haptics.impact.mockRejectedValue(new Error('no Taptic Engine'));
      await expect(hapticImpact('light')).resolves.toBeUndefined();
    });
  });

  describe('in the browser', () => {
    test.each([
      ['light', 10],
      ['medium', 20],
    ])('vibrates for a %s impact', (style, duration) => {
      hapticImpact(style);
      expect(navigator.vibrate).toHaveBeenCalledWith(duration);
      expect(Haptics.impact).not.toHaveBeenCalled();
    });

    test('does nothing without a vibration API', async () => {
      delete navigator.vibrate;
      await expect(hapticImpact('light')).resolves.toBeUndefined();
      expect(Haptics.impact).not.toHaveBeenCalled();
    });

    test('ignores a vibration that fails', async () => {
      navigator.vibrate.mockImplementation(() => {
        throw new Error('blocked');
      });
      await expect(hapticImpact('light')).resolves.toBeUndefined();
    });
  });
});
