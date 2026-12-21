import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: 'Atlassian Tools CI',
    description: 'Инструменты для Confluence и Jira Data Center',
    permissions: ['storage', 'scripting'],
    optional_host_permissions: ['*://*/*'],
    action: { default_title: 'Atlassian Tools CI — управление модулями' },
  },
});
