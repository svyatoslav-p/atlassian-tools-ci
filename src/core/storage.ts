// Работа с chrome.storage. Доступно только в скриптах расширения, не в коде страницы.
import { definitions } from './definitions';
import { normalizeHosts, normalizeSettings, STORAGE_KEY } from './settings';
import type { SettingsChange } from './settings-changes';
import type { Settings } from './types';

export async function loadSettings(): Promise<Settings> {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeSettings(data[STORAGE_KEY], definitions);
}

/** Background нужны только адреса; настройки функций здесь не разбираются. */
export async function loadHosts(): Promise<string[]> {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const settings: unknown = data[STORAGE_KEY];
  return normalizeHosts(
    typeof settings === 'object' && settings !== null && 'hosts' in settings ? settings.hosts : undefined,
  );
}

export async function saveSettings(change: SettingsChange): Promise<void> {
  const response = await chrome.runtime.sendMessage({ type: 'settings-change', change });
  if (response?.ok !== true) throw new Error('Не удалось записать настройки расширения.');
}

export function onSettingsChanged(callback: (settings: Settings) => void): () => void {
  const receive = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[STORAGE_KEY]) {
      callback(normalizeSettings(changes[STORAGE_KEY].newValue, definitions));
    }
  };
  chrome.storage.onChanged.addListener(receive);
  return () => chrome.storage.onChanged.removeListener(receive);
}
