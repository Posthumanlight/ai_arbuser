import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, strictPort: true },
  // Static assets served at the base URL: `npm run assets` writes the processed character models to
  // public/models/characters/<id>.glb (git-ignored), loaded at `${BASE_URL}models/characters/<id>.glb`.
  publicDir: 'public',
  // Preact HUD: automatic JSX runtime from preact (Vite 8 transforms TS/JSX with Oxc).
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
});
