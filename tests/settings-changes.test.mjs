import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

function fixture() {
  let receive, fail = false;
  const revoked = [];
  let settings = { enabled: true, hosts: [], features: { panel: { enabled: true, values: { key: 'Alt+KeyZ' } } } };
  const chrome = {
    runtime: { id: 'test', getURL: (file) => 'chrome-extension://test/' + file,
      onMessage: { addListener: (handler) => { receive = handler; } } },
    storage: { local: {
      get: async () => ({ settings: structuredClone(settings) }),
      set: async (data) => {
        await new Promise(setImmediate);
        if (fail) { fail = false; throw Error('write failed'); }
        settings = structuredClone(data.settings);
      },
    } },
    permissions: { remove: async ({ origins }) => revoked.push(...origins) },
  };
  loadTs('src/core/settings-changes.ts', { globals: { chrome, console: { error() {} } } }).setupSettingsChanges();
  function write(change, url = chrome.runtime.getURL('options.html#tab-modules-confluence')) {
    return new Promise((resolve) => receive({ type: 'settings-change', change }, { id: 'test', url }, (result) => resolve(result.ok)));
  }
  return { write, revoked, failOnce: () => { fail = true; }, get settings() { return settings; } };
}

test('параллельные изменения из popup и options сохраняют остальные поля и состояние модуля', async () => {
  const f = fixture();
  const color = { kind: 'field', id: 'panel', key: 'color', value: '#112233' };
  const results = await Promise.all([
    f.write(color), f.write({ kind: 'enabled', enabled: false }, 'chrome-extension://test/popup.html'),
    f.write({ kind: 'feature', id: 'panel', enabled: false }),
  ]);
  assert.deepEqual(results, [true, true, true]);
  assert.equal(f.settings.enabled, false);
  assert.deepEqual(f.settings.features.panel, { enabled: false, values: { key: 'Alt+KeyZ', color: '#112233' } });
  await f.write({ ...color, value: null });
  assert.deepEqual(f.settings.features.panel.values, { key: 'Alt+KeyZ' });
  await f.write({ kind: 'reset', id: 'panel' });
  assert.deepEqual(f.settings.features.panel, { enabled: false, values: {} });
});

test('очередь переживает ошибку, отказ в доступе и отзыв последнего порта', async () => {
  const f = fixture();
  const first = { kind: 'add-host', platform: 'confluence', host: 'https://example.org:8095' };
  const other = { ...first, host: 'https://example.org:8096' };
  assert.equal(await f.write(first, 'https://example.org'), false);
  assert.equal(await f.write({ kind: 'reset', id: '__proto__' }), false);
  f.failOnce();
  assert.deepEqual(await Promise.all([f.write(first), f.write(other)]), [false, true]);
  assert.deepEqual(f.settings.services.confluence.hosts, [other.host]);
  await f.write(first);
  await f.write({ ...first, kind: 'remove-host' });
  assert.equal(f.revoked.length, 0);
  await f.write({ ...other, kind: 'remove-host' });
  assert.deepEqual(f.revoked, ['https://example.org/*']);
});

test('пауза и адреса каждого сервиса сохраняются независимо, разрешение на общий домен сохраняется', async () => {
  const f = fixture();
  const host = { kind: 'add-host', platform: 'confluence', host: 'https://example.org/confluence' };
  const jira = { ...host, platform: 'jira', host: 'https://example.org/jira' };
  await f.write(host);
  await f.write(jira);
  assert.equal(await f.write({ ...jira, host: host.host }), false);
  await f.write({ kind: 'service', platform: 'jira', enabled: false });
  assert.equal(f.settings.schemaVersion, 2);
  assert.equal(f.settings.hosts, undefined);
  assert.equal(f.settings.services.confluence.enabled, true);
  assert.equal(f.settings.services.jira.enabled, false);
  await f.write({ ...host, kind: 'remove-host' });
  assert.equal(f.revoked.length, 0);
  assert.deepEqual(f.settings.services.jira.hosts, [jira.host]);
});
