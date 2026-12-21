import { pageBody, pageVersion, parentOf, type Attachment, type createClient } from '../../../platforms/confluence/api';

type Client = ReturnType<typeof createClient>;
const MAX_TRANSFERS = 2;

// Временная страница видна и после закрытия вкладки. Она не попадает в выборку [vX.Y].
export function transferTitle(sourceId: string, count: number) {
  return `Копирование CTCI [${sourceId}-${count}]`;
}

export function isTransfer(title: string) {
  return /^Копирование CTCI \[\d+-\d+\]$/.test(title);
}

async function copyMissing(api: Client, targetId: string, files: Attachment[], active: () => boolean, copied: () => void) {
  let index = 0;
  let failure: Error | undefined;
  async function worker() {
    while (!failure && index < files.length) {
      if (!active()) {
        failure = new Error('Перенос приостановлен.');
        return;
      }
      const file = files[index++];
      try {
        await api.copyAttachment(file, targetId);
      } catch (error) {
        console.error('[Atlassian Tools CI] Копирование вложения', error);
        failure ??= new Error(`Не удалось перенести вложение «${file.name}».`);
        return;
      }
      copied();
    }
  }
  // Дожидаемся всех уже начатых загрузок даже при ошибке одного из файлов.
  await Promise.all(Array.from({ length: Math.min(MAX_TRANSFERS, files.length) }, worker));
  if (failure) throw failure;
}

export async function finishTransfer(api: Client, parentId: string, targetId: string, temporaryTitle: string,
  title: string, files: Attachment[], active: () => boolean, report: (message: string) => void) {
  try {
    const [page, existing] = await Promise.all([
      api.read(`${targetId}?expand=ancestors,version,body.storage`), api.attachments(targetId),
    ]);
    if (page.id !== targetId || parentOf(page) !== parentId || page.title !== temporaryTitle) {
      throw new Error('Проверьте название, расположение и версию временной страницы.');
    }
    const version = pageVersion(page);
    const body = pageBody(page);
    const expected = new Set(files.map((file) => file.name));
    if (existing.some((file) => !expected.has(file.name))) {
      throw new Error('На временной странице найдены файлы, которых нет в исходной версии. Проверьте вложения.');
    }
    const present = new Set(existing.map((file) => file.name));
    const missing = files.filter((file) => !present.has(file.name));
    let completed = files.length - missing.length;
    const reportTransfer = () => report(`Переносим вложения… ${completed} из ${files.length}`);
    if (missing.length) {
      reportTransfer();
      await copyMissing(api, targetId, missing, active, () => {
        completed++;
        reportTransfer();
      });
    }
    report('Проверяем перенесённые вложения…');
    const uploaded = new Set((await api.attachments(targetId)).map((file) => file.name));
    if (files.some((file) => !uploaded.has(file.name))) throw new Error('Не все вложения появились на новой странице.');
    if (!active()) return;
    report('Сохраняем окончательное название…');
    await api.update(targetId, title, body, version, 'Завершён перенос вложений');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${reason} Страница «${temporaryTitle}» (ID ${targetId}). Для продолжения повторите команду у родителя.`);
  }
}
