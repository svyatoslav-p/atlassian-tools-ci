import { definitions } from '../../core/definitions';
import { findSite, PLATFORMS, PLATFORM_NAMES } from '../../core/services';
import { loadSettings, onSettingsChanged, saveSettings } from '../../core/storage';
import { availableUpdate, UPDATE_STATE_KEY } from '../../core/update-source';
import type { SettingsChange } from '../../core/settings-changes';
import type { Platform, Settings } from '../../core/types';

const enabled = document.querySelector<HTMLInputElement>('#enabled')!;
const modules = document.querySelector<HTMLFieldSetElement>('#modules')!;
const list = document.querySelector<HTMLElement>('#module-list')!;
const status = document.querySelector<HTMLElement>('#status')!;
const error = document.querySelector<HTMLElement>('#error')!;
const controls = new Map<string, HTMLInputElement>();
const groups = new Map<Platform, HTMLFieldSetElement>();
let activeUrl = '';
let settings: Settings | undefined;
let busy = false;
let updateRender = 0;

document.querySelector('#version')!.textContent = chrome.runtime.getManifest().version;

async function renderUpdate() {
  const render = ++updateRender;
  const box = document.querySelector<HTMLElement>('#update-available')!;
  try {
    const stored = await chrome.storage.local.get(UPDATE_STATE_KEY);
    if (render !== updateRender) return;
    const update = availableUpdate(stored, chrome.runtime.getManifest().version);
    box.hidden = !update;
    document.querySelector('#update-version')!.textContent = update ? `Доступна новая версия: ${update}` : '';
  } catch {
    if (render === updateRender) box.hidden = true;
  }
}

function render() {
  enabled.disabled = busy || !settings;
  enabled.checked = settings?.enabled ?? true;
  modules.disabled = busy || !settings?.enabled;
  status.textContent = settings?.enabled
    ? 'Изменения применяются на всех заданных адресах.'
    : settings ? 'Все модули приостановлены. Их настройки сохранены.' : 'Не удалось загрузить настройки.';
  const site = settings ? findSite(activeUrl, settings.services) : null;
  for (const [platform, group] of groups) {
    group.hidden = !!site && site.platform !== platform;
  }
  for (const feature of definitions) {
    const input = controls.get(feature.id)!;
    input.checked = settings?.features[feature.id]?.enabled ?? true;
    input.disabled = settings?.services[feature.platform].enabled === false;
  }
}

async function change(update: SettingsChange) {
  if (busy) return;
  busy = true;
  error.hidden = true;
  render();
  try {
    await saveSettings(update);
    settings = await loadSettings();
  } catch {
    error.textContent = 'Не удалось сохранить изменение. Откройте меню заново и повторите попытку.';
    error.hidden = false;
  } finally {
    busy = false;
    render();
  }
}

enabled.addEventListener('change', () => {
  const checked = enabled.checked;
  void change({ kind: 'enabled', enabled: checked });
});

for (const platform of PLATFORMS) {
  const group = document.createElement('fieldset');
  group.className = 'platform';
  const legend = document.createElement('legend');
  legend.textContent = PLATFORM_NAMES[platform];
  group.append(legend);
  groups.set(platform, group);
  for (const feature of definitions.filter((item) => item.platform === platform)) {
    const input = appendToggle(group, feature.title, (enabled) => {
      void change({ kind: 'feature', id: feature.id, enabled });
    });
    input.parentElement!.title = feature.description;
    controls.set(feature.id, input);
  }
  list.append(group);
}

function appendToggle(group: HTMLElement, name: string, update: (enabled: boolean) => void): HTMLInputElement {
  const label = document.createElement('label');
  label.className = 'toggle';
  const title = document.createElement('span');
  title.textContent = name;
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.addEventListener('change', () => update(input.checked));
  label.append(title, input);
  group.append(label);
  return input;
}

document.querySelector('#open-options')!.addEventListener('click', async () => {
  try { await chrome.runtime.openOptionsPage(); window.close(); }
  catch { error.textContent = 'Не удалось открыть настройки.'; error.hidden = false; }
});

async function init() {
  const unsubscribe = onSettingsChanged((current) => { settings = current; render(); });
  const updatesChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[UPDATE_STATE_KEY]) void renderUpdate();
  };
  chrome.storage.onChanged.addListener(updatesChanged);
  window.addEventListener('pagehide', () => {
    unsubscribe();
    chrome.storage.onChanged.removeListener(updatesChanged);
  }, { once: true });
  void renderUpdate();
  // Адрес доступен при существующем разрешении на сайт. На остальных вкладках показываем обе группы.
  try { activeUrl = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url ?? ''; }
  catch { activeUrl = ''; }
  try { settings = await loadSettings(); }
  catch { error.textContent = 'Не удалось загрузить настройки. Откройте меню заново.'; error.hidden = false; }
  render();
}

void init();
