import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { importX } from 'eslint-plugin-import-x';
import vue from 'eslint-plugin-vue';
import tseslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

/**
 * What the compiler does not check: import cycles, `any`, and names left unused in the tests and the scripts too. Not
 * the style of the code. The TypeScript of this folder is only there for ESLint, which does not know yet the version the
 * backend is compiled with.
 */
export default [
  { ignores: ['**/node_modules/', '**/dist/', 'workdir/', 'sample-data/', 'release/', 'test-results/', 'playwright-report/'] },
  {
    files: ['**/*.{ts,mts,mjs,js,vue}'],
    // The second one for the script of the components imported
    languageOptions: { parser: tseslint.parser, parserOptions: { parser: tseslint.parser } },
    linterOptions: { reportUnusedDisableDirectives: true },
    plugins: { '@typescript-eslint': tseslint.plugin, 'import-x': importX },
    settings: {
      // The TypeScript files and the components, whose imports are followed
      'import-x/extensions': ['.ts', '.vue', '.mjs', '.js'],
      'import-x/parsers': { '@typescript-eslint/parser': ['.ts'], 'vue-eslint-parser': ['.vue'] },
      'import-x/resolver-next': [createTypeScriptImportResolver({ noWarnOnMultipleProjects: true, project: ['backend/tsconfig.json', 'frontend/tsconfig.app.json'] })],
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      'import-x/no-cycle': 'error',
      'import-x/no-duplicates': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  ...vue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: { parser: vueParser, parserOptions: { parser: tseslint.parser } },
    rules: { 'vue/no-unused-refs': 'error', 'vue/no-unused-emit-declarations': 'error', 'vue/no-unused-properties': 'error' },
  },
  // The tests send wrong values on purpose, and read answers of any shape
  { files: ['**/test/**', 'e2e/**'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
];
