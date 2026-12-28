export const NATIVE_OFFICE_PREF_KEY = 'knowria-pref-native-office';

export function readNativeOfficeEnabled(): boolean {
  try { return window.localStorage.getItem(NATIVE_OFFICE_PREF_KEY) === '1'; } catch { return false; }
}

export function writeNativeOfficeEnabled(enabled: boolean): void {
  try { window.localStorage.setItem(NATIVE_OFFICE_PREF_KEY, enabled ? '1' : '0'); } catch { /* ignore */ }
}
