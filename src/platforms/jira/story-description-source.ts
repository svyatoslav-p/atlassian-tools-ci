import { activeSite, findSite, hostToPattern } from '../../core/services';
import { isRecord } from '../../core/settings';
import type { Settings } from '../../core/types';
import { hasLeadingTag, linkedPageReference, readLinkedPage, type LinkedPage } from '../confluence/linked-page';
import { isStoryType } from './context';

type SourceSettings = Pick<Settings, 'enabled' | 'services'>;
type HasPermission = (origin: string) => Promise<boolean>;

interface Mention {
  href: string;
  title: string;
  pageId: string | null;
  isConfluence: boolean;
}

export interface StoryDescriptionSource {
  pages: LinkedPage[];
  unreadable: number;
}

async function jiraJson(base: string, path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(base + '/rest/api/2/issue/' + path, {
    credentials: 'include',
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error('Не удалось прочитать задачу Jira (HTTP ' + response.status + ').');
  return response.json();
}

function mentions(data: unknown): Mention[] {
  if (!Array.isArray(data)) throw new Error('Jira не вернула список связанных страниц.');
  return data.flatMap((link: unknown) => {
    if (!isRecord(link) || typeof link.relationship !== 'string' || !isRecord(link.object)) return [];
    if (!['mentioned in', 'mentioned on', 'упоминается в', 'упомянуто в'].includes(link.relationship.trim().toLowerCase())) return [];
    const { url, title } = link.object;
    if (typeof url !== 'string') return [];
    let href: URL;
    try { href = new URL(url); } catch { return []; }
    if (!['http:', 'https:'].includes(href.protocol) || href.username || href.password) return [];
    href.hash = '';
    return [{
      href: href.href,
      title: typeof title === 'string' ? title.trim() : '',
      pageId: typeof link.globalId === 'string' ? new URLSearchParams(link.globalId).get('pageId') : null,
      isConfluence: isRecord(link.application) && link.application.type === 'com.atlassian.confluence',
    }];
  });
}

async function resolveMention(mention: Mention, services: Settings['services'], includeDescriptions: boolean,
  hasPermission: HasPermission, signal: AbortSignal): Promise<{ page?: LinkedPage; unreadable?: boolean }> {
  const site = findSite(mention.href, services);
  if (site?.platform !== 'confluence' && !mention.isConfluence) return {};

  const fallback = hasLeadingTag(mention.title) ? { title: mention.title, url: mention.href } : undefined;
  const unmatched = { page: fallback, unreadable: includeDescriptions || !fallback };
  if (site?.platform !== 'confluence') return unmatched;
  const reference = linkedPageReference(new URL(mention.href), site.base, mention.pageId);
  if (!reference) return mention.isConfluence ? unmatched : {};
  if (!await hasPermission(hostToPattern(site.base))) return unmatched;

  let page: LinkedPage | undefined = fallback;
  try {
    const source = await readLinkedPage(site.base, reference, includeDescriptions && !!fallback, signal);
    if (!hasLeadingTag(source.title)) return {};
    page = { title: source.title, url: site.base + '/pages/viewpage.action?pageId=' + source.id };
    if (!includeDescriptions) return { page };
    page.storage = source.storage ?? (fallback ? undefined :
      (await readLinkedPage(site.base, { id: source.id }, true, signal)).storage);
    return { page, unreadable: page.storage === undefined };
  } catch {
    return { page, unreadable: true };
  }
}

/** Запрос принимает ключ задачи. Все исходные ссылки читаются из Jira внутри расширения. */
export async function readStoryDescription(
  message: Record<string, unknown>, sender: Pick<chrome.runtime.MessageSender, 'url' | 'tab' | 'frameId' | 'documentId'>,
  loadSettings: () => Promise<SourceSettings>, hasPermission: HasPermission,
): Promise<StoryDescriptionSource> {
  const { key, includeDescriptions } = message;
  if (!sender.url || sender.tab?.id === undefined || sender.frameId !== 0 || !sender.documentId ||
      typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*-\d+$/.test(key) ||
      typeof includeDescriptions !== 'boolean') throw new Error('Откройте историю Jira.');
  const settings = await loadSettings();
  const jira = activeSite(sender.url, settings);
  if (jira?.platform !== 'jira' || !await hasPermission(hostToPattern(jira.base))) {
    throw new Error('Расширению недоступна эта вкладка Jira.');
  }

  const signal = AbortSignal.timeout(24000);
  const issueKey = encodeURIComponent(key);
  const issue = await jiraJson(jira.base, issueKey + '?fields=issuetype&updateHistory=false', signal);
  const issueType = isRecord(issue) && isRecord(issue.fields) && isRecord(issue.fields.issuetype)
    ? issue.fields.issuetype.name : null;
  if (typeof issueType !== 'string' || !isStoryType(issueType)) throw new Error('Команда доступна на задачах типа «История».');

  const links = mentions(await jiraJson(jira.base, key + '/remotelink', signal));
  const distinct = [...new Map(links.map((link) => [link.href, link])).values()];
  const pages = new Map<string, LinkedPage>();
  let unreadable = 0;
  for (let index = 0; index < distinct.length; index += 4) {
    const batch = await Promise.all(distinct.slice(index, index + 4)
      .map((item) => resolveMention(item, settings.services, includeDescriptions, hasPermission, signal)));
    for (const result of batch) {
      if (result.unreadable) unreadable++;
      if (result.page && !pages.has(result.page.url)) pages.set(result.page.url, result.page);
    }
  }
  return { pages: [...pages.values()], unreadable };
}
