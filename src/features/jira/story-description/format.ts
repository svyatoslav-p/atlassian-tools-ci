import type { ClipboardPayload } from '../../../core/clipboard';
import type { LinkedPage } from '../../../platforms/confluence/linked-page';
import { normalize, parseStorage, rows, text } from '../../../platforms/confluence/storage-format';

function rowCells(row: Element): Element[] {
  return [...row.children].filter((cell) => /^(td|th)$/i.test(cell.tagName));
}

function descriptionLines(cell: Element): string {
  function read(node: Node): string {
    if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue ?? '';
    if (node.nodeName.toLowerCase() === 'br') return '\n';
    const value = [...node.childNodes].map(read).join('');
    return /^(p|div|li|blockquote|h[1-6])$/i.test(node.nodeName) ? '\n' + value + '\n' : value;
  }
  return read(cell).split('\n').map(normalize).filter(Boolean).join('\n');
}

export function readTaskDescriptions(storage: string): string[] {
  const { doc } = parseStorage(storage);
  let underTasks = false;
  for (const node of doc.querySelectorAll('h1,h2,h3,h4,h5,h6,table')) {
    if (node.parentElement?.closest('table')) continue;
    if (node.tagName !== 'table') {
      underTasks = text(node).toLowerCase() === 'задачи';
      continue;
    }
    if (!underTasks) continue;
    const [header, ...data] = rows(node);
    if (!header) continue;
    const headers = rowCells(header);
    const column = headers.findIndex((cell) => text(cell).toLowerCase() === 'описание');
    if (column < 0) continue;
    const span = (cell: Element, attribute: string) => Number(cell.getAttribute(attribute) ?? '1');
    return data.flatMap((row) => {
      const cells = rowCells(row);
      const cell = cells[column];
      if (!cell || cells.length !== headers.length || [...headers, ...cells]
        .some((item) => span(item, 'colspan') !== 1 || span(item, 'rowspan') !== 1)) return [];
      const value = descriptionLines(cell);
      return value ? [value] : [];
    });
  }
  return [];
}

function escapeWiki(value: string) {
  return value.replace(/[\\[\]{}|*_!^~+]/g, '\\$&');
}

interface PageWithDescriptions extends LinkedPage {
  descriptions: string[];
}

export function formatStoryDescription(pages: LinkedPage[]): {
  clipboard: ClipboardPayload;
  unreadableDescriptions: number;
} {
  const groups = { Backend: [] as PageWithDescriptions[], Frontend: [] as PageWithDescriptions[] };
  let unreadableDescriptions = 0;
  for (const page of pages) {
    let descriptions: string[] = [];
    if (page.storage) {
      try { descriptions = readTaskDescriptions(page.storage); }
      catch { unreadableDescriptions++; }
    }
    const group = /требования\s+(?:к\s+)?ui/i.test(page.title) ? 'Frontend' : 'Backend';
    groups[group].push({ ...page, descriptions });
  }

  const html = document.createElement('div');
  const sections: string[] = [];
  for (const [heading, entries] of Object.entries(groups)) {
    if (!entries.length) continue;
    const paragraph = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = heading;
    paragraph.append(strong);
    const list = document.createElement('ol');
    const wiki = ['*' + heading + '*'];

    for (const { title, url, descriptions } of entries) {
      const entry = document.createElement('li');
      const link = document.createElement('a');
      link.textContent = title;
      link.href = url;
      entry.append(link);
      const wikiUrl = url.replace(/[|\[\]{}]/g, (char) => encodeURIComponent(char));
      // Невидимый пробел защищает «>» в начале продолжения строки от распознавания как цитаты.
      const lines = descriptions.flatMap((description) => description.split('\n')).map((line) => '\u200B> ' + line);
      for (const line of lines) entry.append(document.createElement('br'), line);
      wiki.push(['# [' + escapeWiki(title) + '|' + wikiUrl + ']', ...lines.map(escapeWiki)].join('\\\\'));
      list.append(entry);
    }
    html.append(paragraph, list);
    sections.push(wiki.join('\n'));
  }
  return { clipboard: { text: sections.join('\n\n'), html: html.innerHTML }, unreadableDescriptions };
}
