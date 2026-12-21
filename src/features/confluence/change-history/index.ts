import { createClient, pageBody, pageVersion, parentOf } from '../../../platforms/confluence/api';
import { isRecord } from '../../../core/settings';
import type { Feature } from '../../../core/types';
import definition from './definition';
import { updateHistory } from './tables';

let running = false;

const feature: Feature = {
  ...definition,
  actions: [{
    id: 'add-history', title: definition.title, description: definition.description, mode: 'view',
    async run(ctx) {
      if (running) { ctx.notify('Добавление истории уже выполняется.'); return; }
      const id = document.querySelector<HTMLMetaElement>('meta[name="ajs-page-id"]')?.content;
      const contextPath = document.querySelector<HTMLMetaElement>('meta[name="ajs-context-path"]')?.content ?? '';
      if (!id || !/^\d+$/.test(id)) throw new Error('Не удалось определить текущую страницу.');
      const api = createClient(contextPath, 20000);
      running = true;
      try {
        ctx.notify('Добавляем запись в историю…');
        const child = await api.read(`${id}?expand=ancestors,body.storage,space`);
        const parentId = parentOf(child);
        const parent = await api.read(`${parentId}?expand=body.storage,version`);
        if (child.id !== id || typeof child.title !== 'string' || !isRecord(child.space) || typeof child.space.key !== 'string' ||
          parent.id !== parentId || typeof parent.title !== 'string') {
          throw new Error('Confluence вернул неполные данные страницы.');
        }
        const page = { id, title: child.title, space: { key: child.space.key }, url: api.pageUrl(id) };
        const version = pageVersion(parent);
        const result = updateHistory(pageBody(parent), pageBody(child), page, ctx.values);
        if (!result.changed) { ctx.notify('История уже актуальна.', 'success'); return; }
        await api.update(parentId, parent.title, result.content, version, 'Добавить в историю: ' + child.title);
        ctx.notify(result.updated ? 'Запись в истории родительской страницы обновлена.' : 'Запись добавлена в историю родительской страницы.', 'success');
      } finally { running = false; }
    },
  }],
};

export default feature;
