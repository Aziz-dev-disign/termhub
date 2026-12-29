import { detectOs } from '@renderer/lib/platform';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Fonts are bundled locally (CSP forbids remote resources).
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
// Medium terminal font weight (Settings lot 2).
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import '@xterm/xterm/css/xterm.css';
import './styles/globals.css';

import { App } from './App';
import { bootstrapLanguage } from './stores/language-store';
import { bootstrapUiAppearance } from './stores/ui-appearance-store';

// Settings lot 4: apply the last application appearance before the first
// render (no flash of the dark theme when light is chosen). Main's state
// replaces it as soon as App loads it.
bootstrapUiAppearance();
// Window chrome: the 78px inset for the macOS traffic lights only applies on macOS.
document.documentElement.dataset.platform = /Mac|iPhone|iPad/.test(navigator.userAgent) ? 'darwin' : 'other';
document.documentElement.dataset.os = detectOs(navigator.userAgent);
// Settings lot 6: the last interface language, before the first render.
bootstrapLanguage();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('TermHub: #root element not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
