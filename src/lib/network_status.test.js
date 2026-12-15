import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';

import { listenToNetworkStatus, readIsOnline } from './network_status';

jest.mock('@capacitor/network', () => ({
  Network: { getStatus: jest.fn(), addListener: jest.fn() },
}));

const flushPromises = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('network status', () => {
  let onLine;

  beforeEach(() => {
    onLine = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    window.ononline = null;
    window.onoffline = null;
  });

  describe('in the browser', () => {
    it('reads navigator.onLine', async () => {
      expect(await readIsOnline()).toBe(true);
      onLine.mockReturnValue(false);
      expect(await readIsOnline()).toBe(false);
      expect(Network.getStatus).not.toHaveBeenCalled();
    });

    it('listens to the events of the window', () => {
      const onChange = jest.fn();
      listenToNetworkStatus(onChange);
      window.dispatchEvent(new Event('offline'));
      expect(onChange).toHaveBeenLastCalledWith(false);
      window.dispatchEvent(new Event('online'));
      expect(onChange).toHaveBeenLastCalledWith(true);
      expect(Network.addListener).not.toHaveBeenCalled();
    });
  });

  describe('in the iOS app', () => {
    beforeEach(() => jest.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true));

    it('is offline when iOS says so, although navigator.onLine is true', async () => {
      Network.getStatus.mockResolvedValue({ connected: false });
      expect(await readIsOnline()).toBe(false);
    });

    it('falls back to navigator.onLine when the status cannot be read', async () => {
      Network.getStatus.mockRejectedValue(new Error('not implemented'));
      expect(await readIsOnline()).toBe(true);
    });

    it('falls back to navigator.onLine when reading the status takes too long', async () => {
      jest.useFakeTimers();
      Network.getStatus.mockReturnValue(new Promise(() => {}));
      const isOnline = readIsOnline();
      jest.advanceTimersByTime(1000);
      expect(await isOnline).toBe(true);
    });

    it('listens to iOS and reports the status at the time of registering', async () => {
      Network.addListener.mockResolvedValue({});
      Network.getStatus.mockResolvedValue({ connected: false });
      const onChange = jest.fn();
      listenToNetworkStatus(onChange);
      await flushPromises();
      expect(onChange.mock.calls).toEqual([[false]]);

      const [event, listener] = Network.addListener.mock.calls[0];
      expect(event).toBe('networkStatusChange');
      listener({ connected: true });
      expect(onChange).toHaveBeenLastCalledWith(true);
    });
  });
});
