import js from '@eslint/js';
import ts from 'typescript-eslint';
export default [js.configs.recommended, ...ts.configs.recommended, {
  files: ['dashboard/*.js'],
  languageOptions: { globals: { document:'readonly', fetch:'readonly', setInterval:'readonly', AbortSignal:'readonly' } }
}, {
  files: ['lab/*.mjs'],
  languageOptions: { globals: {
    Buffer: 'readonly', process: 'readonly', console: 'readonly', setTimeout: 'readonly',
    clearTimeout: 'readonly', setInterval: 'readonly'
  } }
}];
