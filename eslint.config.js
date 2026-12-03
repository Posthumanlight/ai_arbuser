// Flat ESLint config. Package boundaries from docs/architecture/overview.md are enforced here.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const restrict = (paths, patterns) => ({
  'no-restricted-imports': ['error', { paths, patterns }],
});

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', 'test-results/**', 'playwright-report/**', '.superpowers/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['packages/shared/**/*.ts'],
    rules: restrict(
      ['three', 'colyseus', '@arena/server', '@arena/client', '@arena/visuals'].map((name) => ({
        name,
        message: 'packages/shared must stay pure (no rendering, networking or app imports).',
      })),
      [{ group: ['@colyseus/*', 'node:*'], message: 'packages/shared must stay pure.' }],
    ),
  },
  {
    // Determinism: the sim takes time and randomness from ctx (tick, seeded RNG), never globals.
    files: ['packages/shared/src/sim/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use the seeded RNG; the sim must be deterministic.' },
        { object: 'Date', property: 'now', message: 'Use ctx.tick/ctx.dt; the sim must be deterministic.' },
      ],
    },
  },
  {
    // Client-only building blocks (ADR 0012): three + @arena/shared's public API, never apps, servers or sim internals.
    files: ['packages/visuals/**/*.ts'],
    rules: restrict(
      ['colyseus', '@arena/server', '@arena/client'].map((name) => ({
        name,
        message: 'packages/visuals may import three and @arena/shared only (no apps or networking).',
      })),
      [
        { group: ['@colyseus/*', 'node:*'], message: 'packages/visuals is client-only rendering code.' },
        { group: ['@arena/shared/*', '**/shared/src/**', '**/apps/**'], message: "Import @arena/shared's public API, never its internals or apps." },
      ],
    ),
  },
  {
    files: ['apps/server/**/*.ts'],
    rules: restrict(
      ['three', '@arena/client', '@arena/visuals'].map((name) => ({ name, message: 'Server must not import client/rendering code.' })),
      [],
    ),
  },
  {
    files: ['apps/client/**/*.ts', 'apps/client/**/*.tsx'],
    rules: restrict(
      ['colyseus', '@colyseus/core', '@arena/server'].map((name) => ({ name, message: 'Client must not import server code.' })),
      [],
    ),
  },
);
