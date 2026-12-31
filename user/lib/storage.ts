const AAC_USER_ID_KEY = 'malmoa_aac_user_id';
const DEVICE_TOKEN_KEY = 'malmoa_device_token';

// In-memory guard only. Never expose or persist an extra copy of the device token.
export function currentPairing() {
  const token = storage.getDeviceToken();
  const userId = storage.getAacUserId();
  return () => token === storage.getDeviceToken() && userId === storage.getAacUserId();
}

export function watchPairing(onChange: () => void) {
  let matches = currentPairing();
  const check = () => {
    if (!matches()) {
      matches = currentPairing();
      onChange();
    }
  };
  window.addEventListener('storage', check);
  window.addEventListener('aac:pairing', check);
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  return () => {
    window.removeEventListener('storage', check);
    window.removeEventListener('aac:pairing', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('pageshow', check);
  };
}

export const storage = {
  getAacUserId: (): number | null => {
    if (typeof window === 'undefined') return null;
    const id = localStorage.getItem(AAC_USER_ID_KEY);
    return id ? Number(id) : null;
  },

  setAacUserId: (id: number): void => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(AAC_USER_ID_KEY, String(id));
    window.dispatchEvent(new Event('aac:pairing'));
  },

  getDeviceToken: (): string | null => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  },

  setDeviceToken: (token: string): void => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(DEVICE_TOKEN_KEY, token);
    window.dispatchEvent(new Event('aac:pairing'));
  },

  clearDevice: (): void => {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(AAC_USER_ID_KEY);
    localStorage.removeItem(DEVICE_TOKEN_KEY);
    window.dispatchEvent(new Event('aac:pairing'));
  },
};
