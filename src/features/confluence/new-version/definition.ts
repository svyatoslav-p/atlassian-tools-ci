import type { FeatureDefinition } from '../../../core/types';

const definition: FeatureDefinition = {
  id: 'new-version',
  platform: 'confluence',
  title: 'Создать новую версию',
  description: 'Создаёт дочернюю страницу с новым номером на основе последней версии спецификации. Запускайте с родительской страницы.',
  settings: [],
};

export default definition;
