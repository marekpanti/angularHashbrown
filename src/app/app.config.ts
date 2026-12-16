import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHashbrown } from '@hashbrownai/angular';

// Zoneless change detection is the default since Angular 21 (no zone.js is loaded).
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // No remote backend: each chat resource picks a local model through its own transport.
    provideHashbrown({}),
  ],
};
