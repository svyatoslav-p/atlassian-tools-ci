import { defineUnlistedScript } from '#imports';
import { startApp } from '../core/app';
import { isConfluencePage, confluenceEditor } from '../platforms/confluence/context';
import { features } from '../platforms/confluence/registry';

export default defineUnlistedScript(() => {
  startApp({ platform: 'confluence', features, isPage: isConfluencePage, editor: confluenceEditor });
});
