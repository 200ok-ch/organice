import { Haptics, ImpactStyle } from '@capacitor/haptics';

import { isNativeApp } from './native_app';

const IMPACT_STYLES = { light: ImpactStyle.Light, medium: ImpactStyle.Medium };
const VIBRATION_MS = { light: 10, medium: 20 };

// Vibrates briefly ('light' or 'medium') in the native app and in browsers
// with the vibration API (Chrome on Android). Never throws and never
// rejects: a gesture works without it.
export const hapticImpact = async (style) => {
  try {
    if (isNativeApp()) {
      await Haptics.impact({ style: IMPACT_STYLES[style] });
    } else if (navigator.vibrate) {
      navigator.vibrate(VIBRATION_MS[style]);
    }
  } catch (error) {
    // Ignored, see above
  }
};
