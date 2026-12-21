import type { Platform, ServiceSettings, ServiceSite, Settings } from './types';

export const PLATFORMS = ['confluence', 'jira'] as const;
export const PLATFORM_NAMES = { confluence: 'Confluence', jira: 'Jira' } as const;

export function isPlatform(value: unknown): value is Platform {
  return value === 'confluence' || value === 'jira';
}

// Храним адрес установки, включая путь. У старых настроек адреса были без пути.
export function normalizeBase(input: string): string | null {
  const value = input.trim();
  if (!value || /[?#\\]/.test(value)) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(value) ? value : 'http://' + value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hostname.includes('*')) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function normalizeBases(raw: unknown, legacy = false): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.flatMap((entry: unknown) => {
    if (typeof entry !== 'string') return [];
    // Старое поле hosts не различало пути, параметры и фрагменты.
    const base = normalizeBase(legacy ? entry.split(/[?#]/)[0] : entry);
    return base ? [legacy ? new URL(base).origin : base] : [];
  }))];
}

export function normalizeServices(raw: Record<string, unknown>): ServiceSettings {
  const read = (platform: Platform) => {
    const value = raw.services && typeof raw.services === 'object' && platform in raw.services
      ? (raw.services as Record<string, unknown>)[platform] : undefined;
    if (value && typeof value === 'object' && 'hosts' in value) {
      return { hosts: normalizeBases(value.hosts), enabled: !('enabled' in value) || value.enabled !== false };
    }
    return { hosts: platform === 'confluence' ? normalizeBases(raw.hosts, true) : [], enabled: true };
  };
  return { confluence: read('confluence'), jira: read('jira') };
}

// Chrome проверяет разрешение без учёта порта и пути.
export function hostToPattern(base: string): string {
  const url = new URL(base);
  return url.protocol + '//' + url.hostname + '/*';
}

export function permissionPatterns(services: ServiceSettings): string[] {
  return [...new Set(PLATFORMS.flatMap((platform) => services[platform].hosts.map(hostToPattern)))].sort();
}

export function matchesBase(href: URL, base: string): boolean {
  const site = new URL(base);
  if (site.origin !== href.origin) return false;
  return site.pathname === '/' || href.pathname === site.pathname || href.pathname.startsWith(site.pathname + '/');
}

export function findSite(href: string, services: ServiceSettings): ServiceSite | null {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  let match: ServiceSite | null = null;
  for (const platform of PLATFORMS) {
    for (const base of services[platform].hosts) {
      if (!matchesBase(url, base)) continue;
      if (!match || match.base.length < base.length) match = { platform, base };
    }
  }
  return match;
}

export function activeSite(href: string, settings: Pick<Settings, 'enabled' | 'services'>): ServiceSite | null {
  if (!settings.enabled) return null;
  const site = findSite(href, settings.services);
  return site && settings.services[site.platform].enabled ? site : null;
}
