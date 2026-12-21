import type { FeatureDefinition } from '../../../core/types';

export default {
  id: 'jira-copy-issue',
  platform: 'jira',
  title: 'Копировать в буфер цель дня',
  description: 'Копирует номер задачи, имя связанного эпика, название задачи и дополнительный текст.',
  settings: [
    {
      key: 'descriptionSuffix',
      label: 'Дополнить конец описания',
      type: 'textarea',
      default: [
        '   - Ознакомиться с БТ',
        '   - При необходимости уточнить БТ',
        '   - Оценить объём задачи',
        '   - Приступить к выполнению задачи',
      ].join('\n'),
    },
  ],
} satisfies FeatureDefinition;
