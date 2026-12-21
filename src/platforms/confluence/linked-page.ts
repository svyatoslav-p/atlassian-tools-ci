import { matchesBase } from '../../core/services';
import { isRecord } from '../../core/settings';

export interface LinkedPage {
  title: string;
  url: string;
  storage?: string;
}

type PageReference = { id: string } | { space: string; title: string };

export function hasLeadingTag(title: string): boolean {
  const tag = title.match(/^\s*\[([^\]\r\n]+)\]/)?.[1];
  return Boolean(tag?.trim());
}

export function linkedPageReference(url: URL, base: string, linkedId: string | null): PageReference | null {
  if (url.username || url.password || !matchesBase(url, base)) return null;
  const path = url.pathname.slice(new URL(base).pathname.replace(/\/$/, '').length);
  let id: string | null | undefined;
  if (path === '/pages/viewpage.action' || path === '/pages/view.action') id = url.searchParams.get('pageId') ?? linkedId;
  else if (/^\/x\/[^/]+\/?$/.test(path)) id = linkedId;
  else id = path.match(/^\/spaces\/[^/]+\/pages\/(\d+)(?:\/|$)/)?.[1];
  if (id && /^\d+$/.test(id)) return { id };

  const named = path.match(/^\/display\/([^/]+)\/([^/]+)\/?$/);
  if (!named) return null;
  try {
    return { space: decodeURIComponent(named[1]), title: decodeURIComponent(named[2].replace(/\+/g, ' ')) };
  } catch {
    return null;
  }
}

export async function readLinkedPage(base: string, reference: PageReference, includeStorage: boolean, signal: AbortSignal) {
  // Строим только адрес REST API, ссылка из Jira не используется как адрес запроса.
  const endpoint = new URL(base + '/rest/api/content' + ('id' in reference ? '/' + encodeURIComponent(reference.id) : ''));
  if (!('id' in reference)) {
    endpoint.searchParams.set('spaceKey', reference.space);
    endpoint.searchParams.set('title', reference.title);
    endpoint.searchParams.set('type', 'page');
    endpoint.searchParams.set('status', 'current');
  }
  if (includeStorage) endpoint.searchParams.set('expand', 'body.storage');
  const response = await fetch(endpoint, {
    credentials: 'include',
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error('Confluence HTTP ' + response.status);
  const data: unknown = await response.json();
  let page = data;
  if (!('id' in reference)) {
    const title = reference.title;
    page = isRecord(data) && Array.isArray(data.results)
      ? data.results.find((item: unknown) => isRecord(item) && item.title === title) : null;
  }
  if (!isRecord(page) || page.type !== 'page' || typeof page.title !== 'string' ||
      typeof page.id !== 'string' || !/^\d+$/.test(page.id)) throw new Error('Confluence не вернул страницу.');
  const storage = isRecord(page.body) && isRecord(page.body.storage) && typeof page.body.storage.value === 'string'
    ? page.body.storage.value : undefined;
  return { id: page.id, title: page.title, storage };
}
