import { defineUnlistedScript } from '#imports';
import { onBridge, postBridge } from '../core/bridge';
import { loadSettings, onSettingsChanged } from '../core/storage';
import type { Settings } from '../core/types';

export default defineUnlistedScript(() => {
  if (window.top !== window) return;
  const origin = window.location.origin;
  const connected = () => Boolean(chrome.runtime?.id);
  let active = false;
  let revision = 0;

  function publish(settings: Settings) {
    // Шаблон регистрации охватывает все порты. Список других серверов остаётся в расширении.
    if (!settings.enabled || !settings.hosts.includes(origin)) {
      if (active) postBridge({ type: 'suspend' });
      active = false;
      return;
    }
    active = true;
    postBridge({ type: 'settings', settings: { ...settings, hosts: [origin] } });
  }

  async function respond(type: 'get-settings' | 'open-options') {
    try {
      if (!connected()) return postBridge({ type: 'extension-reloaded' });
      const expected = revision;
      const settings = await loadSettings();
      if (expected !== revision) return;
      if (type === 'get-settings') publish(settings);
      else if (settings.enabled && settings.hosts.includes(origin)) await chrome.runtime.sendMessage({ type: 'open-options' });
    } catch (error) {
      if (!connected()) postBridge({ type: 'extension-reloaded' });
      else console.error('[Confluence Tools CI] Не удалось связаться с расширением', error);
    }
  }
  const unsubscribeBridge = onBridge((message) => {
    if (message.type === 'get-settings' || message.type === 'open-options') void respond(message.type);
  });
  const unsubscribeSettings = onSettingsChanged((settings) => {
    revision++;
    publish(settings);
  });
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    revision++;
    unsubscribeBridge();
    unsubscribeSettings();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void respond('get-settings');
  });
  void respond('get-settings');
});
