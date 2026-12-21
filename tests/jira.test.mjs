import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { loadTs } from './load-ts.mjs';

const base = 'https://work.example.test:8443/jira';
const site = { platform: 'jira', base };
const { jiraPage } = loadTs('src/platforms/jira/context.ts');

test('задача определяется по адресу, выбранной карточке на доске и панели в результатах', () => {
  const relative = (suffix, doc) => jiraPage(new URL(base + suffix), base, doc);
  assert.equal(relative('/browse/ABC-123').key, 'ABC-123');
  assert.equal(relative('/secure/RapidBoard.jspa?selectedIssue=PROJ_2-7').key, 'PROJ_2-7');
  assert.equal(relative('/issues/?jql=project%20%3D%20ABC').kind, 'search');
  assert.equal(relative('/browse/ABC').kind, 'project');
  assert.equal(relative('/secure/RapidBoard.jspa?selectedIssue=https%3A%2F%2Fother.test').kind, 'board');
  assert.equal(relative('backup/browse/ABC-123').kind, 'other');
  const { document } = parseHTML('<div id="issue-content"><a id="key-val"> ABC-55 </a></div>');
  assert.equal(relative('/issues/', document).key, 'ABC-55');
});

test('Цель дня копирует обычный текст с дополнительными строками и сохраняет буфер без эпика', async () => {
  const { document } = parseHTML('<html><body></body></html>');
  const window = { location: { href: base + '/browse/PLAT2-24394' } };
  const writes = [], requests = [], notices = [];
  let responseStatus = 200;
  let epic = { name: 'СПП_ПРОД', summary: 'Полный заголовок эпика' };
  class ClipboardItem {
    constructor(types) { this.types = types; }
  }
  const navigator = { clipboard: { async write([item]) {
    const data = {};
    for (const [type, blob] of Object.entries(item.types)) data[type] = await (await blob).text();
    writes.push(data);
  } } };
  const { default: feature } = loadTs('src/features/jira/copy-issue/index.ts', { globals: {
    window, document, navigator, ClipboardItem, Blob, AbortSignal,
    fetch: async (url, options) => {
      requests.push([String(url), options.credentials, options.redirect]);
      return Response.json({ fields: { epic, summary: ' Пассажиры на борту.\nПриоритизация источников между ЕИР/LDM ' } }, { status: responseStatus });
    },
  } });
  const ctx = { site, root: { host: { isConnected: true } }, values: { descriptionSuffix: '' },
    notify(message, kind) { notices.push({ message, kind }); }, signal: new AbortController().signal };
  assert.equal(feature.title, 'Копировать в буфер цель дня');
  assert.deepEqual(Array.from(feature.actions, ({ title }) => title), [feature.title]);
  const [action] = feature.actions;
  assert.match(action.description, /вставки в таблицу с целями дня/);
  assert.equal(feature.setupPage, undefined);
  assert.deepEqual(Array.from(feature.settings, ({ type, label }) => ({ type, label })), [
    { type: 'textarea', label: 'Дополнить конец описания' },
  ]);
  await action.run(ctx);
  assert.deepEqual(requests[0], [
    base + '/rest/agile/1.0/issue/PLAT2-24394?fields=summary%2Cepic&updateHistory=false', 'same-origin', 'error',
  ]);
  const goal = '- 24394 СПП_ПРОД: Пассажиры на борту. Приоритизация источников между ЕИР/LDM';
  assert.deepEqual(writes, [{ 'text/plain': goal }]);
  ctx.values.descriptionSuffix = '   - Ознакомиться с БТ\n  - (при необходимости доуточнить БТ)\n\n  - Оценить объём задачи\n  - Приступить к выполнению задачи\n';
  await action.run(ctx);
  assert.deepEqual(writes[1], { 'text/plain': goal + '\n' + ctx.values.descriptionSuffix });
  epic = null;
  await action.run(ctx);
  assert.equal(writes.length, 2);
  assert.equal(notices.at(-1).kind, 'info');
  assert.match(notices.at(-1).message, /Epic Link/);
  responseStatus = 503;
  await assert.rejects(() => action.run(ctx), /HTTP 503/);
  assert.equal(writes.length, 2);
  window.location.href = base + '/issues/';
  assert.equal(action.visible(ctx.values, site), false);
});

test('для пустых настроек подставляется шаблон цели дня, сохранённый текст и пустое поле сохраняются', () => {
  const { default: definition } = loadTs('src/features/jira/copy-issue/definition.ts');
  const { normalizeFeatureStates } = loadTs('src/core/settings.ts');
  const readSuffix = (values) => normalizeFeatureStates({
    [definition.id]: { enabled: true, values },
  }, [definition])[definition.id].values.descriptionSuffix;
  assert.equal(readSuffix({}),
    '   - Ознакомиться с БТ\n   - При необходимости уточнить БТ\n   - Оценить объём задачи\n   - Приступить к выполнению задачи');
  assert.equal(readSuffix({ descriptionSuffix: 'Свой текст\n  с отступом' }), 'Свой текст\n  с отступом');
  assert.equal(readSuffix({ descriptionSuffix: '' }), '');
});
