import type { FeatureDefinition } from '../../../core/types';

export default {
  id: 'jira-story-description',
  platform: 'jira',
  title: 'Копировать в буфер описание для истории',
  description: 'Собирает связанные страницы Confluence с тегом в начале названия в разделы Backend и Frontend.',
  settings: [
    { key: 'includeDescriptions', label: 'Добавлять описание', type: 'boolean', default: 'true' },
  ],
} satisfies FeatureDefinition;
