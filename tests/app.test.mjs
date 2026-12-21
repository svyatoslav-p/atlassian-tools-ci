import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

function fixture() {
  class Element extends EventTarget {
    style = {}; children = []; isConnected = false;
    append(...nodes) { for (const node of nodes) { this.children.push(node); node.isConnected = true; } }
    prepend(node) { this.children.unshift(node); node.isConnected = true; }
    attachShadow() { this.shadowRoot = new Element(); return this.shadowRoot; }
    remove() { this.isConnected = false; }
    setAttribute() {}
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  }
  const document = new EventTarget();
  document.documentElement = new Element(); document.createElement = () => new Element();
  document.querySelector = () => ({});
  const window = new EventTarget(); window.top = window;
  window.tinymce = { activeEditor: { initialized: true, getDoc: () => ({}) } };
  let receive;
  const count = { starts: { panel: 0, other: 0 }, stops: { panel: 0, other: 0 },
    intervals: 0, cleared: 0, themeStarted: 0, themeStopped: 0, unsubscribed: 0 };
  const features = ['panel', 'other'].map((id) => ({ id, title: id, setupEditor: () => {
    count.starts[id]++; return () => { count.stops[id]++; };
  } }));
  const origin = 'http://example.com:8095';
  const timeouts = new Map();
  let nextTimeout = 0;
  const globals = { window, document, setInterval: () => ++count.intervals,
    clearInterval: (id) => { if (id !== undefined) count.cleared++; } };
  const { confluenceEditor } = loadTs('src/platforms/confluence/context.ts', { globals });
  const { startApp: launch } = loadTs('src/core/app.ts', { globals: {
    ...globals,
    setTimeout: (callback) => {
      const id = ++nextTimeout;
      timeouts.set(id, callback);
      return id;
    },
    clearTimeout: (id) => timeouts.delete(id),
  }, imports: {
    './bridge': { onBridge: (callback) => { receive = callback; return () => { count.unsubscribed++; }; }, postBridge() {} },
    './theme': { THEME_CSS: '', watchTheme: () => {
      count.themeStarted++; return () => { count.themeStopped++; };
    } },
  } });
  window.location = { href: origin + '/pages/1' };
  const startApp = () => launch({ platform: 'confluence', features, isPage: () => true, editor: confluenceEditor });
  const dispose = startApp();
  const send = (changes = {}) => {
    const settings = { site: { platform: 'confluence', base: origin }, features: {
      panel: { enabled: true, values: { color: '#008000' } },
      other: { enabled: true, values: { text: 'unchanged' } },
    }, ...changes };
    if (changes.enabled === false || changes.hosts?.length === 0) receive({ type: 'suspend' });
    else {
      if (changes.hosts) settings.site = { platform: 'confluence', base: changes.hosts[0] };
      receive({ type: 'settings', settings });
    }
    return settings;
  };
  const root = document.documentElement;
  const openMenu = () => {
    const host = root.children.at(-1);
    const launcher = host.shadowRoot.children[1];
    const [menu, button] = launcher.children;
    menu.hidden = true;
    button.dispatchEvent(new Event('click'));
    return menu;
  };
  return { startApp, dispose, send, receive, count, window, document, origin, features, openMenu, timeouts };
}

test('приложение проверяет точный origin и не пересоздаёт модули при изменении адресов', () => {
  const f = fixture();
  try {
    f.send({ hosts: ['http://example.com:8096'] });
    assert.equal(f.count.starts.panel, 0); assert.equal(f.count.themeStarted, 0);
    f.send();
    f.send({ hosts: [f.origin, 'https://another.com'] });
    assert.equal(f.count.starts.panel, 1); assert.equal(f.count.stops.panel, 0);
    assert.equal(f.count.starts.other, 1); assert.equal(f.count.intervals, 1);
  } finally { f.dispose(); }
});

test('изменение и отключение одного модуля не перезапускает другой', () => {
  const f = fixture();
  try {
    const state = f.send();
    state.features.panel.values.color = '#ff0000';
    f.send(state);
    assert.equal(f.count.starts.panel, 2); assert.equal(f.count.stops.panel, 1);
    assert.equal(f.count.starts.other, 1); assert.equal(f.count.stops.other, 0);
    state.features.panel.enabled = false;
    f.send(state);
    assert.equal(f.count.starts.panel, 2); assert.equal(f.count.stops.panel, 2);
    assert.equal(f.count.starts.other, 1); assert.equal(f.count.stops.other, 0);
    state.features.panel.enabled = true;
    f.send(state);
    assert.equal(f.count.starts.panel, 3); assert.equal(f.count.starts.other, 1);
  } finally { f.dispose(); }
});

test('замена редактора пересоздаёт модули, идентичные настройки не делают лишнего запуска', () => {
  const f = fixture();
  try {
    f.send();
    f.window.tinymce.activeEditor = { initialized: true, getDoc: () => ({}) };
    f.send();
    assert.equal(f.count.starts.panel, 2); assert.equal(f.count.stops.panel, 1);
    assert.equal(f.count.starts.other, 2); assert.equal(f.count.stops.other, 1);
    f.send();
    assert.equal(f.count.starts.panel, 2); assert.equal(f.count.starts.other, 2);
  } finally { f.dispose(); }
});

test('удаление адреса останавливает UI и тему, повторное добавление возобновляет их', () => {
  const f = fixture();
  try {
    f.send();
    f.send({ hosts: [] });
    assert.equal(f.count.stops.panel, 1); assert.equal(f.count.stops.other, 1);
    assert.equal(f.count.themeStopped, 1); assert.equal(f.count.cleared, 1);
    assert.equal(f.document.documentElement.children[0].isConnected, false);
    assert.equal(f.count.unsubscribed, 0);
    f.send();
    assert.equal(f.count.starts.panel, 2); assert.equal(f.count.starts.other, 2);
    assert.equal(f.count.themeStarted, 2); assert.equal(f.count.intervals, 2);
  } finally { f.dispose(); }
});

test('dispose снимает все ресурсы и допускает чистый повторный запуск', () => {
  const f = fixture();
  f.send();
  assert.equal(f.startApp(), undefined);
  f.dispose(); f.dispose();
  assert.equal(f.count.stops.panel, 1); assert.equal(f.count.stops.other, 1);
  assert.equal(f.count.themeStopped, 1); assert.equal(f.count.cleared, 1);
  assert.equal(f.count.unsubscribed, 1); assert.equal(f.window.__ctciApps.confluence, undefined);
  const disposeAgain = f.startApp();
  f.send();
  assert.equal(f.count.starts.panel, 2); assert.equal(f.count.starts.other, 2);
  disposeAgain();
});

test('pagehide освобождает приложение, но сохраняет его для back/forward cache', () => {
  const f = fixture();
  f.send();
  const cached = new Event('pagehide'); Object.assign(cached, { persisted: true });
  f.window.dispatchEvent(cached);
  assert.equal(f.count.unsubscribed, 0); assert.equal(f.count.stops.panel, 0);
  f.window.dispatchEvent(new Event('pagehide'));
  assert.equal(f.count.unsubscribed, 1); assert.equal(f.count.stops.panel, 1);
});

test('ошибка visible скрывает только повреждённое действие, остальные и настройки доступны', () => {
  const f = fixture();
  let runs = 0;
  f.features[0].actions = [
    { id: 'broken', title: 'Broken', mode: 'any', visible() { throw Error('broken visible'); }, run() {} },
    { id: 'valid', title: 'Valid', mode: 'any', run() { runs++; } },
  ];
  try {
    f.send();
    const menu = f.openMenu();
    assert.equal(menu.children.some((item) => item.textContent === 'Broken'), false);
    assert.equal(menu.children.at(-1).textContent, 'Настройки…');
    menu.children.find((item) => item.textContent === 'Valid').dispatchEvent(new Event('click'));
    assert.equal(runs, 1);
  } finally { f.dispose(); }
});

test('команда из открытого меню перепроверяет модуль, режим страницы и visible перед запуском', () => {
  for (const change of ['disabled', 'editor-closed', 'hidden', 'host-removed', 'disposed']) {
    const f = fixture();
    let runs = 0;
    f.features[0].actions = [{ id: 'edit', title: 'Edit', mode: 'editor',
      visible: (values) => values.color !== 'hidden', run() { runs++; } }];
    try {
      const state = f.send();
      const item = f.openMenu().children.find((node) => node.textContent === 'Edit');
      if (change === 'disabled') { state.features.panel.enabled = false; f.send(state); }
      if (change === 'editor-closed') f.window.tinymce.activeEditor = null;
      if (change === 'hidden') { state.features.panel.values.color = 'hidden'; f.send(state); }
      if (change === 'host-removed') f.send({ hosts: [] });
      if (change === 'disposed') f.dispose();
      const starts = f.count.starts.panel;
      item.dispatchEvent(new Event('click'));
      assert.equal(runs, 0, change);
      assert.equal(f.count.starts.panel, starts, change);
    } finally { f.dispose(); }
  }
});

test('справка пункта меню открывается отдельно и не запускает действие', () => {
  const f = fixture(); let runs = 0;
  f.features[0].actions = [{ id: 'history', title: 'History', description: 'Help text', mode: 'any', run() { runs++; } }];
  try {
    f.send();
    const menu = f.openMenu();
    const row = menu.children.find((node) => node.className === 'menu-row');
    const help = row.children.find((node) => node.className === 'menu-help');
    const info = row.children[1];
    assert.equal(help.hidden, true);
    info.dispatchEvent(new Event('click'));
    assert.equal(help.hidden, false); assert.equal(runs, 0); assert.equal(menu.hidden, false);
    info.dispatchEvent(new Event('click'));
    assert.equal(help.hidden, true);
    row.children[0].dispatchEvent(new Event('click'));
    assert.equal(runs, 1); assert.equal(menu.hidden, true);
  } finally { f.dispose(); }
});

test('общая пауза убирает UI и модули, возобновление сохраняет их настройки', () => {
  const f = fixture();
  try {
    const state = f.send();
    state.enabled = false; f.send(state);
    assert.equal(f.count.stops.panel, 1); assert.equal(f.count.stops.other, 1);
    assert.equal(f.count.themeStopped, 1);
    assert.equal(f.document.documentElement.children[0].isConnected, false);
    assert.equal(f.count.unsubscribed, 0);
    state.features.other.enabled = false;
    state.enabled = true; f.send(state);
    assert.equal(f.count.starts.panel, 2); assert.equal(f.count.starts.other, 1);
    assert.equal(state.features.panel.values.color, '#008000');
  } finally { f.dispose(); }
});

test('наблюдатель темы отключается явной функцией очистки', () => {
  let callback, connected = false, disconnects = 0, current = 'dark';
  class Observer {
    constructor(handler) { callback = handler; }
    observe() { connected = true; }
    disconnect() { connected = false; disconnects++; }
  }
  const { watchTheme } = loadTs('src/core/theme.ts', { globals: {
    MutationObserver: Observer, window: { matchMedia: () => new EventTarget() }, document: { documentElement: { getAttribute: () => current } },
  } });
  const host = { setAttribute: (_, value) => { host.theme = value; } };
  const stop = watchTheme(host);
  assert.equal(host.theme, 'dark'); assert.equal(connected, true);
  current = 'light'; callback(); assert.equal(host.theme, 'light');
  stop(); assert.equal(connected, false); assert.equal(disconnects, 1);
});

test('скрытая вкладка приостанавливает опрос и при показе сразу подхватывает новый редактор', () => {
  const f = fixture();
  const hide = (hidden) => {
    f.document.hidden = hidden;
    f.document.dispatchEvent(new Event('visibilitychange'));
  };
  try {
    f.send();
    hide(true);
    assert.equal(f.count.cleared, 1);
    f.window.tinymce.activeEditor = { initialized: true, getDoc: () => ({}) };
    f.send();
    assert.equal(f.count.intervals, 1);
    hide(false);
    assert.equal(f.count.intervals, 2);
    assert.equal(f.count.starts.panel, 2);
    assert.equal(f.count.stops.panel, 1);
    f.send({ enabled: false });
    hide(true);
    hide(false);
    assert.equal(f.count.intervals, 2);
  } finally { f.dispose(); }
});

test('сигнал приостановки без настроек отключает приложение до следующего разрешения', () => {
  const f = fixture();
  try {
    f.send();
    f.receive({ type: 'suspend' });
    assert.equal(f.count.stops.panel, 1);
    assert.equal(f.count.cleared, 1);
    assert.equal(f.document.documentElement.children[0].isConnected, false);
    f.send();
    assert.equal(f.count.starts.panel, 2);
    assert.equal(f.count.intervals, 2);
  } finally { f.dispose(); }
});

test('индикатор долгой операции остаётся после истечения обычного уведомления и закрывается явно', () => {
  const f = fixture();
  let context;
  f.features[0].actions = [{ id: 'create', title: 'Создать версию', mode: 'any', run(ctx) { context = ctx; } }];
  try {
    f.send();
    f.openMenu().children[0].dispatchEvent(new Event('click'));
    const progress = context.showProgress('Ищем исходную версию…');
    const notifications = context.root.children[2];
    const status = notifications.children[0];
    assert.equal(f.timeouts.size, 0);
    context.notify('Обычное уведомление');
    const expire = [...f.timeouts.values()][0];
    expire();
    progress.update('Переносим вложения… 1 из 2');
    assert.equal(notifications.children[0], status);
    assert.equal(status.textContent, 'Переносим вложения… 1 из 2');
    assert.equal(status.isConnected, true);
    progress.close();
    assert.equal(status.isConnected, false);
  } finally { f.dispose(); }
});
