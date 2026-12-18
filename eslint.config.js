// Flat config. The restrictions below are the walls from docs/constraints.md §12.1 and docs/dependencies.md §8.2.
// Note: for one rule, a later config block replaces an earlier one for the same files (no merging), so each
// block lists all the options of its rule.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Any import whose specifier does not start with "." (a package, `node:*`, `@forge/*`, `react`, `@veil/*`).
const NON_RELATIVE = '[source.value=/^[^.]/]';

export default defineConfig(
  globalIgnores(['**/node_modules/**', 'docs/**', 'film/**', 'spikes/**', '.remember/**', '.claude/**', 'circuits/build/**', '**/dist/**', '**/coverage/**', 'static/*/build/**']),
  js.configs.recommended,
  tseslint.configs.recommended,

  // No default exports in any package.
  {
    files: ['packages/**/*.ts'],
    rules: {
      'no-restricted-exports': [
        'error',
        {
          restrictDefaultExports: {
            direct: true,
            named: true,
            defaultFrom: true,
            namedFrom: true,
            namespaceFrom: true,
          },
        },
      ],
    },
  },

  // P-8 core purity: relative imports only; no clock, randomness, network, console; no `any`.
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-syntax': [
        'error',
        ...['ImportDeclaration', 'ExportAllDeclaration', 'ExportNamedDeclaration', 'ImportExpression'].map(
          (node) => ({
            selector: `${node}${NON_RELATIVE}`,
            message:
              'Core imports only relative paths: no packages, no node:*, no @forge/*, no react (constraints §12.1, P-8).',
          }),
        ),
        { selector: 'ImportExpression', message: 'Core has no dynamic imports (P-8).' },
        { selector: "CallExpression[callee.name='require']", message: 'Core has no require (P-8).' },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'Date', message: 'Core is pure. Pass time in.' },
        { name: 'fetch', message: 'Core is pure. No network.' },
        { name: 'console', message: 'Core is pure. No logging (constraints §5).' },
        { name: 'process', message: 'Core is pure. No environment.' },
        { name: 'performance', message: 'Core is pure. Pass time in.' },
        { name: 'crypto', message: 'Core is pure. Pass randomness and hashes in.' },
        { name: 'globalThis', message: 'Core is pure. No reaching for globals.' },
        { name: 'window', message: 'Core is pure.' },
        { name: 'document', message: 'Core is pure.' },
        { name: 'localStorage', message: 'Core is pure. No storage.' },
        { name: 'sessionStorage', message: 'Core is pure. No storage.' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Core is pure. Pass randomness in.' },
      ],
    },
  },

  // Backend: never evaluates probes, never parses data (constraints §12.1).
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@veil/core',
              importNames: ['evaluate'],
              message: 'The backend must never evaluate probes over data.',
            },
          ],
          patterns: [
            {
              group: ['@veil/parsers', '@veil/parsers/*', '**/packages/parsers', '**/packages/parsers/**'],
              message: 'The backend must never import the parsers.',
            },
            { group: ['**/probe/evaluator', '**/probe/evaluator.*'], message: 'The backend must never evaluate probes over data.' },
          ],
        },
      ],
    },
  },

  // Browser bundles: no provider adapters, no secret store, no provider keys (I-8).
  {
    files: ['static/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/agent/providers', '**/src/agent/providers/**', '**/src/store/secrets*'],
              message: 'No provider code or secret store in browser code (I-8).',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: 'Identifier[name=/_API_KEY$/]', message: 'No provider keys in browser code (I-8).' },
        { selector: 'Literal[value=/_API_KEY/]', message: 'No provider keys in browser code (I-8).' },
        { selector: 'TemplateElement[value.raw=/_API_KEY/]', message: 'No provider keys in browser code (I-8).' },
      ],
    },
  },

  // Tests are guarantees: never skipped, never focused.
  {
    files: ['test/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['it', 'test', 'describe', 'suite'].flatMap((object) =>
          ['skip', 'only', 'skipIf'].map((property) => ({
            object,
            property,
            message: 'Tests are guarantees: no .skip, .only or .skipIf (constraints §12.1).',
          })),
        ),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name=/^(xit|xtest|xdescribe|fit|fdescribe)$/]",
          message: 'Tests are guarantees: no xit, xtest, xdescribe, fit or fdescribe (constraints §12.1).',
        },
      ],
    },
  },
);
