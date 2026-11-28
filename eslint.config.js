// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const prettierConfig = require('eslint-config-prettier');
const tseslint = require('typescript-eslint');
const globals = require('globals');

// The domain layer does not depend on the device or the UI, so it can be tested anywhere
// (Linux CI, cloud sessions) and mutation-tested.
const domainRestrictedImports = [
  {
    group: ['react', 'react-native', 'react-native-*', 'expo', 'expo-*', '@expo/*'],
    message: 'src/domain does not depend on the device or the UI',
  },
];

module.exports = defineConfig([
  expoConfig,
  {
    // Config files and scripts/ run on Node
    files: ['*.js', '*.mjs', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // Strict rules that use type information (TypeScript files only)
    files: ['**/*.ts', '**/*.tsx', '**/*.mts'],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      // Tests use tsconfig.test.json (with Node's types), everything else tsconfig.json
      parserOptions: {
        project: ['./tsconfig.json', './tsconfig.test.json'],
        tsconfigRootDir: __dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    // app.config.ts runs in Node when Expo CLI or EAS CLI resolves the config and is not bundled
    // by Metro, so the rule that keeps process.env inlinable in the app bundle does not apply
    files: ['app.config.ts'],
    rules: {
      'expo/no-dynamic-env-var': 'off',
    },
  },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    rules: {
      'no-console': 'error',
    },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: domainRestrictedImports }],
    },
  },
  {
    // The domain code itself does not use Node's APIs either (the device's JS engine has none).
    // Its tests run on Node (Vitest) and may use them
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/**/__tests__/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...domainRestrictedImports,
            { group: ['node:*'], message: 'src/domain does not depend on Node (tests may)' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'Buffer', message: 'src/domain does not depend on Node' },
        { name: 'process', message: 'src/domain does not depend on Node' },
      ],
    },
  },
  prettierConfig,
  {
    // ESLint does not read .gitignore, so the ignored folders are listed here too.
    // .claude/worktrees/: git worktrees of subagents run with isolation: worktree
    ignores: [
      '.claude/worktrees/*',
      'dist/*',
      'e2e-site/*',
      'test-results/*',
      'playwright-report/*',
      'ios/*',
      'android/*',
      '.expo/*',
      '.mutator/*',
      'node_modules/*',
    ],
  },
]);
