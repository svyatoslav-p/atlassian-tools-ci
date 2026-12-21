import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

const origin = 'https://example.org:8095';
const jiraBase = origin + '/jira';
const makeSettings = (confluence, jira = []) => ({
  enabled: true, services: {
    confluence: { enabled: true, hosts: confluence },
    jira: { enabled: true, hosts: jira },
  },
  features: { conf: { enabled: true }, issue: { enabled: true } },
});
const flush = () => new Promise(setImmediate);

function bridge(initial) {
  const window = new EventTarget();
  window.location = { href: origin + '/wiki/view' };
  window.top = window;
  window.navigation = new EventTarget();
  const messages = [], commands = [];
  let receive, changed;
  const chrome = { runtime: {
    id: 'test',
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage: async (message) => { commands.push(message); return { ok: true }; },
  } };
  loadTs('src/entrypoints/bridge.ts', { globals: { window, chrome }, imports: {
    '#imports': { defineUnlistedScript: (fn) => fn() },
    '../core/definitions': { definitions: [{ id: 'conf', platform: 'confluence' }, { id: 'issue', platform: 'jira' }] },
    '../core/bridge': {
      onBridge(fn) { receive = fn; return () => {}; },
      postBridge: (message) => messages.push(message),
    },
    '../core/storage': {
      loadSettings: async () => initial,
      onSettingsChanged(fn) { changed = fn; return () => {}; },
    },
  } });
  return { messages, commands, receive, changed, window };
}

test('мост проверяет порт до инъекции и передаёт только данные выбранного продукта', async () => {
  const b = bridge(makeSettings(['https://example.org:8096']));
  b.receive({ type: 'open-options' });
  await flush();
  assert.equal(b.commands.length, 0);
  assert.equal(b.messages.length, 0);
  b.changed(makeSettings([origin], [jiraBase]));
  await flush();
  assert.equal(b.commands[0].inject, true);
  assert.equal(b.commands[0].platform, 'confluence');
  assert.deepEqual(Object.keys(b.messages[0].settings.features), ['conf']);
  b.window.location.href = jiraBase + '/browse/PROJ-1';
  b.window.navigation.dispatchEvent(new Event('currententrychange'));
  await flush();
  assert.equal(b.messages[1].type, 'suspend');
  assert.equal(b.commands[1].platform, 'jira');
  assert.deepEqual(Object.keys(b.messages[2].settings.features), ['issue']);
  b.changed({ ...makeSettings([origin], [jiraBase]), enabled: false });
  await flush();
  assert.equal(b.messages[3].type, 'suspend');
});

test('устаревшее чтение не возвращает доступ после удаления хоста', async () => {
  const b = bridge(makeSettings([origin]));
  b.changed(makeSettings([]));
  await flush();
  assert.equal(b.commands.length, 0);
  assert.equal(b.messages.length, 0);
});
