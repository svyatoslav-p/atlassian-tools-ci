import { isRecord } from '../../core/settings';

export class MissingEpicNameError extends Error {}

export async function readIssueForDailyGoal(base: string, key: string, signal: AbortSignal) {
  const url = new URL(base + '/rest/agile/1.0/issue/' + encodeURIComponent(key));
  url.searchParams.set('fields', 'summary,epic');
  url.searchParams.set('updateHistory', 'false');
  const response = await fetch(url, {
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error(`Не удалось прочитать задачу Jira (HTTP ${response.status}).`);
  const issue: unknown = await response.json();
  if (!isRecord(issue) || !isRecord(issue.fields) || typeof issue.fields.summary !== 'string') {
    throw new Error('В ответе Jira отсутствует название задачи.');
  }
  const summary = singleLine(issue.fields.summary);
  if (!summary) throw new Error('В задаче Jira отсутствует название.');
  const epic = issue.fields.epic;
  const epicName = isRecord(epic) && typeof epic.name === 'string' ? singleLine(epic.name) : '';
  if (!epicName) throw new MissingEpicNameError('Jira не вернула имя связанного эпика из Epic Link.');
  return { summary, epicName };
}

function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
