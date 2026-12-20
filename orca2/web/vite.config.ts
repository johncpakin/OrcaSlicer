import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './': every asset URL in dist is relative, so the SPA works when orca2d serves it from
// http://127.0.0.1:<port>/ and when a file:-based plugin page pulls it in (BLUEPRINT §4.1).
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0, sourcemap: true },
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
});
