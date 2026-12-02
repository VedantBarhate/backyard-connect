import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['**/dist/**', '**/coverage/**', '**/test-results/**', '**/playwright-report/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // Sibling modules are consumed through their package exports.
    files: ['packages/*/src/**/*.ts', 'adapters/*/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(?:.*(?:/(?:packages|adapters)/|@backyard-connect/[^/]+/(?:src|dist)/)|(?:\\.\\./){2,}[^/]+/(?:src|dist)/)',
          message: 'Import public workspace entry points.',
        }],
      }],
    },
  },
);
