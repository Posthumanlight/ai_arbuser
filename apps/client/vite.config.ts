import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, strictPort: true },
  // Preact HUD: automatic JSX runtime from preact (Vite 8 transforms TS/JSX with Oxc).
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
});
