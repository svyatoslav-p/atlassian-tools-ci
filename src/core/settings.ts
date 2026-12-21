import { isHotkey } from './hotkeys';
import { normalizeServices } from './services';
import type { FeatureDefinition, FeatureState, SettingField, Settings } from './types';

export const STORAGE_KEY = 'settings';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validValue(value: unknown, field: SettingField): string {
  if (typeof value !== 'string') return field.default;
  if (field.type === 'color' && !/^#[0-9a-f]{6}$/i.test(value)) return field.default;
  if (field.type === 'boolean' && value !== 'true' && value !== 'false') return field.default;
  if (field.type === 'hotkey' && !isHotkey(value)) return field.default;
  return value;
}

/** Проверяет данные хранилища/моста и дополняет их умолчаниями. */
export function normalizeSettings(raw: unknown, features: FeatureDefinition[]): Settings {
  const saved = isRecord(raw) ? raw : {};
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : true,
    services: normalizeServices(saved),
    features: normalizeFeatureStates(saved.features, features),
  };
}

export function normalizeFeatureStates(raw: unknown, features: FeatureDefinition[]): Record<string, FeatureState> {
  const states = isRecord(raw) ? raw : {};
  const result: Record<string, FeatureState> = Object.create(null);
  for (const feature of features) {
    const state = states[feature.id];
    const savedState = isRecord(state) ? state : {};
    const savedValues = isRecord(savedState.values) ? savedState.values : {};
    const values: Record<string, string> = {};
    for (const field of feature.settings) values[field.key] = validValue(savedValues[field.key], field);
    result[feature.id] = {
      enabled: typeof savedState.enabled === 'boolean' ? savedState.enabled : true,
      values,
    };
  }
  return result;
}
