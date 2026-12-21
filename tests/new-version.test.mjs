import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOMParser } from 'linkedom';
import { loadTs } from './load-ts.mjs';

const { planDraft, jiraIssueKey } = loadTs('src/features/confluence/new-version/draft.ts');
const page = (id, title) => ({ id, title });

test('следующая версия выбирается по числовым частям и учитывает существующие draft', () => {
  const latest = page('3', 'draft [v2.10] Спецификация');
  const result = planDraft([page('1', '[v1.99] Спецификация'), page('2', '[v2.9] Спецификация'), latest,
    page('4', 'Заметки к [v9.0]')]);
  assert.equal(result.source, latest);
  assert.equal(result.title, 'draft [v2.11] Спецификация');
  assert.throws(() => planDraft([page('4', 'Заметки')]), /Нет дочерних страниц/);
});

test('ключ Jira можно пропустить, регистр букв приводится к верхнему', () => {
  assert.equal(jiraIssueKey('  '), '');
  assert.equal(jiraIssueKey(' plat-19699 '), 'PLAT-19699');
  for (const value of ['PLAT', 'key = PLAT-1234', 'https://jira.example.org/browse/PLAT-1234', '<PLAT>-1234']) {
    assert.equal(jiraIssueKey(value), null);
  }
});

test('REST-клиент читает все страницы списка и проверяет ограничения исходника перед копированием', async () => {
  const paths = [];
  const { createClient } = loadTs('src/platforms/confluence/api.ts', { globals: {
    location: { origin: 'https://example.org' }, AbortSignal,
    async fetch(url) {
      paths.push(url.pathname);
      const start = Number(url.searchParams.get('start'));
      const data = url.pathname.endsWith('/read') ? { restrictions: { user: { size: 1 }, group: { size: 0 } } }
        : { start, results: [{ id: String(start + 1) }], _links: start === 0 ? { next: '/next' } : {} };
      return { ok: true, json: async () => data };
    },
  } });
  const api = createClient('/wiki');
  assert.equal((await api.list('5/child/page')).length, 2);
  assert.deepEqual(paths, ['/wiki/rest/api/content/5/child/page', '/wiki/rest/api/content/5/child/page']);
  await assert.rejects(api.verifySourceAccess('1'), /Просмотр исходной страницы ограничен/);
});

function transferFixture() {
  const origin = 'https://example.org';
  const base = '/wiki/rest/api/content/';
  const source = { id: '2', title: '[v2.1] Пример' };
  const draft = { id: '3', title: '' };
  const xml = '<h2>Задачи</h2><table><tr><th>SA Task</th><th>Story</th><th>Ответственный аналитик</th><th>Описание</th></tr>' +
    '<tr><td /><td /><td /><td /></tr></table>';
  const state = {
    created: 0, prompts: 0, confirmed: true, restricted: false, conflict: false, failed: 'two.txt',
    files: ['one.txt', 'two.txt', 'three.txt'], uploaded: [], attempts: [], opened: [], checks: 0,
    parallel: 0, peak: 0, body: '', draft, progress: [],
  };
  const json = (data) => Response.json(data);
  async function fetch(url, options) {
    assert.equal(url.origin, origin);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'error');
    if (url.pathname.startsWith('/wiki/download/')) return new Response('file');
    assert.ok(url.pathname.startsWith(base));
    const path = url.pathname.slice(base.length);
    if (path === '1') return json({ space: { key: 'SPC' } });
    if (path === '1/child/page') return json({ results: state.created ? [source, draft] : [source] });
    if (path === '2/restriction/byOperation/read') {
      state.checks++;
      return json({ restrictions: { user: { size: state.restricted ? 1 : 0 }, group: { size: 0 } } });
    }
    if (path === '2') return json({ body: { storage: { value: xml } } });
    if (path === '' && options.method === 'POST') {
      const data = JSON.parse(options.body);
      state.created++;
      state.body = data.body.storage.value;
      draft.title = data.title;
      return json(draft);
    }
    if (path === '3' && options.method === 'PUT') {
      const data = JSON.parse(options.body);
      assert.equal(data.version.number, 2);
      assert.equal(data.body.storage.value, state.body);
      if (state.conflict) return new Response(null, { status: 409 });
      draft.title = data.title;
      return json(draft);
    }
    if (path === '3') return json({ ...draft, ancestors: [{ id: '1' }], version: { number: 1 }, body: { storage: { value: state.body } } });
    if (path === '3/child/attachment' && options.method === 'POST') {
      const name = options.body.get('file').name;
      state.attempts.push(name);
      state.parallel++;
      state.peak = Math.max(state.peak, state.parallel);
      await new Promise(setImmediate);
      state.parallel--;
      if (name === state.failed) return new Response(null, { status: 500 });
      state.uploaded.push(name);
      return json({});
    }
    if (path === '2/child/attachment' || path === '3/child/attachment') {
      const files = path.startsWith('2/') ? state.files : state.uploaded;
      return json({ results: files.map((title) => ({ title, _links: { download: '/download/' + title } })) });
    }
    throw Error('Unexpected request: ' + path);
  }
  function run() {
    // Новый экземпляр имитирует перезагрузку вкладки между попытками.
    const feature = loadTs('src/features/confluence/new-version/index.ts', { globals: {
      DOMParser, fetch, FormData, AbortSignal, console: { error() {} },
      location: { origin, assign: (url) => state.opened.push(url) },
      document: { querySelector: (selector) => ({ content: selector.includes('context-path') ? '/wiki' : '1' }) },
      window: { prompt: () => { state.prompts++; return 'ABC-1'; }, confirm: () => state.confirmed },
      setTimeout: (callback) => callback(),
    } }).default;
    return feature.actions[0].run({
      root: { host: { isConnected: true } },
      showProgress(message) {
        const progress = { messages: [message], closed: false };
        state.progress.push(progress);
        return {
          update: (text) => progress.messages.push(text),
          close: () => { progress.closed = true; },
        };
      },
      notify(_, kind) {
        if (kind === 'success') assert.equal(state.progress.at(-1).closed, true);
      },
    });
  }
  return { state, run };
}

test('повтор после обрыва завершает ту же страницу, пропускает готовые файлы и ждёт активные загрузки', async () => {
  const { state, run } = transferFixture();
  await assert.rejects(run(), /two.txt/);
  assert.equal(state.parallel, 0);
  assert.equal(state.peak, 2);
  assert.equal(state.opened.length, 0);
  assert.match(state.draft.title, /^Копирование CTCI/);
  assert.equal(state.progress[0].closed, true);
  assert.ok(state.progress[0].messages.includes('Переносим вложения… 0 из 3'));
  const alreadyUploaded = state.uploaded.length;
  state.failed = '';
  await run();
  assert.equal(state.created, 1);
  assert.equal(state.prompts, 2);
  assert.equal(state.checks, 2);
  assert.equal(state.draft.title, 'draft [v2.2] Пример');
  assert.deepEqual(state.opened, ['https://example.org/wiki/pages/viewpage.action?pageId=3']);
  assert.deepEqual(state.uploaded.sort(), state.files.slice().sort());
  assert.equal(state.attempts.length, 4);
  const resumed = state.progress[1];
  assert.equal(resumed.closed, true);
  assert.equal(resumed.messages.find((message) => message.startsWith('Переносим')), `Переносим вложения… ${alreadyUploaded} из 3`);
  assert.ok(resumed.messages.includes('Переносим вложения… 3 из 3'));
  assert.equal(resumed.messages.at(-1), 'Сохраняем окончательное название…');
});

test('отмена, новые ограничения и изменение числа файлов блокируют возобновление', async () => {
  const { state, run } = transferFixture();
  await assert.rejects(run(), /two.txt/);
  const attempts = state.attempts.length;
  state.confirmed = false;
  await run();
  assert.equal(state.progress[1].closed, true);
  state.confirmed = true;
  state.restricted = true;
  await assert.rejects(run(), /ограничен/);
  state.restricted = false;
  state.files.pop();
  await assert.rejects(run(), /незавершённая/);
  assert.equal(state.attempts.length, attempts);
  assert.equal(state.created, 1);
  assert.equal(state.opened.length, 0);
});

test('конфликт финального сохранения сохраняет временную страницу и уже перенесённые файлы', async () => {
  const { state, run } = transferFixture();
  state.failed = '';
  state.conflict = true;
  await assert.rejects(run(), /одновременно/);
  assert.equal(state.opened.length, 0);
  state.conflict = false;
  await run();
  assert.equal(state.created, 1);
  assert.equal(state.attempts.length, 3);
  assert.equal(state.opened.length, 1);
});

test('версия без вложений сразу получает окончательное название', async () => {
  const { state, run } = transferFixture();
  state.files = [];
  await run();
  assert.equal(state.draft.title, 'draft [v2.2] Пример');
  assert.equal(state.peak, 0);
  assert.equal(state.opened.length, 1);
});
