import { isRecord, STORAGE_KEY } from './settings';
import { hostToPattern, isPlatform, normalizeBase, normalizeServices, permissionPatterns } from './services';
import type { Platform } from './types';

export type SettingsChange =
  | { kind: 'enabled'; enabled: boolean }
  | { kind: 'service'; platform: Platform; enabled: boolean }
  | { kind: 'add-host' | 'remove-host'; platform: Platform; host: string }
  | { kind: 'feature'; id: string; enabled: boolean }
  | { kind: 'field'; id: string; key: string; value: string | null }
  | { kind: 'reset'; id: string };

function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[a-z][a-z0-9_-]*$/i.test(key) && !Object.hasOwn(Object.prototype, key);
}

function isChange(change: unknown): change is SettingsChange {
  if (!isRecord(change)) return false;
  switch (change.kind) {
    case 'enabled': return typeof change.enabled === 'boolean';
    case 'service': return isPlatform(change.platform) && typeof change.enabled === 'boolean';
    case 'add-host':
    case 'remove-host': return isPlatform(change.platform) && typeof change.host === 'string' && normalizeBase(change.host) === change.host;
    case 'feature': return validKey(change.id) && typeof change.enabled === 'boolean';
    case 'field': return validKey(change.id) && validKey(change.key) &&
      (change.value === null || typeof change.value === 'string');
    case 'reset': return validKey(change.id);
    default: return false;
  }
}

// Background применяет только указанное изменение к последней версии хранилища.
// Умолчания полей известны странице настроек, null удаляет явное значение.
async function applyChange(change: SettingsChange) {
  const raw: unknown = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
  const current = isRecord(raw) ? raw : {};
  const services = normalizeServices(current);
  const features = isRecord(current.features) ? current.features : {};
  switch (change.kind) {
    case 'enabled':
      current.enabled = change.enabled;
      break;
    case 'service':
      services[change.platform].enabled = change.enabled;
      break;
    case 'add-host': {
      const other = change.platform === 'jira' ? 'confluence' : 'jira';
      if (services[other].hosts.includes(change.host)) throw new Error('Адрес уже указан для другого сервиса.');
      const hosts = services[change.platform].hosts;
      if (!hosts.includes(change.host)) hosts.push(change.host);
      break;
    }
    case 'remove-host':
      services[change.platform].hosts = services[change.platform].hosts.filter((host) => host !== change.host);
      break;
    default: {
      const previous = features[change.id];
      const feature = isRecord(previous) ? previous : {};
      if (change.kind === 'feature') feature.enabled = change.enabled;
      else if (change.kind === 'reset') feature.values = {};
      else {
        const values = isRecord(feature.values) ? feature.values : {};
        if (change.value === null) delete values[change.key];
        else values[change.key] = change.value;
        feature.values = values;
      }
      features[change.id] = feature;
      current.features = features;
    }
  }
  current.services = services;
  current.schemaVersion = 2;
  delete current.hosts;
  await chrome.storage.local.set({ [STORAGE_KEY]: current });
  if (change.kind === 'remove-host') {
    const pattern = hostToPattern(change.host);
    if (!permissionPatterns(services).includes(pattern)) {
      await chrome.permissions.remove({ origins: [pattern] });
    }
  }
}

export function setupSettingsChanges() {
  let queue = Promise.resolve();
  chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
    if (!isRecord(message) || message.type !== 'settings-change' || sender.id !== chrome.runtime.id) return;
    const url = sender.url?.split(/[?#]/)[0];
    const change = message.change;
    if ((url !== chrome.runtime.getURL('options.html') && url !== chrome.runtime.getURL('popup.html')) || !isChange(change)) {
      respond({ ok: false });
      return;
    }
    const write = queue.then(() => applyChange(change));
    queue = write.catch((error) => console.error('[Atlassian Tools CI] Ошибка записи настроек', error));
    void write.then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  });
}
