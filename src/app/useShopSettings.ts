import { useCallback, useState } from 'react';
import { appStorage } from '../utils/appStorage';
import {
  emptyShopSettings,
  parseShopSettings,
  SHOP_SETTINGS_KEY,
  type ShopSettings,
} from './shopSettings';

export function useShopSettings() {
  const [loaded] = useState(() => {
    try {
      const raw = appStorage.getItem(SHOP_SETTINGS_KEY);
      return {
        settings: raw === null ? emptyShopSettings() : parseShopSettings(JSON.parse(raw)),
        error: null,
      };
    } catch (error) {
      console.error('Could not load shop settings:', error);
      return {
        settings: emptyShopSettings(),
        error:
          'Could not load shop settings. Material defaults are in use; saving settings will replace the unreadable data.',
      };
    }
  });
  const [shopSettings, setShopSettings] = useState(loaded.settings);
  const [shopSettingsError, setShopSettingsError] = useState<string | null>(loaded.error);
  const saveShopSettings = useCallback((next: ShopSettings) => {
    const validated = parseShopSettings(next);
    appStorage.setItem(SHOP_SETTINGS_KEY, JSON.stringify(validated));
    setShopSettings(validated);
    setShopSettingsError(null);
  }, []);
  return { shopSettings, shopSettingsError, saveShopSettings };
}
