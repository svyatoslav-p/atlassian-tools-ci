// Общая плавающая кнопка, меню и уведомления.
import { onBridge, postBridge } from './bridge';
import { matchesBase } from './services';
import { THEME_CSS, watchTheme } from './theme';
import type { Feature, FeatureContext, MenuAction, NotificationAction, NotifyKind, PageMode, PageSettings, Platform, TinyEditor } from './types';

interface AppOptions {
  platform: Platform;
  features: Feature[];
  isPage(): boolean;
  editor?: {
    read(): TinyEditor | null;
    watch(update: () => void): () => void;
  };
}

type RunningFeature = { values: string; cleanup: () => void };

const STYLE = `
  :host { all: initial; }
  ${THEME_CSS}
  .launcher {
    /* Отступ снизу больше, чтобы не закрывать панель сохранения редактора. */
    position: fixed; right: 20px; bottom: 64px;
    font: 14px/1.4 Arial, sans-serif; color: var(--ct-text);
  }
  .launcher-button {
    display: flex; align-items: center; justify-content: center; padding: 0;
    width: 40px; height: 40px; border: 0; border-radius: 50%; cursor: pointer;
    background: var(--ct-accent); color: var(--ct-accent-text); font: 700 16px Arial, sans-serif;
    box-shadow: 0 2px 10px var(--ct-shadow);
  }
  .launcher-button:hover { background: var(--ct-accent-hover); }
  .menu {
    position: absolute; right: 0; bottom: 48px; min-width: 240px; padding: 6px 0;
    background: var(--ct-bg); border: 1px solid var(--ct-border); border-radius: 6px;
    box-shadow: 0 4px 12px var(--ct-shadow);
  }
  .menu[hidden] { display: none; }
  .menu-title { padding: 6px 14px 2px; font-size: 11px; color: var(--ct-text-muted); text-transform: uppercase; }
  .menu-item {
    display: block; width: 100%; padding: 7px 14px; border: 0; background: none;
    font: inherit; color: inherit; text-align: left; cursor: pointer;
  }
  .menu-item:hover { background: var(--ct-bg-hover); }
  .menu-row { position: relative; display: flex; align-items: center; }
  .menu-row .menu-item { flex: 1; width: auto; white-space: nowrap; }
  .menu-info {
    flex: none; margin-right: 8px; width: 28px; height: 28px; border: 0;
    border-radius: 50%; background: none; color: var(--ct-text-muted); cursor: pointer;
    font: 18px Arial, sans-serif;
  }
  .menu-info:hover { background: var(--ct-bg-hover); }
  .menu-help {
    position: absolute; right: 0; bottom: calc(100% + 8px); z-index: 1;
    width: 290px; max-width: calc(100vw - 56px); box-sizing: border-box;
    max-height: 40vh; overflow-y: auto; padding: 10px 14px;
    background: var(--ct-bg); color: var(--ct-text); border: 1px solid var(--ct-border);
    border-radius: 6px; box-shadow: 0 4px 12px var(--ct-shadow);
  }
  .menu-help[hidden] { display: none; }
  .menu-empty { padding: 7px 14px; color: var(--ct-text-muted); }
  .menu-separator { height: 1px; margin: 6px 0; background: var(--ct-border); }
  .notifications {
    position: fixed; top: 20px; right: 20px; max-width: min(352px, calc(100vw - 40px));
    display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  }
  .toast {
    box-sizing: border-box; max-width: 100%; padding: 12px 16px;
    border-radius: 6px; font: 14px/1.4 Arial, sans-serif; overflow-wrap: anywhere;
    box-shadow: 0 4px 12px var(--ct-shadow);
  }
  .toast-action {
    display: block; margin-top: 8px; padding: 4px 10px;
    border: 1px solid currentColor; border-radius: 4px;
    background: transparent; color: inherit; font: inherit; cursor: pointer;
  }
  .toast-progress { display: flex; align-items: center; gap: 10px; }
  .toast-progress::before {
    content: ''; box-sizing: border-box; width: 16px; height: 16px; flex: none;
    border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%;
    animation: notification-spin 900ms linear infinite;
  }
  @keyframes notification-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .toast-progress::before { animation: none; } }
  .toast-info { background: var(--ct-info-bg); color: var(--ct-info-text); }
  .toast-success { background: var(--ct-success-bg); color: var(--ct-success-text); }
  .toast-error { background: var(--ct-error-bg); color: var(--ct-error-text); }
`;

/** Волшебная палочка — тот же значок, что на иконке расширения (assets/icon.svg). */
const ICON_SVG = `<svg viewBox="14 14 104 104" width="24" height="24" aria-hidden="true"><path d="M30 98 L70 58" stroke="currentColor" stroke-width="13" stroke-linecap="round" fill="none"/> <path fill="currentColor" d="M86 16 L93.28 34.72 L112 42 L93.28 49.28 L86 68 L78.72 49.28 L60 42 L78.72 34.72 Z"/> <path fill="currentColor" d="M46 23 L49.08 30.92 L57 34 L49.08 37.08 L46 45 L42.92 37.08 L35 34 L42.92 30.92 Z"/> <path fill="currentColor" d="M98 76 L101.36 84.64 L110 88 L101.36 91.36 L98 100 L94.64 91.36 L86 88 L94.64 84.64 Z"/></svg>`;

export function startApp({ platform, features, isPage, editor: editorAdapter }: AppOptions): (() => void) | undefined {
  if (window.top !== window) return;
  const runningApps = window.__ctciApps ??= {};
  if (runningApps[platform]) return;
  runningApps[platform] = true;

  let settings: PageSettings | null = null;
  let editor: TinyEditor | null = null;
  const runningPage = new Map<string, RunningFeature>();
  const runningEditor = new Map<string, RunningFeature>();
  let stopEditorWatch: (() => void) | undefined;
  let pageController = new AbortController();
  let stopTheme: (() => void) | undefined;
  let disposed = false;
  const controller = new AbortController();
  const events = { signal: controller.signal };

  // --- Контейнер интерфейса ---
  const host = document.createElement('div');
  host.id = 'confluence-ext-root';
  host.style.cssText = 'position: fixed; top: 0; left: 0; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const launcher = document.createElement('div');
  launcher.className = 'launcher';
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.hidden = true;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'launcher-button';
  button.innerHTML = ICON_SVG;
  button.title = 'Atlassian Tools CI';
  button.setAttribute('aria-label', button.title);
  launcher.append(menu, button);
  const notifications = document.createElement('div');
  notifications.className = 'notifications';
  root.append(style, launcher, notifications);

  // --- Уведомления ---
  let toast: HTMLElement | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function notify(message: string, kind: NotifyKind = 'info', action?: NotificationAction) {
    toast?.remove();
    clearTimeout(toastTimer);
    toast = document.createElement('div');
    toast.className = `toast toast-${kind}`;
    toast.textContent = message;
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'toast-action';
      button.textContent = action.label;
      button.addEventListener('click', (event) => {
        if (!event.isTrusted || !pageActive() || button.disabled) return;
        button.disabled = true;
        void Promise.resolve().then(action.run).catch((error: unknown) => {
          notify(error instanceof Error ? error.message : String(error), 'error');
        });
      });
      toast.append(button);
    }
    notifications.append(toast);
    toastTimer = setTimeout(() => {
      toast?.remove();
      toast = null;
    }, action ? 15000 : kind === 'error' ? 6000 : 3000);
  }

  function showProgress(message: string) {
    const status = document.createElement('div');
    status.className = 'toast toast-info toast-progress';
    status.setAttribute('role', 'status');
    notifications.prepend(status);
    const update = (text: string) => { status.textContent = text; };
    update(message);
    return { update, close: () => status.remove() };
  }

  function contextFor(feature: Feature): FeatureContext {
    return { values: settings!.features[feature.id].values, site: settings!.site, signal: pageController.signal, editor, root, notify, showProgress };
  }

  function enabledFeatures(): Feature[] {
    if (!settings) return [];
    return features.filter((f) => settings!.features[f.id]?.enabled);
  }

  function pageActive(): boolean {
    return !disposed && !!settings && matchesBase(new URL(window.location.href), settings.site.base);
  }

  function stopFeature(running: Map<string, RunningFeature>, id: string) {
    const instance = running.get(id);
    if (!instance) return;
    running.delete(id);
    try { instance.cleanup(); } catch (error) { console.error('[Atlassian Tools CI] Ошибка очистки модуля', error); }
  }

  function stopFeatures(running: Map<string, RunningFeature>) {
    for (const id of running.keys()) stopFeature(running, id);
  }

  function syncFeatures(running: Map<string, RunningFeature>, setupFor: (feature: Feature) => Feature['setupPage']) {
    for (const feature of features) {
      const state = settings?.features[feature.id];
      const setup = setupFor(feature);
      if (!state?.enabled || !setup) {
        stopFeature(running, feature.id);
        continue;
      }
      const values = JSON.stringify(state.values);
      if (running.get(feature.id)?.values === values) continue;
      stopFeature(running, feature.id);
      try {
        running.set(feature.id, { values, cleanup: setup(contextFor(feature)) });
      } catch (error) {
        console.error(`[Atlassian Tools CI] Модуль «${feature.title}» не запустился`, error);
      }
    }
  }

  function checkEditor() {
    if (!editorAdapter) return;
    const found = pageActive() ? editorAdapter.read() : null;
    if (found !== editor) {
      stopFeatures(runningEditor);
      editor = found;
    }
  }

  function updateEditor() {
    checkEditor();
    syncEditorFeatures();
  }

  function syncEditorFeatures() {
    syncFeatures(runningEditor, (feature) => {
      const current = editor;
      if (!current || !feature.setupEditor) return;
      return (ctx) => feature.setupEditor!({ ...ctx, editor: current });
    });
  }

  // --- Меню ---
  function actionAvailable(feature: Feature, action: MenuAction): boolean {
    const state = settings?.features[feature.id];
    const mode: PageMode = editor ? 'editor' : 'view';
    if (!pageActive() || !state?.enabled) return false;
    if (action.mode !== 'any' && action.mode !== mode) return false;
    try {
      return action.visible?.(state.values, settings!.site) ?? true;
    } catch (error) {
      console.error(`[Atlassian Tools CI] Ошибка доступности «${feature.title}: ${action.title}»`, error);
      return false;
    }
  }

  function renderMenu() {
    menu.replaceChildren();
    checkEditor();
    let count = 0;
    for (const feature of enabledFeatures()) {
      const actions = (feature.actions ?? []).filter((action) => actionAvailable(feature, action));
      if (!actions.length) continue;
      if (actions.length > 1) {
        const title = document.createElement('div');
        title.className = 'menu-title';
        title.textContent = feature.title;
        menu.append(title);
      }
      for (const action of actions) {
        count++;
        const item = menuItem(action.title, async (event) => {
            if (disposed || (action.requiresTrustedClick && !event.isTrusted)) return;
            try {
              checkEditor();
              if (!actionAvailable(feature, action)) {
                notify('Это действие сейчас недоступно. Откройте меню заново.');
                return;
              }
              await action.run(contextFor(feature));
            } catch (error) {
              console.error(`[Atlassian Tools CI] ${action.title}`, error);
              notify(`Ошибка: ${error instanceof Error ? error.message : String(error)}`, 'error');
            }
          });
        if (action.description) {
          const row = document.createElement('div');
          row.className = 'menu-row';
          const info = document.createElement('button');
          info.type = 'button';
          info.className = 'menu-info';
          info.textContent = 'ⓘ';
          info.setAttribute('aria-label', `О функции «${action.title}»`);
          info.setAttribute('aria-expanded', 'false');
          const help = document.createElement('div');
          help.className = 'menu-help';
          help.id = `help-${feature.id}-${action.id}`;
          help.setAttribute('role', 'tooltip');
          help.hidden = true;
          help.textContent = action.description;
          info.setAttribute('aria-controls', help.id);
          info.setAttribute('aria-describedby', help.id);
          info.addEventListener('click', () => {
            help.hidden = !help.hidden;
            info.setAttribute('aria-expanded', String(!help.hidden));
          });
          info.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
              help.hidden = true;
              info.setAttribute('aria-expanded', 'false');
              event.stopPropagation();
            }
          });
          row.append(item, info, help);
          menu.append(row);
        } else menu.append(item);
      }
    }
    if (!count) {
      const empty = document.createElement('div');
      empty.className = 'menu-empty';
      empty.textContent = 'Для этой страницы действий пока нет';
      menu.append(empty);
    }
    const separator = document.createElement('div');
    separator.className = 'menu-separator';
    menu.append(separator, menuItem('Настройки…', () => postBridge({ type: 'open-options' })));
  }

  function menuItem(title: string, run: (event: MouseEvent) => void): HTMLElement {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menu-item';
    item.textContent = title;
    // preventDefault на mousedown сохраняет фокус и выделение в редакторе.
    // Пункты пересоздаются при открытии меню: их обработчики живут вместе с узлами.
    item.addEventListener('mousedown', (event) => event.preventDefault());
    item.addEventListener('click', (event) => {
      menu.hidden = true;
      run(event);
    });
    return item;
  }

  button.addEventListener('mousedown', (event) => event.preventDefault(), events);
  button.addEventListener('click', () => {
    if (menu.hidden) renderMenu();
    menu.hidden = !menu.hidden;
  }, events);
  document.addEventListener('mousedown', (event) => {
    if (event.target !== host) menu.hidden = true;
  }, events);

  // При удалении адреса останавливаем UI, но сохраняем мост для повторного включения.
  function suspend() {
    pageController.abort();
    pageController = new AbortController();
    stopFeatures(runningPage);
    stopFeatures(runningEditor);
    stopEditorWatch?.();
    stopEditorWatch = undefined;
    editor = null;
    stopTheme?.();
    stopTheme = undefined;
    clearTimeout(toastTimer);
    notifications.replaceChildren();
    toast = null;
    menu.hidden = true;
    menu.replaceChildren();
    host.remove();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    suspend();
    unsubscribe();
    controller.abort();
    delete runningApps[platform];
  }

  // При помещении в back/forward cache браузер сам приостанавливает страницу.
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) dispose();
  }, events);

  // При смене маршрута не оставляем открытым меню предыдущей страницы.
  const onNavigation = () => {
    menu.hidden = true;
    if (!pageActive()) suspend();
  };
  if (window.navigation) window.navigation.addEventListener('currententrychange', onNavigation, events);
  else window.addEventListener('popstate', onNavigation, events);

  // --- Запуск ---
  const unsubscribe = onBridge((message) => {
    if (message.type === 'extension-reloaded') {
      notify('Расширение Atlassian Tools CI было обновлено. Перезагрузите страницу.', 'error');
      return;
    }
    if (message.type === 'suspend') {
      settings = null;
      suspend();
      return;
    }
    if (message.type !== 'settings' || message.settings.site.platform !== platform) return;
    if (settings && settings.site.base !== message.settings.site.base) suspend();
    settings = message.settings;
    if (!pageActive() || !isPage()) {
      suspend();
      return;
    }
    if (!host.isConnected) {
      stopTheme = watchTheme(host, platform);
      document.documentElement.append(host);
      stopEditorWatch = editorAdapter?.watch(updateEditor);
    }
    syncFeatures(runningPage, (feature) => feature.setupPage);
    if (document.hidden) syncEditorFeatures();
    else updateEditor();
    if (!menu.hidden) renderMenu();
  });
  postBridge({ type: 'get-settings' });
  return dispose;
}
