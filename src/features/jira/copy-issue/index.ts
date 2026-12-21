import { writeClipboard } from '../../../core/clipboard';
import type { Feature, FeatureContext, ServiceSite } from '../../../core/types';
import { MissingEpicNameError, readIssueForDailyGoal } from '../../../platforms/jira/api';
import { jiraPage } from '../../../platforms/jira/context';
import definition from './definition';

function currentKey(site: ServiceSite): string | undefined {
  const page = jiraPage(new URL(window.location.href), site.base, document);
  return page.kind === 'issue' ? page.key : undefined;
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
    const goal = '- ' + number + ' ' + epicName + ': ' + summary;
    return values.descriptionSuffix ? goal + '\n' + values.descriptionSuffix : goal;
  });
  try {
    await writeClipboard(text.then((value) => ({ text: value })), checkCurrent);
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
    title: definition.title,
    description: 'Копирует в буфер обмена номер задачи с эпиком, описанием для последующей вставки в таблицу с целями дня. Выполнять на странице с задачей, которую требуется добавить в цель дня.',
    mode: 'view',
    visible: (_, site) => !!currentKey(site),
    run: copyDailyGoal,
  }],
} satisfies Feature;
