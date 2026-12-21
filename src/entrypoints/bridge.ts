import { defineUnlistedScript } from '#imports';
import { onBridge, postBridge } from '../core/bridge';
import { definitions } from '../core/definitions';
import { activeSite } from '../core/services';
import { loadSettings, onSettingsChanged } from '../core/storage';
import type { Platform, ServiceSite, Settings } from '../core/types';

export default defineUnlistedScript(() => {
  if (window.top !== window) return;
  const injected = new Set<Platform>();
  let latest: Settings | undefined;
  let active: ServiceSite | null = null;
  let revision = 0;
  let activation: Promise<void> = Promise.resolve();

  function suspend() {
    if (active) postBridge({ type: 'suspend' });
    active = null;
  }

  function publish(settings?: Settings) {
    latest = settings ?? latest;
    const expected = ++revision;
    const href = window.location.href;
    if (latest) {
      const next = activeSite(href, latest);
      if (active?.base !== next?.base || active?.platform !== next?.platform) suspend();
    }
    activation = activation.then(async () => {
      if (revision !== expected) return;
      if (!chrome.runtime?.id) return postBridge({ type: 'extension-reloaded' });
      const current = settings ?? await loadSettings();
      const site = activeSite(href, current);
      if (revision !== expected || href !== window.location.href) return;
      latest = current;
      if (!site) return suspend();
      const response = await chrome.runtime.sendMessage({
        type: 'activate-page', ...site, href, inject: !injected.has(site.platform),
      });
      if (response?.ok === true) injected.add(site.platform);
      if (revision !== expected || href !== window.location.href) return;
      if (response?.ok !== true) return suspend();
      if (active?.platform !== site.platform) suspend();
      active = site;
      const features = Object.fromEntries(definitions.filter((feature) => feature.platform === site.platform)
        .map(({ id }) => [id, current.features[id]]));
      postBridge({ type: 'settings', settings: { site, features } });
    }).catch((error) => {
      if (revision !== expected) return;
      suspend();
      if (!chrome.runtime?.id) postBridge({ type: 'extension-reloaded' });
      else console.error('[Atlassian Tools CI] Не удалось связаться с расширением', error);
    });
  }

  const events = new AbortController();
  const unsubscribeBridge = onBridge((message) => {
    // Background передаёт настройки после инъекции. Повторный запрос нужен после обновления расширения.
    if (message.type === 'get-settings' && !chrome.runtime?.id) postBridge({ type: 'extension-reloaded' });
    if (message.type === 'open-options' && active && chrome.runtime?.id) {
      void chrome.runtime.sendMessage({ type: 'open-options' }).catch(console.error);
    }
  });
  const unsubscribeSettings = onSettingsChanged(publish);
  const refresh = (message: unknown) => {
    if (typeof message === 'object' && message !== null && 'type' in message &&
        message.type === 'service-permissions-changed') publish();
  };
  chrome.runtime.onMessage.addListener(refresh);
  const navigate = () => publish(latest);
  if (window.navigation) window.navigation.addEventListener('currententrychange', navigate, { signal: events.signal });
  else window.addEventListener('popstate', navigate, { signal: events.signal });
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    revision++;
    events.abort();
    unsubscribeBridge();
    unsubscribeSettings();
    chrome.runtime.onMessage.removeListener(refresh);
  }, { signal: events.signal });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) publish();
  }, { signal: events.signal });
  publish();
});
