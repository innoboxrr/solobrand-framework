// First: zod without its eval probe, which the page's CSP refuses (zod-config.ts).
import './zod-config.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installErrorReporting } from '@solobrand/react';
import { App } from './App.js';
import { fetchActivePlugins, registerWebPlugins } from './plugins.js';
import { applyTheme } from './theme.js';
// The kit's styles (theme.css + kit.css) come in through index.css, ahead of Tailwind (AUD-11).
import './index.css';

applyTheme();
// What breaks in the browser reaches the app's logs (POST /api/client-errors).
installErrorReporting();

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing from index.html');
// The active plugins' routes and menu are known before the first render (web/src/plugins.ts).
void fetchActivePlugins().then((active) => {
  registerWebPlugins(active);
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
