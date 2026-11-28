import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

// Tests of the logic that does not depend on the device (src/domain, scripts/).
// If you need tests of React Native screens, add jest-expo.
export default defineConfig({
  // The tsconfig that Vite's transform (oxc) reads, for every file. tsconfig.json excludes the
  // tests, so without this Vite looks further up for a tsconfig that includes them. In a nested
  // worktree (.claude/worktrees/<name>/) it finds the outer checkout's tsconfig.json, whose
  // `extends: expo/tsconfig.base` fails when the outer checkout has no node_modules, or is stale.
  // An absolute path, so that it does not depend on the directory Vitest runs from
  tsconfig: fileURLToPath(new URL('./tsconfig.test.json', import.meta.url)),
  resolve: {
    // The `@/` paths of tsconfig.json, so that tests can load files under src/ that import with them.
    // Only `@/`, not `@scope/` packages
    alias: [{ find: /^@\//, replacement: fileURLToPath(new URL('./src/', import.meta.url)) }],
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // Vitest does not read .gitignore. The git worktrees of subagents run with
    // isolation: worktree hold copies of the tests
    exclude: [...configDefaults.exclude, '.claude/worktrees/**'],
    environment: 'node',
  },
});
