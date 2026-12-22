import js from '@eslint/js';
import ts from 'typescript-eslint';
export default [js.configs.recommended, ...ts.configs.recommended, {
  files: ['lab/*.mjs'],
  languageOptions: { globals: {
    Buffer: 'readonly', process: 'readonly', console: 'readonly', setTimeout: 'readonly',
    clearTimeout: 'readonly', setInterval: 'readonly'
  } }
}];
