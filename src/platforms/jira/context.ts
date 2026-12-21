import { matchesBase } from '../../core/services';
import { jiraPageMarker } from '../page-markers';

export type JiraPage = { kind: 'issue'; key: string } | { kind: 'board' | 'search' | 'project' | 'other' };

export function isJiraPage(): boolean {
  return jiraPageMarker(document);
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/i;

export function jiraPage(href: URL, base: string, doc?: Document): JiraPage {
  if (!matchesBase(href, base)) return { kind: 'other' };
  const path = href.pathname.slice(new URL(base).pathname.replace(/\/$/, '').length);
  const standaloneKey = path.match(/^\/(?:browse|projects\/[^/]+\/issues)\/([^/]+)\/?$/i)?.[1];
  const board = /\/(?:RapidBoard\.jspa|ViewBoard\.jspa|boards)(?:\/|$)/i.test(path);
  const search = /^\/issues(?:\/|$)/i.test(path);
  const project = /^\/(?:projects|browse)(?:\/|$)/i.test(path);
  const selected = doc?.querySelector('#issue-content #key-val, #issue-content #issuekey-val, #ghx-detail-view #key-val')?.textContent?.trim();
  const key = standaloneKey ?? (board || search || project ? href.searchParams.get('selectedIssue') ?? selected : null);
  if (key && ISSUE_KEY.test(key)) return { kind: 'issue', key: key.toUpperCase() };
  if (board) return { kind: 'board' };
  if (search) return { kind: 'search' };
  if (project) return { kind: 'project' };
  return { kind: 'other' };
}

export function isStoryType(name: string): boolean {
  const value = name.trim().toLowerCase();
  return value === 'история' || value === 'story';
}
