import type { Feature, FeatureContext, ServiceSite } from '../../../core/types';
import { MissingEpicNameError, readIssueForDailyGoal } from '../../../platforms/jira/api';
import { jiraPage } from '../../../platforms/jira/context';
import definition from './definition';

function currentKey(site: ServiceSite): string | undefined {
  const page = jiraPage(new URL(window.location.href), site.base, document);
  return page.kind === 'issue' ? page.key : undefined;
}

async function writePlainText(text: Promise<string>, checkCurrent: () => void) {
  // ClipboardItem принимает обещание текста и сохраняет пользовательский жест до ответа Jira.
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    const blob = text.then((value) => new Blob([value], { type: 'text/plain' }));
    void blob.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return;
    } catch { /* Для HTTP пробуем обычное копирование. */ }
  }

  const value = await text;
  checkCurrent();
  let handled = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', value);
    handled = true;
  };
  document.addEventListener('copy', onCopy, { capture: true, once: true });
  try {
    if (!document.execCommand('copy') || !handled) throw new Error('Браузер не разрешил запись в буфер обмена.');
  } finally {
    document.removeEventListener('copy', onCopy, true);
  }
}

async function copyDailyGoal({ site, root, values, notify, signal }: FeatureContext) {
  const key = currentKey(site);
  if (!key) throw new Error('Откройте задачу Jira.');
  const number = key.slice(key.lastIndexOf('-') + 1);
  const checkCurrent = () => {
    if (!root.host.isConnected || signal.aborted || currentKey(site) !== key) {
      throw new Error('Текущая задача изменилась. Повторите копирование.');
    }
  };
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const text = readIssueForDailyGoal(site.base, key, requestSignal).then(({ epicName, summary }) => {
    checkCurrent();
    const goal = number + ' ' + epicName + ': ' + summary;
    return values.descriptionSuffix ? goal + '\n' + values.descriptionSuffix : goal;
  });
  try {
    await writePlainText(text, checkCurrent);
  } catch (error) {
    if (!(error instanceof MissingEpicNameError)) throw error;
    if (!signal.aborted && currentKey(site) === key) notify(error.message, 'info');
    return;
  }
  if (!signal.aborted) notify('Цель дня скопирована.', 'success');
}

export default {
  ...definition,
  actions: [{
    id: 'daily-goal',
    title: 'Цель дня',
    description: 'Копирует в буфер обмена номер задачи с эпиком, описанием для последующей вставки в таблицу с целями дня. Выполнять на странице с задачей, которую требуется добавить в цель дня.',
    mode: 'view',
    visible: (_, site) => !!currentKey(site),
    run: copyDailyGoal,
  }],
} satisfies Feature;
