import { ClipboardWriteError, writeClipboard, type ClipboardPayload } from '../../../core/clipboard';
import type { Feature, FeatureContext, ServiceSite } from '../../../core/types';
import { isStoryType, jiraPage } from '../../../platforms/jira/context';
import type { StoryDescriptionSource } from '../../../platforms/jira/story-description-source';
import definition from './definition';
import { formatStoryDescription } from './format';

function currentStoryKey(site: ServiceSite): string | undefined {
  const page = jiraPage(new URL(window.location.href), site.base, document);
  if (page.kind !== 'issue') return;
  const renderedKey = document.querySelector('#key-val, #issuekey-val')?.textContent?.trim().toUpperCase();
  if (renderedKey !== page.key || !isStoryType(document.querySelector('#type-val')?.textContent ?? '')) return;
  return page.key;
}

class NoLinkedPagesError extends Error {}

async function copyStoryDescription({ site, root, values, notify, showProgress, signal }: FeatureContext) {
  const key = currentStoryKey(site);
  if (!key) return;
  const checkCurrent = () => {
    if (signal.aborted || !root.host.isConnected || currentStoryKey(site) !== key) {
      throw new Error('Текущая история изменилась. Повторите копирование.');
    }
  };

  let incomplete = 0;
  let prepared: ClipboardPayload | undefined;
  const reportCopy = () => {
    if (signal.aborted) return;
    if (incomplete) notify('Описание скопировано. Часть связанных страниц не удалось прочитать полностью.', 'info');
    else notify('Описание для истории скопировано.', 'success');
  };
  const progress = showProgress('Читаю связанные страницы Confluence…');
  const content = (async () => {
    const response: { ok: true; result: StoryDescriptionSource } | { ok: false; error: string } | undefined =
      await chrome.runtime.sendMessage({
        type: 'jira-story-description', key, includeDescriptions: values.includeDescriptions === 'true',
      });
    checkCurrent();
    if (!response?.ok) throw new Error(response?.error ?? 'Не удалось прочитать связанные страницы.');
    const { pages, unreadable } = response.result;
    if (!pages.length) {
      throw new NoLinkedPagesError(unreadable
        ? 'Не удалось проверить связанные страницы. Проверьте адрес Confluence и вход в него.'
        : 'В истории нет связанных страниц Confluence с тегом в начале названия.');
    }
    const { clipboard, unreadableDescriptions } = formatStoryDescription(pages);
    incomplete = unreadable + unreadableDescriptions;
    prepared = clipboard;
    return clipboard;
  })();

  try {
    await writeClipboard(content, checkCurrent, true);
    reportCopy();
  } catch (error) {
    const clipboard = prepared;
    if (error instanceof ClipboardWriteError && clipboard && !signal.aborted) {
      notify('Описание готово. Нажмите «Скопировать».', 'info', {
        label: 'Скопировать',
        async run() {
          checkCurrent();
          await writeClipboard(Promise.resolve(clipboard), checkCurrent, true);
          reportCopy();
        },
      });
      return;
    }
    if (!(error instanceof NoLinkedPagesError)) throw error;
    if (!signal.aborted) notify(error.message, 'info');
  } finally {
    progress.close();
  }
}

export default {
  ...definition,
  actions: [{
    id: 'copy-story-description',
    title: definition.title,
    description: 'Копирует в буфер обмена описание по связанным страницам Confluence с тегом в квадратных скобках в начале названия. Страницы с «Требования UI» или «Требования к UI» в названии идут в раздел Frontend, остальные в Backend.',
    requiresTrustedClick: true,
    mode: 'view',
    visible: (_, site) => !!currentStoryKey(site),
    run: copyStoryDescription,
  }],
} satisfies Feature;
