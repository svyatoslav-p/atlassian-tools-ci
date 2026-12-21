import { cells, escapeXml, findTable, normalize, parseStorage, rows, TASK_HEADERS as HEADERS, text } from '../../../platforms/confluence/storage-format';
import definition from './definition';

export function historyTableOptions(values: Record<string, string> = {}) {
  const value = (key: string) => normalize(values[key] ?? definition.settings.find((field) => field.key === key)!.default);
  const heading = value('historyHeading');
  const headers = ['historyTaskHeader', 'historyStoryHeader', 'historyAnalystHeader', 'historyDescriptionHeader', 'historyVersionHeader'].map(value);
  if (headers.some((header) => !header)) throw new Error('Заполните названия всех пяти колонок таблицы истории в настройках модуля.');
  if (new Set(headers.map((header) => header.toLocaleLowerCase('ru'))).size !== headers.length) {
    throw new Error('Названия колонок таблицы истории в настройках модуля должны различаться.');
  }
  return { heading, headers };
}

export interface ChildPage { id: string; title: string; space: { key: string }; url: string }

function versionParts(value: string): number[] | null {
  const match = /^\s*\[?v?(\d+(?:\.\d+)*)(?=\]|\s|$)/i.exec(value);
  if (!match) return null;
  const parts = match[1].split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

/** Неизвестные версии идут в конце; равные номера сохраняют исходный порядок. */
export function compareHistoryVersions(left: string, right: string): number {
  const a = versionParts(left), b = versionParts(right);
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function rowVersion(row: Element): string {
  const last = cells(row, 5)[4];
  const label = text(last);
  if (versionParts(label)) return label;
  return [...last.getElementsByTagName('ri:page')].map((link) => link.getAttribute('ri:content-title') ?? '')
    .find((title) => versionParts(title)) ?? label;
}

function findPageLink(cell: Element, page: ChildPage) {
  for (const target of cell.getElementsByTagName('ri:page')) {
    const link = target.parentElement;
    if (link?.tagName !== 'ac:link') continue;
    const id = target.getAttribute('ri:content-id');
    const title = target.getAttribute('ri:content-title');
    const space = target.getAttribute('ri:space-key');
    if (id ? id === page.id : title === page.title && (!space || space === page.space.key)) {
      return { link, staleTarget: Boolean(title && title !== page.title) || Boolean(space && space !== page.space.key) };
    }
  }
  for (const link of cell.getElementsByTagName('a')) {
    const href = link.getAttribute('href');
    if (!href || !URL.canParse(href, location.href)) continue;
    const url = new URL(href, location.href);
    if (url.origin === location.origin && (url.searchParams.get('pageId') === page.id || new RegExp(`/pages/${page.id}(?:/|$)`).test(url.pathname))) {
      return { link, staleTarget: false };
    }
  }
  return null;
}

function pageLinkMarkup(page: ChildPage, label: string) {
  return `<a href="${escapeXml(page.url)}">${escapeXml(label)}</a>`;
}

export function updateHistory(parent: string, child: string, page: ChildPage, values: Record<string, string> = {}): { content: string; updated: boolean; changed: boolean } {
  const options = historyTableOptions(values);
  const from = parseStorage(child), to = parseStorage(parent);
  const sourceRows = rows(findTable(from.doc, 'Задачи', HEADERS));
  cells(sourceRows[0], 4);
  if (sourceRows.length !== 2) throw new Error('В таблице «Задачи» должна быть одна строка данных под заголовком.');
  const sourceCells = cells(sourceRows[1], 4);
  const targetTable = findTable(to.doc, options.heading, options.headers);
  const targetRows = rows(targetTable);
  cells(targetRows[0], 5);
  const dataRows = targetRows.slice(1);
  const matches = dataRows.flatMap((row) => {
    const match = findPageLink(cells(row, 5)[4], page);
    return match ? [{ row, ...match }] : [];
  });
  if (matches.length > 1) throw new Error('В «Истории» несколько строк для этой страницы. Удалите дубликаты перед обновлением.');
  const existing = matches[0];
  const version = page.title.match(/^\[?v\d+(?:\.\d+)*\]?/i)?.[0] ?? page.title;
  const next = sourceCells.map(from.raw);
  const body = dataRows[0]?.parentElement ?? [...targetTable.children].find((node) => node.tagName === 'tbody') ?? targetTable;
  if (!['table', 'tbody'].includes(body.tagName) || dataRows.some((row) => row.parentElement !== body)) {
    throw new Error('Строки «Истории» должны находиться в одной секции таблицы.');
  }
  const entries = dataRows.map((row) => {
    let html = to.raw(row);
    if (row === existing?.row) {
      const rowStart = to.spans.get(row)!.start;
      const columns = cells(row, 5);
      const first = to.spans.get(columns[0])!, last = to.spans.get(columns[3])!;
      const cellsChanged = columns.slice(0, 4).some((cell, index) => to.raw(cell) !== next[index]);
      // Обновляем старую ссылку вместе с данными, без отдельной версии ради миграции.
      if (existing.staleTarget || text(existing.link) !== version || (cellsChanged && existing.link.tagName === 'ac:link')) {
        const link = to.spans.get(existing.link)!;
        html = html.slice(0, link.start - rowStart) + pageLinkMarkup(page, version) + html.slice(link.end - rowStart);
      }
      if (cellsChanged) html = html.slice(0, first.start - rowStart) + next.join('') + html.slice(last.end - rowStart);
      return { html, version };
    }
    return { html, version: rowVersion(row) };
  });
  if (!existing) entries.push({ html: `<tr>${next.join('')}<td>${pageLinkMarkup(page, version)}</td></tr>`, version });
  entries.sort((a, b) => compareHistoryVersions(a.version, b.version));

  // Переставляем исходные строки целиком: заголовок, атрибуты таблицы, промежутки
  // между строками и всё вне этой таблицы остаются в исходной разметке.
  const edits = dataRows.map((row, i) => {
    const { start, end } = to.spans.get(row)!;
    return { start, end, html: entries[i].html };
  });
  if (!existing) {
    const section = to.spans.get(body)!;
    const html = entries.at(-1)!.html;
    if (section.close < section.openEnd) {
      // Пустая секция <tbody /> должна содержать новую строку.
      const opening = to.raw(body).replace(/\s*\/>$/, '>');
      edits.push({ ...section, html: opening + html + '</tbody>' });
    } else {
      const at = dataRows.length ? to.spans.get(dataRows.at(-1)!)!.end : section.close;
      edits.push({ start: at, end: at, html });
    }
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const edit of edits) {
    parts.push(parent.slice(cursor, edit.start), edit.html);
    cursor = edit.end;
  }
  parts.push(parent.slice(cursor));
  const content = parts.join('');
  return { content, updated: !!existing, changed: content !== parent };
}
