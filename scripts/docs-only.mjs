#!/usr/bin/env node
// Tells CI whether a pull request changes only documentation, so the browser test and the mutation
// test can be skipped. Documentation is a file under docs/ or a file whose name ends in .md. When
// unsure (no file at all, a name that is not documentation) the answer is false, and CI runs
// everything.
//
// This is a guard file (GUARD_FILES in scripts/guard-check.mjs): CI runs the PR's own copy of this
// file, so a PR could rewrite it to skip the tests. A PR that changes it needs a person's review.
//
// Usage: git diff --name-only --no-renames -z HEAD^1 HEAD | node scripts/docs-only.mjs
//        node scripts/docs-only.mjs <file>...
// Prints "true" or "false". Standard input is split on NUL when it has one (git diff -z), otherwise
// on newlines.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function isDocsPath(path) {
  return path.startsWith('docs/') || path.endsWith('.md');
}

export function isDocsOnly(files) {
  return files.length > 0 && files.every(isDocsPath);
}

export function parseFileList(text) {
  const parts = text.includes('\0')
    ? text.split('\0')
    : text.split('\n').map((line) => line.replace(/\r$/, ''));
  return parts.filter((part) => part !== '');
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  const args = process.argv.slice(2);
  const files = args.length > 0 ? args : parseFileList(readFileSync(0, 'utf8'));
  process.stdout.write(`${String(isDocsOnly(files))}\n`);
}
