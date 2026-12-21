// Регистрирует изолированный мост. Код продукта загружает только в проверенный документ.
import { defineBackground } from '#imports';
import { isRecord, STORAGE_KEY } from '../core/settings';
import { activeSite, hostToPattern, normalizeServices, permissionPatterns } from '../core/services';
import { setupSettingsChanges } from '../core/settings-changes';
import { setupUpdateChecks } from '../core/updates';
import { readStoryDescription } from '../platforms/jira/story-description-source';

const BRIDGE_ID = 'confluence-ext-bridge';
const LEGACY_APP_ID = 'confluence-ext-app';

async function readRegistrationSettings() {
  const raw: unknown = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
  const saved = isRecord(raw) ? raw : {};
  return { enabled: saved.enabled !== false, services: normalizeServices(saved) };
}

async function syncContentScripts(): Promise<void> {
  const { services } = await readRegistrationSettings();
  const candidates = permissionPatterns(services);
  const granted = await Promise.all(candidates.map((pattern) => chrome.permissions.contains({ origins: [pattern] })));
  const matches = candidates.filter((_, index) => granted[index]);
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [BRIDGE_ID, LEGACY_APP_ID] });
  const old = registered.find((script) => script.id === BRIDGE_ID);
  const legacy = registered.find((script) => script.id === LEGACY_APP_ID);
  if (legacy) await chrome.scripting.unregisterContentScripts({ ids: [legacy.id] });
  if (!matches.length) {
    if (old) await chrome.scripting.unregisterContentScripts({ ids: [BRIDGE_ID] });
    return;
  }
  const desired: chrome.scripting.RegisteredContentScript = {
    id: BRIDGE_ID, js: ['bridge.js'], matches, runAt: 'document_idle', world: 'ISOLATED',
  };
  if (!old) await chrome.scripting.registerContentScripts([desired]);
  else if (JSON.stringify([...(old.matches ?? [])].sort()) !== JSON.stringify(matches)) {
    await chrome.scripting.updateContentScripts([desired]);
  }
}

async function activatePage(message: Record<string, unknown>, sender: chrome.runtime.MessageSender) {
  if (!sender.url || sender.tab?.id === undefined || sender.frameId !== 0 || !sender.documentId ||
      typeof message.href !== 'string') return { ok: false };
  const href = new URL(message.href);
  if (href.origin !== new URL(sender.url).origin) return { ok: false };
  const site = activeSite(href.href, await readRegistrationSettings());
  if (!site || site.platform !== message.platform || site.base !== message.base ||
      !await chrome.permissions.contains({ origins: [hostToPattern(site.base)] })) return { ok: false };
  if (message.inject === true) {
    await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
      world: site.platform === 'jira' ? 'ISOLATED' : 'MAIN',
      files: [site.platform === 'jira' ? 'jira-app.js' : 'app.js'],
    });
  }
  return { ok: true };
}

export default defineBackground(() => {
  setupUpdateChecks();
  setupSettingsChanges();
  let queue: Promise<void> = Promise.resolve();
  const log = (error: unknown) => console.error('[Atlassian Tools CI]', error);
  const sync = () => {
    queue = queue.then(syncContentScripts).catch(log);
  };
  const refreshAccess = () => {
    sync();
    // Уже открытые вкладки должны убрать кнопку и при отзыве доступа через Chrome.
    void chrome.tabs.query({}).then((tabs) => {
      for (const tab of tabs) {
        if (tab.id !== undefined) void chrome.tabs.sendMessage(tab.id, { type: 'service-permissions-changed' }).catch(() => {});
      }
    }).catch(log);
  };
  const openOptions = () => { void chrome.runtime.openOptionsPage().catch(log); };
  chrome.runtime.onInstalled.addListener((details) => {
    sync();
    if (details.reason === 'install') openOptions();
  });
  chrome.runtime.onStartup.addListener(sync);
  chrome.permissions.onAdded.addListener(refreshAccess);
  chrome.permissions.onRemoved.addListener(refreshAccess);
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[STORAGE_KEY];
    if (area !== 'local' || !change) return;
    const before = permissionPatterns(normalizeServices(change.oldValue ?? {}));
    const after = permissionPatterns(normalizeServices(change.newValue ?? {}));
    if (JSON.stringify(before) !== JSON.stringify(after)) sync();
  });
  chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !isRecord(message)) return;
    if (message.type === 'open-options' && sender.tab && sender.frameId === 0) openOptions();
    if (message.type === 'jira-story-description') {
      void readStoryDescription(message, sender, readRegistrationSettings, (origin) => chrome.permissions.contains({ origins: [origin] }))
        .then((result) => respond({ ok: true, result }), (error: unknown) => {
          respond({ ok: false, error: error instanceof Error ? error.message : 'Не удалось прочитать связанные страницы.' });
        });
      return true;
    }
    if (message.type !== 'activate-page') return;
    void activatePage(message, sender).then(respond, (error) => { log(error); respond({ ok: false }); });
    return true;
  });
});
