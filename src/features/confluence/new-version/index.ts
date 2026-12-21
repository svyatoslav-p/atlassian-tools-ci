import { isRecord } from '../../../core/settings';
import type { Feature, FeatureContext } from '../../../core/types';
import { createClient, pageBody } from '../../../platforms/confluence/api';
import definition from './definition';
import { finishTransfer, isTransfer, transferTitle } from './attachments';
import { fillTasks, jiraIssueKey, planDraft } from './draft';

let running = false;
const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;

function askIssueKey(title: string, column: string): string | null {
  const message = `${title}\n\nКлюч задачи Jira для колонки ${column} (можно оставить поле пустым).\nНапример PLAT-1234`;
  let invalid = false;
  for (;;) {
    const value = window.prompt(invalid ? `Проверьте формат ключа задачи.\n\n${message}` : message, '');
    if (value === null) return null;
    const key = jiraIssueKey(value);
    if (key !== null) return key;
    invalid = true;
  }
}

async function run(ctx: FeatureContext) {
  if (running) return;
  const progress = ctx.showProgress('Ищем исходную версию…');
  running = true;
  try {
    const parentId = meta('ajs-page-id');
    if (!parentId || !/^\d+$/.test(parentId)) throw new Error('Не удалось определить родительскую страницу.');
    const userKey = meta('ajs-remote-user-key');
    if (!userKey) throw new Error('Войдите в Confluence, чтобы указать ответственного аналитика.');
    const api = createClient(meta('ajs-context-path') ?? '');
    const [children, parent] = await Promise.all([api.list(`${parentId}/child/page`), api.read(`${parentId}?expand=space`)]);
    const pages = children.filter((page): page is Record<string, unknown> & { id: string; title: string } =>
      typeof page.id === 'string' && /^\d+$/.test(page.id) && typeof page.title === 'string');
    const { source, title } = planDraft(pages);
    if (!isRecord(parent.space) || typeof parent.space.key !== 'string') throw new Error('Не удалось определить пространство родителя.');
    const pending = pages.filter((page) => isTransfer(page.title));
    progress.update('Проверяем исходную страницу и вложения…');
    const [attachments, original] = await Promise.all([
      api.attachments(source.id),
      pending.length ? null : api.read(`${source.id}?expand=body.storage`),
      api.verifySourceAccess(source.id),
    ]);
    const temporaryTitle = transferTitle(source.id, attachments.length);
    const active = () => ctx.root.host.isConnected;
    if (!active()) return;

    let targetId: string;
    if (!original) {
      if (!attachments.length || pending.length !== 1 || pending[0].title !== temporaryTitle) {
        throw new Error('Найдена незавершённая копия. Проверьте исходную версию и число вложений перед продолжением.');
      }
      if (!window.confirm(`Продолжить перенос вложений из «${source.title}» в «${title}» (ID ${pending[0].id})?`)) return;
      targetId = pending[0].id;
    } else {
      const body = pageBody(original);
      const task = askIssueKey(title, 'SA Task');
      if (task === null) return;
      const story = askIssueKey(title, 'Story');
      if (story === null) return;
      const content = fillTasks(body, { task, story }, userKey);
      if (!active()) return;
      progress.update('Создаём новую версию…');
      targetId = await api.create(parentId, parent.space.key, attachments.length ? temporaryTitle : title, content);
    }

    if (attachments.length) {
      progress.update('Проверяем вложения новой страницы…');
      await finishTransfer(api, parentId, targetId, temporaryTitle, title, attachments, active, progress.update);
    }
    if (!active()) return;
    progress.close();
    ctx.notify(`Новая версия «${title}» создана на основе страницы «${source.title}».`, 'success');
    await new Promise<void>((resolve) => setTimeout(resolve, 2500));
    if (ctx.root.host.isConnected) location.assign(api.pageUrl(targetId));
  } finally {
    progress.close();
    running = false;
  }
}

const feature: Feature = {
  ...definition,
  actions: [{ id: 'create', title: definition.title, description: definition.description, mode: 'view', run }],
};

export default feature;
