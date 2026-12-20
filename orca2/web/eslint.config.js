import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import noInlineStyle from './src/eslint/no-inline-style.js';

export default tseslint.config(
  { ignores: ['dist', '_shots', 'node_modules'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    settings: { react: { version: '18.3' } },
    plugins: { react, 'react-hooks': reactHooks, orca: { rules: { 'no-inline-style': noInlineStyle } } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'orca/no-inline-style': 'error',
      'react/jsx-key': 'error',
      'react/no-danger': 'off',
      'no-restricted-syntax': ['error', {
        selector: "MemberExpression[property.name='style'][object.type!='ThisExpression']",
        message: 'No element.style writes: toggle a class or set a CSS variable via el.style.setProperty("--name", v) in a helper (src/lib/cssVars.ts).',
      }],
    },
  },
);
