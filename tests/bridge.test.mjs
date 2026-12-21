import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

const origin = 'https://example.org:8095';
const allowed = { enabled: true, hosts: [origin, 'https://other.example.org'], features: {} };
const denied = { ...allowed, hosts: ['https://example.org:8096'] };
const flush = () => new Promise(setImmediate);

function bridge(initial) {
  const window = new EventTarget();
  window.location = { origin };
  window.top = window;
  const messages = [], commands = [];
  let receive, changed;
  const chrome = { runtime: { id: 'test', sendMessage: async (message) => commands.push(message) } };
  loadTs('src/entrypoints/bridge.ts', { globals: { window, chrome }, imports: {
    '#imports': { defineUnlistedScript: (fn) => fn() },
    '../core/bridge': {
      onBridge(fn) { receive = fn; return () => {}; },
      postBridge: (message) => messages.push(message),
    },
    '../core/storage': {
      loadSettings: async () => initial,
      onSettingsChanged(fn) { changed = fn; return () => {}; },
    },
  } });
  return { messages, commands, receive, changed };
}

test('изолированный скрипт проверяет порт до отправки настроек и открытия options', async () => {
  const b = bridge(denied);
  b.receive({ type: 'get-settings' });
  b.receive({ type: 'open-options' });
  await flush();
  assert.equal(b.messages.length, 0);
  assert.equal(b.commands.length, 0);
  b.changed(allowed);
  assert.deepEqual([...b.messages[0].settings.hosts], [origin]);
  b.changed(denied);
  assert.deepEqual({ ...b.messages[1] }, { type: 'suspend' });
  b.changed({ ...allowed, enabled: false });
  assert.equal(b.messages.length, 2);
  b.changed(allowed);
  assert.equal(b.messages[2].type, 'settings');
});

test('устаревшее чтение не возвращает доступ после удаления хоста', async () => {
  const b = bridge(allowed);
  b.changed(denied);
  await flush();
  assert.equal(b.messages.length, 0);
});
