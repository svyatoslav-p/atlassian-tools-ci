export interface ClipboardPayload {
  text: string;
  html?: string;
}

export class ClipboardWriteError extends Error {}

export async function writeClipboard(data: Promise<ClipboardPayload>, checkCurrent: () => void, rich = false) {
  // ClipboardItem принимает обещание содержимого в рамках пользовательского жеста.
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    const formats = rich ? ['text/plain', 'text/html'] : ['text/plain'];
    const entries = formats.map((type) => {
      const blob = data.then(({ text, html }) => new Blob([type === 'text/html' ? html ?? '' : text], { type }));
      void blob.catch(() => {});
      return [type, blob];
    });
    try {
      await navigator.clipboard.write([new ClipboardItem(Object.fromEntries(entries))]);
      return;
    } catch { /* Для HTTP пробуем обычное копирование. */ }
  }

  const { text, html } = await data;
  checkCurrent();
  let handled = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    if (html !== undefined) event.clipboardData.setData('text/html', html);
    handled = true;
  };
  document.addEventListener('copy', onCopy, { capture: true, once: true });
  try {
    if (!document.execCommand('copy') || !handled) throw new ClipboardWriteError('Браузер не разрешил запись в буфер обмена.');
  } finally {
    document.removeEventListener('copy', onCopy, true);
  }
}
