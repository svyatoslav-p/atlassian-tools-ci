import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOMParser, parseHTML } from 'linkedom';
import { loadTs } from './load-ts.mjs';

const jira = 'https://work.example.test:8443/jira';
const confluence = 'https://wiki.example.test:8090/confluence';
const history = 'TEAM-88';
const sender = { url: jira + '/browse/' + history, tab: { id: 1 }, frameId: 0, documentId: 'document' };
const settings = { enabled: true, services: {
  jira: { enabled: true, hosts: [jira] }, confluence: { enabled: true, hosts: [confluence] },
} };
const href = (id) => confluence + '/pages/viewpage.action?pageId=' + id;
const title = '[v1.5] Описание API & <элемент>';
const uiTitle = '[v2.1] Требования к UI';
const taggedTitle = '[Согласовано] Описание интеграции';
const airportUiTitle = '[v.1.0] Представители авиакомпаний в аэропортах. Требования UI. Справочники ЕПП';
const tasks = '<h2>Задачи</h2><table><tbody><tr><th>Story</th><th>Описание</th></tr>' +
  '<tr><td>TEAM-88</td><td><p>Первый &amp; второй</p><p>Следующая строка<br />Продолжение</p></td></tr>' +
  '<tr><td>TEAM-90</td><td>Отдельное описание</td></tr><tr><td>TEAM-91</td><td> </td></tr></tbody></table>' +
  '<h2>История</h2><table><tr><th>Описание</th></tr><tr><td>Пропустить</td></tr></table>';

function fixture({ type = 'История', deny = false } = {}) {
  const requests = [];
  const pages = new Map([
    ['101', { title, value: tasks }], ['102', { title: uiTitle }],
    ['103', { title: 'Описание без начального тега [БТ]' }], ['104', { title: taggedTitle }],
    ['105', { title: airportUiTitle }], ['106', { title: '[] Пустой тег' }],
  ]);
  const mention = (url, name = 'Page') => ({
    application: { type: 'com.atlassian.confluence' }, relationship: 'mentioned in', object: { url, title: name },
  });
  const reader = loadTs('src/platforms/jira/story-description-source.ts', { globals: {
    AbortSignal,
    fetch: async (target, options) => {
      const url = new URL(target);
      requests.push(url.href);
      assert.equal(options.credentials, 'include');
      assert.equal(options.redirect, 'error');
      if (url.pathname === '/jira/rest/api/2/issue/' + history) {
        return Response.json({ fields: { issuetype: { name: type } } });
      }
      if (url.pathname === '/jira/rest/api/2/issue/' + history + '/remotelink') {
        return Response.json([
          mention(href('101')), mention(href('102').replace('viewpage.action', 'view.action'), uiTitle),
          mention(href('103')), mention(href('104'), taggedTitle), mention(href('105')), mention(href('106')),
          mention(href('101')),
          mention('https://wiki.example.test:8091/confluence/pages/viewpage.action?pageId=404'),
          mention('https://wiki.example.test:8090/admin'),
          { ...mention(href('606')), relationship: 'relates to' },
          { relationship: 'mentioned on', object: { url: 'https://git.example.test/1', title: '[v2] Git' } },
          mention('javascript:alert(1)'),
        ]);
      }
      assert.equal(url.origin, new URL(confluence).origin);
      const id = url.pathname.match(/^\/confluence\/rest\/api\/content\/(\d+)$/)?.[1];
      assert.ok(pages.has(id), 'Unexpected REST resource');
      const { title: name, value } = pages.get(id);
      const body = value && url.searchParams.get('expand') ? { storage: { value } } : undefined;
      return Response.json({ id, type: 'page', title: name, body });
    },
  } });
  return { requests, run: (includeDescriptions, source = sender) => reader.readStoryDescription(
    { key: history, includeDescriptions }, source, async () => settings,
    async (origin) => !deny || !origin.startsWith('https://wiki.'),
  ) };
}

test('чтение включает страницы Confluence с непустым начальным тегом, сверяет порт и путь и устраняет дубли', async () => {
  const { requests, run } = fixture();
  const result = await run(true);
  assert.deepEqual(Array.from(result.pages, (item) => item.title), [title, uiTitle, taggedTitle, airportUiTitle]);
  assert.equal(result.pages[0].storage, tasks);
  assert.equal(result.pages[0].url, href('101'));
  assert.equal(result.unreadable, 5);
  assert.equal(requests.filter((url) => url.endsWith('/101?expand=body.storage')).length, 1);
  assert.equal(requests.some((url) => url.includes(':8091') || url.endsWith('/admin') || url.startsWith('https://git.')), false);
});

test('без настройки описаний читаются только заголовки; без доступа известная ссылка сохраняется', async () => {
  const { requests, run } = fixture();
  const result = await run(false);
  assert.equal(result.pages.length, 4);
  assert.ok(result.pages.every((page) => page.storage === undefined));
  assert.ok(requests.every((url) => !url.includes('expand=body.storage')));
  const denied = fixture({ deny: true });
  const partial = await denied.run(true);
  assert.deepEqual(Array.from(partial.pages, (page) => page.title), [uiTitle, taggedTitle]);
  assert.equal(denied.requests.length, 2);
});

test('другой тип задачи и iframe не получают доступ к связанным страницам', async () => {
  const bug = fixture({ type: 'Ошибка' });
  await assert.rejects(bug.run(true), /История/);
  assert.equal(bug.requests.length, 1);
  const frame = fixture();
  await assert.rejects(frame.run(true, { ...sender, frameId: 1 }), /Откройте историю/);
  assert.equal(frame.requests.length, 0);
});

test('буфер содержит Backend и Frontend с отдельной нумерацией, безопасными ссылками и описаниями внутри пунктов', () => {
  const { document } = parseHTML('<html><body></body></html>');
  const { formatStoryDescription, readTaskDescriptions } = loadTs('src/features/jira/story-description/format.ts', {
    globals: { DOMParser, document },
  });
  assert.deepEqual(Array.from(readTaskDescriptions(tasks)), ['Первый & второй\nСледующая строка\nПродолжение', 'Отдельное описание']);
  const result = formatStoryDescription([
    { url: href('102'), title: uiTitle },
    { url: href('101'), title, storage: tasks },
    { url: href('105'), title: airportUiTitle },
    { url: href('104'), title: taggedTitle },
  ]);
  const { document: pasted } = parseHTML('<html><body>' + result.clipboard.html + '</body></html>');
  assert.deepEqual([...pasted.querySelectorAll('p > strong')].map((node) => node.textContent), ['Backend', 'Frontend']);
  const lists = [...pasted.querySelectorAll('ol')];
  assert.deepEqual(lists.map((list) => [...list.querySelectorAll('a')].map((link) => link.getAttribute('href'))), [
    [href('101'), href('104')], [href('102'), href('105')],
  ]);
  assert.deepEqual([...lists[1].querySelectorAll('a')].map((link) => link.textContent), [uiTitle, airportUiTitle]);
  assert.equal(pasted.querySelector('ol > li > a').textContent, title);
  const firstItem = pasted.querySelector('ol > li');
  assert.equal(firstItem.querySelectorAll('ol, ul').length, 0);
  assert.equal(firstItem.querySelectorAll(':scope > br').length, 4);
  assert.match(firstItem.innerHTML, /<\/a><br>\u200B(?:&gt;|>) Первый &amp; второй<br>\u200B(?:&gt;|>) Следующая строка<br>\u200B(?:&gt;|>) Продолжение<br>\u200B(?:&gt;|>) Отдельное описание$/);
  assert.ok(result.clipboard.text.startsWith('*Backend*\n# ['));
  const breakMarker = '\\\\';
  assert.ok(result.clipboard.text.includes('|' + href('101') + ']' + breakMarker +
    ['Первый & второй', 'Следующая строка', 'Продолжение', 'Отдельное описание']
      .map((line) => '\u200B> ' + line).join(breakMarker)));
  assert.equal(result.clipboard.text.split('\n').filter((line) => line.startsWith('#')).length, 4);
  assert.ok(result.clipboard.text.includes('\n\n*Frontend*\n# ['));
  assert.equal(formatStoryDescription([{ url: href('102'), title: uiTitle }]).clipboard.text.includes('Backend'), false);
});

test('команда видна только в открытой истории и помечена как требующая пользовательского клика', () => {
  const { document } = parseHTML('<html><body><a id="key-val">TEAM-88</a><span id="type-val">История</span></body></html>');
  const window = { location: { href: jira + '/projects/TEAM/issues/' + history } };
  const { default: feature } = loadTs('src/features/jira/story-description/index.ts', { globals: { window, document } });
  const [action] = feature.actions;
  const site = { platform: 'jira', base: jira };
  assert.equal(feature.settings[0].default, 'true');
  assert.equal(action.visible({}, site), true);
  assert.equal(action.requiresTrustedClick, true);
  assert.equal(feature.title, 'Копировать в буфер описание для истории');
  assert.equal(action.title, feature.title);
  document.querySelector('#type-val').textContent = 'Ошибка';
  assert.equal(action.visible({}, site), false);
  document.querySelector('#type-val').textContent = 'Story';
  window.location.href = jira + '/projects/TEAM/issues/TEAM-89';
  assert.equal(action.visible({}, site), false);
});
