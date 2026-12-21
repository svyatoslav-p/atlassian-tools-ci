import { defineUnlistedScript } from '#imports';
import { startApp } from '../core/app';
import { isJiraPage } from '../platforms/jira/context';
import { features } from '../platforms/jira/registry';

export default defineUnlistedScript(() => {
  startApp({ platform: 'jira', features, isPage: isJiraPage });
});
