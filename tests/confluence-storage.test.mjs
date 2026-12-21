import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOMParser } from 'linkedom';
import { loadTs } from './load-ts.mjs';

const origin = 'https://example.org';
const globals = { DOMParser, location: { origin, href: origin + '/wiki/' } };
const { updateHistory } = loadTs('src/features/confluence/change-history/tables.ts', { globals });
const { fillTasks } = loadTs('src/features/confluence/new-version/draft.ts', { globals });
const { parseStorage } = loadTs('src/platforms/confluence/storage-format.ts', { globals });
const page = { id: '123', title: '[v1.2] Пример', space: { key: 'SPC' }, url: origin + '/wiki/pages/viewpage.action?pageId=123' };
const headers = '<th>SA Task</th><th>Story</th><th>Ответственный аналитик</th><th>Описание</th>';
const taskCells = '<td>AAA-1</td><td>AAA-2</td><td><ac:link><ri:user ri:userkey="abc" /></ac:link></td><td>Текст</td>';
const tasks = '<h2> ЗАДАЧИ </h2><table><tbody><tr>' + headers + '</tr><tr>' + taskCells + '</tr></tbody></table>';
const code = '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[<!DOCTYPE html><table></table>]]></ac:plain-text-body></ac:structured-macro>';
const head = '<h2>История</h2><table class="wide"><thead><tr>' + headers + '<th>Версия</th></tr></thead>';
const history = (body = '') => head + '<tbody>' + body + '</tbody></table>';
const row = (label) => '<tr>' + taskCells + '<td>' + label + '</td></tr>';

test('после переименования остаётся одна запись с тем же ID, повторная запись не нужна', () => {
  const suffix = '<p>После истории &copy; &ndash; &nbsp;</p>';
  const parent = code + history() + suffix;
  const added = updateHistory(parent, tasks + code, page);
  assert.equal(added.content, code + history(row('<a href="' + page.url + '">[v1.2]</a>')) + suffix);
  const renamed = { ...page, title: '[v1.3] Новое имя' };
  const changed = updateHistory(added.content, tasks, renamed);
  assert.equal(changed.updated, true);
  assert.equal(changed.content, added.content.replace('[v1.2]', '[v1.3]'));
  assert.equal(updateHistory(changed.content, tasks, renamed).changed, false);
});

test('прежние ссылки Confluence распознаются по названию или идентификатору, дубли отклоняются', () => {
  const legacy = '<ac:link><ri:page ri:content-title="[v1.2] Пример" ri:space-key="SPC" /><ac:plain-text-link-body><![CDATA[[v1.2]]]></ac:plain-text-link-body></ac:link>';
  assert.equal(updateHistory(history(row(legacy)), tasks, page).changed, false);
  const refresh = updateHistory(history(row(legacy)), tasks.replace('AAA-1', 'AAA-3'), page);
  assert.ok(refresh.content.includes(page.url));
  assert.equal(updateHistory(refresh.content, tasks, { ...page, title: '[v2.0] Новый' }).updated, true);
  const old = legacy.replace('ri:content-title', 'ri:content-id="123" ri:content-title').replace('Пример', 'Старое');
  assert.equal(updateHistory(history(row(old)), tasks, page).content, history(row('<a href="' + page.url + '">[v1.2]</a>')));
  assert.throws(() => updateHistory(history(row(legacy) + row(old)), tasks, page), /дубликаты/);
});

test('сортировка сохраняет промежутки строк, макросы и порядок неизвестных версий', () => {
  const parent = history(row('A') + '\n' + row('[v1.10]') + '<!-- разрыв -->' + row('Б'));
  const added = row('<a href="' + page.url + '">[v1.2]</a>');
  const result = updateHistory(parent, tasks, page);
  assert.equal(result.content, history(added + '\n' + row('[v1.10]') + '<!-- разрыв -->' + row('A') + row('Б')));
  assert.equal(updateHistory(result.content, tasks, page).changed, false);
  assert.equal(updateHistory(head + '<tbody /></table>', tasks, page).content, history(added));
});

test('поиск учитывает ближайший заголовок, пустую настройку и неоднозначные таблицы', () => {
  const other = history().replace('История', 'Пример');
  assert.equal(updateHistory(other + history(), tasks, page).content.startsWith(other), true);
  assert.throws(() => updateHistory(other, tasks, page), /Найдено: 0/);
  assert.equal(updateHistory(other, tasks, page, { historyHeading: '' }).changed, true);
  assert.throws(() => updateHistory(history() + history(), tasks, page), /Найдено: 2/);
  assert.throws(() => updateHistory(history(), tasks.replace('<td>', '<td colspan="2">'), page), /объединения/);
});

test('заполнение черновика сохраняет CDATA, комментарии и параметры Jira, экранирует ключ пользователя', () => {
  const prefix = code + '<!-- <!ENTITY example "value"> -->';
  const macro = '<ac:structured-macro ac:name="jira"><ac:parameter ac:name="server">Jira</ac:parameter></ac:structured-macro>';
  const original = prefix + tasks.replace('AAA-1', macro).replace('<td>AAA-2</td>', '<td />');
  const filled = fillTasks(original, { task: '', story: 'B-3' }, 'a&b');
  assert.ok(filled.startsWith(prefix));
  assert.ok(filled.includes('ac:name="server">Jira</ac:parameter>'));
  assert.ok(filled.includes('ac:name="key">B-3</ac:parameter>'));
  assert.ok(filled.includes('ri:userkey="a&amp;b"'));
  assert.ok(!filled.includes('Текст'));
  assert.equal(parseStorage(filled).doc.querySelectorAll('td').length, 4);
  for (const invalid of ['<!DOCTYPE root>', '<!ENTITY example "value">']) {
    assert.throws(() => parseStorage(invalid + original), /Неподдерживаемая/);
  }
});
