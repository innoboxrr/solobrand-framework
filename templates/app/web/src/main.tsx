import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { applyTheme } from './theme.js';
// The kit's styles (theme.css + kit.css) come in through index.css, ahead of Tailwind (AUD-11).
import './index.css';

applyTheme();

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing from index.html');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
