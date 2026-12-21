import type { TinyEditor } from '../../core/types';
import { jiraPageMarker } from '../page-markers';

export function isConfluencePage(): boolean {
  return !jiraPageMarker(document) &&
    document.querySelector('meta[name="ajs-version-number"], meta[name="ajs-context-path"]') !== null;
}

function read(): TinyEditor | null {
  const editor = window.tinymce?.activeEditor;
  if (!editor || editor.removed || !editor.initialized) return null;
  try { return editor.getDoc() ? editor : null; } catch { return null; }
}

function watch(update: () => void): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const sync = () => {
    if (document.hidden) return stop();
    timer ??= setInterval(update, 700);
    update();
  };
  document.addEventListener('visibilitychange', sync);
  // Приложение само синхронизирует редактор сразу после запуска.
  if (!document.hidden) timer = setInterval(update, 700);
  return () => {
    document.removeEventListener('visibilitychange', sync);
    stop();
  };
}

export const confluenceEditor = { read, watch };
