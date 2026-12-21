// Сообщения проходят через общую страницу. Общий доступ к хранилищу остаётся в расширении.
import { definitions } from './definitions';
import { isRecord, normalizeFeatureStates } from './settings';
import { isPlatform, matchesBase, normalizeBase } from './services';
import type { PageSettings } from './types';

const TAG = 'confluence-ext';

export type BridgeMessage =
  | { type: 'get-settings' }
  | { type: 'settings'; settings: PageSettings }
  | { type: 'suspend' }
  | { type: 'open-options' }
  | { type: 'extension-reloaded' };

export function postBridge(message: BridgeMessage): void {
  window.postMessage({ tag: TAG, message }, window.location.origin);
}

export function onBridge(callback: (message: BridgeMessage) => void): () => void {
  const receive = (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== window.location.origin || !isRecord(event.data)) return;
    if (event.data.tag !== TAG || !isRecord(event.data.message)) return;
    const message = event.data.message;
    switch (message.type) {
      case 'settings': {
        const settings = message.settings;
        if (!isRecord(settings) || !isRecord(settings.site) || !isRecord(settings.features)) return;
        const { base, platform } = settings.site;
        if (!isPlatform(platform) || typeof base !== 'string' || normalizeBase(base) !== base ||
            !matchesBase(new URL(window.location.href), base)) return;
        const features = normalizeFeatureStates(settings.features, definitions.filter((feature) => feature.platform === platform));
        callback({ type: 'settings', settings: { site: { base, platform }, features } });
        break;
      }
      case 'get-settings':
      case 'suspend':
      case 'open-options':
      case 'extension-reloaded':
        callback({ type: message.type });
    }
  };
  window.addEventListener('message', receive);
  return () => window.removeEventListener('message', receive);
}
