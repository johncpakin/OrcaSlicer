import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Every look comes from the design system: fonts, tokens (generated from tokens.json), component styles.
import '@orca2/design-system/fonts.css';
import '@orca2/design-system/tokens.css';
import '@orca2/design-system/styles.css';
import { App } from './App';

// Orca gives plugin pages default element styles (green buttons, bordered inputs) meant for unstyled pages. They are
// unlayered, so they would override the design system's layered rules; this app styles every element itself.
document.getElementById('orca-plugin-defaults')?.remove();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
