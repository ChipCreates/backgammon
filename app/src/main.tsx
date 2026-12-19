import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted variable fonts (bundled from @fontsource-variable; no runtime CDN).
import '@fontsource-variable/red-hat-display';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/source-code-pro';
import './styles/global.css';
import App from './App';

const root = document.getElementById('root');
if (!root) {
  throw new Error('root element missing');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
