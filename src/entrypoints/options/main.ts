// Страница настроек. Блоки модулей строятся из описаний Feature.settings.
import { eventToHotkey, findHotkeyConflict, formatHotkey } from '../../core/hotkeys';
import { definitions } from '../../core/definitions';
import { hostToPattern, normalizeBase, PLATFORMS, PLATFORM_NAMES } from '../../core/services';
import { loadSettings, onSettingsChanged, saveSettings } from '../../core/storage';
import { availableUpdate, readUpdateState, UPDATE_AUTO_CHECK_KEY, UPDATE_PERMISSION, UPDATE_STATE_KEY } from '../../core/update-source';
import type { SettingsChange } from '../../core/settings-changes';
import type { FeatureDefinition, Platform, SettingField, Settings } from '../../core/types';
import { createUpdateInstaller } from './install-update';

const autoCheckUpdates = document.querySelector<HTMLInputElement>('#auto-check-updates')!;
const updateFeedback = document.querySelector<HTMLElement>('#update-feedback')!;
const updateStatus = document.querySelector<HTMLElement>('#update-status')!;
const installedVersionLabel = document.querySelector<HTMLElement>('#installed-version')!;
const updateError = document.querySelector<HTMLElement>('#update-error')!;
const updateAccess = document.querySelector<HTMLElement>('#update-access')!;
const grantUpdateAccess = document.querySelector<HTMLButtonElement>('#grant-update-access')!;
const checkUpdatesButton = document.querySelector<HTMLButtonElement>('#check-updates')!;
const renderUpdateInstaller = createUpdateInstaller();
let updateRender = 0;
let manualUpdateCheck = false;

let settings: Settings;
let hostsRender = 0;
const saveError = el('p', 'error');
saveError.hidden = true;
saveError.setAttribute('role', 'alert');
document.querySelector('.tabs')!.after(saveError);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

async function save(change: SettingsChange) {
  try {
    await saveSettings(change);
    saveError.hidden = true;
    return true;
  } catch (error) {
    saveError.textContent = 'Не удалось сохранить настройки. Повторите изменение.';
    saveError.hidden = false;
    console.error('[Atlassian Tools CI] Ошибка сохранения', error);
    settings = await loadSettings();
    renderFeatures();
    await renderHosts();
    return false;
  }
}

// --- Вкладки ---

const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
function selectTab(selected: HTMLButtonElement) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !active;
  }
}

const tabHash = window.location.hash === '#tab-modules' ? '#tab-modules-confluence' : window.location.hash;
const linkedTab = tabs.find((tab) => '#' + tab.id === tabHash);
if (linkedTab) selectTab(linkedTab);

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    selectTab(tabs[next]);
    tabs[next].focus();
  });
});

// --- Адреса ---
const serviceForms = PLATFORMS.map((platform) => {
  const box = document.querySelector<HTMLFieldSetElement>(`#${platform}-service`)!;
  const list = box.querySelector<HTMLUListElement>('ul')!;
  const toggle = box.querySelector<HTMLInputElement>('[role="switch"]')!;
  const form = box.querySelector<HTMLFormElement>('form')!;
  const input = form.querySelector<HTMLInputElement>('input')!;
  const error = box.querySelector<HTMLElement>('.error')!;
  const feedback = (message: string) => {
    error.textContent = message;
    error.hidden = !message;
  };

  toggle.addEventListener('change', () => void save({ kind: 'service', platform, enabled: toggle.checked }));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    feedback('');
    const host = normalizeBase(input.value);
    if (!host) return feedback(`Введите базовый адрес ${PLATFORM_NAMES[platform]}, например ${input.placeholder}`);
    const usedBy = PLATFORMS.find((product) => settings.services[product].hosts.includes(host));
    if (usedBy) return feedback(`Этот адрес уже указан для ${PLATFORM_NAMES[usedBy]}.`);
    const submit = form.querySelector('button')!;
    submit.disabled = true;
    try {
      // Chrome принимает запрос разрешения сразу по действию пользователя.
      const granted = await chrome.permissions.request({ origins: [hostToPattern(host)] });
      if (!await save({ kind: 'add-host', platform, host })) return;
      input.value = '';
      if (!granted) feedback('Адрес добавлен. Чтобы включить расширение на сайте, нажмите «Выдать доступ».');
    } catch {
      feedback('Не удалось запросить разрешение Chrome. Повторите попытку.');
    } finally {
      submit.disabled = false;
    }
  });
  return { platform, box, list, toggle, feedback };
});

async function renderHosts() {
  const render = ++hostsRender;
  await Promise.all(serviceForms.map(async ({ platform, box, list, toggle, feedback }) => {
    const { hosts, enabled } = settings.services[platform];
    toggle.checked = enabled;
    box.disabled = false;
    const items = await Promise.all(hosts.map(async (host) => {
      const origins = [hostToPattern(host)];
      const granted = await chrome.permissions.contains({ origins });
      const item = el('li');
      item.append(el('span', 'host', host));
      if (granted) item.append(el('span', 'hint', 'Доступ есть'));
      else {
        const grant = el('button', 'primary', 'Выдать доступ');
        grant.addEventListener('click', async () => {
          feedback('');
          try {
            if (!await chrome.permissions.request({ origins })) feedback('Chrome не выдал доступ к этому адресу.');
            await renderHosts();
          } catch { feedback('Не удалось запросить разрешение Chrome.'); }
        });
        item.append(grant);
      }
      const remove = el('button', '', 'Удалить');
      remove.addEventListener('click', () => void save({ kind: 'remove-host', platform, host }));
      item.append(remove);
      return item;
    }));
    if (render === hostsRender) list.replaceChildren(...items);
  }));
}

// --- Обновления ---

async function renderUpdateStatus() {
  const render = ++updateRender;
  const stored = await chrome.storage.local.get([UPDATE_AUTO_CHECK_KEY, UPDATE_STATE_KEY]);
  const hasAccess = await chrome.permissions.contains(UPDATE_PERMISSION);
  if (render !== updateRender) return;
  autoCheckUpdates.checked = stored[UPDATE_AUTO_CHECK_KEY] !== false;
  autoCheckUpdates.disabled = false;
  updateAccess.hidden = hasAccess;
  const installedVersion = chrome.runtime.getManifest().version;
  installedVersionLabel.textContent = installedVersion;
  const version = hasAccess ? availableUpdate(stored, installedVersion) : null;
  void renderUpdateInstaller(version);
  const state = readUpdateState(stored, installedVersion);
  const checking = state.checking === true;
  checkUpdatesButton.disabled = manualUpdateCheck || checking || !hasAccess;
  checkUpdatesButton.textContent = manualUpdateCheck || checking ? 'Проверяем…' : 'Проверить обновление';
  updateStatus.className = 'hint';
  updateError.hidden = true;
  updateError.textContent = '';
  if (!hasAccess) { updateStatus.textContent = 'Проверка ожидает разрешения Chrome.'; return; }
  updateStatus.className = version ? 'update-available' : 'hint';
  updateStatus.textContent = version
    ? `Доступна новая версия: ${version}${checking ? ' Проверяем повторно…' : ''}`
    : checking ? 'Проверяем обновления…' : state.checkedAt ? 'Новых обновлений не найдено.' : 'Обновления ещё не проверялись.';
  if (typeof state.error === 'string' && state.error) {
    updateError.hidden = false;
    updateError.textContent = state.error;
  }
}

function showUpdateFeedback(message: string) {
  updateFeedback.textContent = message;
  updateFeedback.hidden = false;
}

async function checkNow() {
  updateFeedback.hidden = true;
  manualUpdateCheck = true;
  checkUpdatesButton.disabled = true;
  checkUpdatesButton.textContent = 'Проверяем…';
  try {
    await chrome.runtime.sendMessage({ type: 'check-updates' });
  } catch {
    showUpdateFeedback('Не удалось выполнить проверку. Перезагрузите расширение и повторите попытку.');
  } finally {
    manualUpdateCheck = false;
    await renderUpdateStatus();
  }
}

checkUpdatesButton.addEventListener('click', () => void checkNow());

grantUpdateAccess.addEventListener('click', async () => {
  updateFeedback.hidden = true;
  grantUpdateAccess.disabled = true;
  try {
    // Chrome принимает запрос разрешения непосредственно из обработчика нажатия.
    const granted = await chrome.permissions.request(UPDATE_PERMISSION);
    if (!granted) {
      showUpdateFeedback('Доступ не выдан. Нажмите «Разрешить проверку обновлений», чтобы повторить запрос.');
      return;
    }
    await renderUpdateStatus();
  } catch {
    showUpdateFeedback('Не удалось запросить разрешение Chrome. Повторите попытку.');
  } finally {
    grantUpdateAccess.disabled = false;
  }
});

autoCheckUpdates.addEventListener('change', async () => {
  updateFeedback.hidden = true;
  try {
    await chrome.storage.local.set({ [UPDATE_AUTO_CHECK_KEY]: autoCheckUpdates.checked });
  } catch (error) {
    showUpdateFeedback('Не удалось сохранить настройку проверки обновлений.');
    console.error('[Atlassian Tools CI]', error);
    await renderUpdateStatus();
  }
});

// --- Модули ---

function renderField(feature: FeatureDefinition, field: SettingField): HTMLElement[] {
  const values = settings.features[feature.id].values;
  function saveField() {
    const value = values[field.key];
    return save({ kind: 'field', id: feature.id, key: field.key, value: value === field.default ? null : value });
  }
  const label = el('label', '', field.label);
  let control: HTMLElement;
  let fieldInput: HTMLInputElement | HTMLTextAreaElement;

  if (field.type === 'hotkey') {
    const input = el('input');
    input.type = 'text';
    input.readOnly = true;
    input.placeholder = 'не задано';
    // Пока поле в фокусе, оно ждёт нажатия — показываем это явно.
    input.addEventListener('focus', () => (input.placeholder = 'нажмите клавиши…'));
    input.addEventListener('blur', () => (input.placeholder = 'не задано'));
    const show = () => (input.value = formatHotkey(values[field.key]));
    show();
    input.addEventListener('keydown', async (event) => {
      if (event.key === 'Tab') return;
      event.preventDefault();
      const hotkey = eventToHotkey(event);
      // Сочетание без Ctrl/Alt/Meta мешало бы обычному набору текста.
      if (!hotkey || !(event.ctrlKey || event.altKey || event.metaKey)) return;
      const duplicate = findHotkeyConflict(definitions, settings, feature, field, hotkey);
      if (duplicate) {
        saveError.textContent = `Это сочетание уже задано: ${duplicate.feature.title} — ${duplicate.field.label}`;
        saveError.hidden = false;
        return;
      }
      values[field.key] = hotkey;
      show();
      await saveField();
    });
    const clear = el('button', '', 'Сбросить');
    clear.title = 'Отключить сочетание';
    clear.addEventListener('click', async () => {
      values[field.key] = '';
      show();
      await saveField();
    });
    fieldInput = input;
    control = el('div', 'hotkey');
    control.append(input, clear);
    input.title = 'Нажмите на поле и введите сочетание с Ctrl или Alt';
  } else if (field.type === 'boolean') {
    const input = el('input');
    input.type = 'checkbox';
    input.checked = values[field.key] === 'true';
    input.addEventListener('change', async () => {
      values[field.key] = String(input.checked);
      await saveField();
      // От флажка может зависеть вид других настроек.
      if (feature.settings.some((f) => f.enabledBy === field.key)) renderFeatures();
    });
    fieldInput = input;
    control = input;
  } else if (field.type === 'color') {
    const input = el('input');
    input.type = 'color';
    input.value = values[field.key];
    input.addEventListener('change', async () => {
      values[field.key] = input.value;
      await saveField();
    });
    fieldInput = input;
    control = input;
  } else {
    const input = field.type === 'textarea' ? el('textarea') : el('input');
    if (input instanceof HTMLTextAreaElement) input.rows = 5;
    else input.type = 'text';
    input.value = values[field.key];
    input.addEventListener('change', async () => {
      values[field.key] = input.value;
      await saveField();
    });
    fieldInput = input;
    control = input;
  }
  label.htmlFor = fieldInput.id = `${feature.id}-${field.key}`;
  if (field.enabledBy && values[field.enabledBy] !== 'true') {
    label.classList.add('inactive');
    control.classList.add('inactive');
  }
  return [label, control];
}

function renderFeatures() {
  for (const platform of PLATFORMS) renderPlatformFeatures(platform);
}

function renderPlatformFeatures(platform: Platform) {
  const featuresBox = document.querySelector<HTMLElement>(`#panel-modules-${platform}`)!;
  featuresBox.replaceChildren();
  const available = definitions.filter((feature) => feature.platform === platform);
  if (!available.length) featuresBox.append(el('p', 'hint', 'Модулей для этого сервиса пока нет.'));
  for (const feature of available) {
    const state = settings.features[feature.id];
    const box = el('div', 'feature');

    const header = el('div', 'feature-header');
    const title = el('h3', 'feature-title', feature.title);
    title.id = `${feature.id}-title`;
    const switches = el('div', 'feature-switches');
    switches.setAttribute('role', 'radiogroup');
    switches.setAttribute('aria-labelledby', title.id);
    header.append(title, switches);

    // Настройки без группы идут общей сеткой, с группой — отдельным блоком с заголовком.
    const fields = el('div', 'settings');
    let grid: HTMLElement | null = null;
    let currentGroup: string | undefined;
    for (const field of feature.settings) {
      if (!grid || field.group !== currentGroup) {
        currentGroup = field.group;
        grid = el('div', 'fields');
        if (field.group) {
          const group = el('div', 'group');
          group.append(el('div', 'group-title', field.group), grid);
          fields.append(group);
        } else {
          fields.append(grid);
        }
      }
      grid.append(...renderField(feature, field));
    }
    fields.classList.toggle('disabled', !state.enabled);

    for (const [enabled, text] of [[true, 'Включена'], [false, 'Выключена']] as const) {
      const label = el('label');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = `${feature.id}-enabled`;
      radio.value = String(enabled);
      radio.checked = state.enabled === enabled;
      radio.addEventListener('change', async () => {
        if (!radio.checked) return;
        state.enabled = enabled;
        fields.classList.toggle('disabled', !enabled);
        await save({ kind: 'feature', id: feature.id, enabled });
      });
      label.append(radio, text);
      switches.append(label);
    }

    box.append(header, el('p', 'hint', feature.description), fields);
    if (feature.settings.length) {
      const reset = el('button', 'reset', 'По умолчанию');
      reset.title = 'Вернуть все настройки этого модуля к значениям по умолчанию';
      reset.addEventListener('click', async () => {
        for (const field of feature.settings) state.values[field.key] = field.default;
        await save({ kind: 'reset', id: feature.id });
        renderFeatures();
      });
      box.append(reset);
    }
    featuresBox.append(box);
  }
}

async function init() {
  settings = await loadSettings();
  const unsubscribe = onSettingsChanged((current) => {
    if (JSON.stringify(current) === JSON.stringify(settings)) return;
    settings = current;
    renderFeatures();
    void renderHosts();
  });
  window.addEventListener('pagehide', () => unsubscribe(), { once: true });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[UPDATE_AUTO_CHECK_KEY] || changes[UPDATE_STATE_KEY])) void renderUpdateStatus();
  });
  await renderUpdateStatus();
  renderFeatures();
  await renderHosts();
  const refreshAccess = () => {
    void renderHosts();
    void renderUpdateStatus();
  };
  chrome.permissions.onAdded.addListener(refreshAccess);
  chrome.permissions.onRemoved.addListener(refreshAccess);
}

void init();
