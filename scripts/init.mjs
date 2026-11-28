#!/usr/bin/env node
// Replaces the template's names with your app's, once, right after you create a repository from
// the template: `npm run init -- --name "My App" --slug my-app --bundle-id com.you.myapp
// --repo you/my-app`. What is not given is asked for when standard input is a terminal.
//
// It changes only files of this project (EDITED_FILES), and all of them or none: every input is
// checked and every new content is built before the first write. It never touches EAS or GitHub
// (no child processes, no network); at the end it prints the steps that are left to you.
// A second run stops without writing ("already initialized").
//
// The exit code is 0 on success (and for --help), 1 otherwise.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** The template's values that init replaces. */
const DEFAULT_NAME = 'Starter';
const DEFAULT_SLUG = 'starter';
const DEFAULT_BUNDLE_ID = 'com.example.starter';
const DEFAULT_PACKAGE = 'agentic-expo-starter';

/** The files init changes, in the order it writes them. */
export const EDITED_FILES = [
  'app.json',
  'package.json',
  'package-lock.json',
  'src/app/_layout.tsx',
  'README.md',
  'README.ja.md',
];

const TEMP_SUFFIX = '.init-tmp';
const NOTHING_CHANGED = 'Nothing was changed.';

export const USAGE = `Usage: npm run init -- --name "<app name>" --slug <slug> --bundle-id <id> --repo <owner>/<name>

  --name       the app's name on the home screen and in the header (at most 50 characters)
  --slug       the Expo slug, also the URL scheme: lowercase letters, digits and hyphens, e.g. my-app
  --bundle-id  the iOS bundle identifier, also the Android package, e.g. com.yourname.myapp
  --repo       your GitHub repository, owner/name; the name becomes the npm package name

Options that are not given are asked for when this runs in a terminal.`;

/**
 * @typedef {{ name: string, slug: string, bundleId: string, repo: string }} Input
 * @typedef {keyof Input} Key
 * @typedef {{ file: string, path: string, original: string, content: string }} FileChange
 * @typedef {{
 *   writeFileSync: (path: string, data: string) => void,
 *   renameSync: (from: string, to: string) => void,
 *   rmSync: (path: string, options: { force: boolean }) => void,
 * }} WriteFs
 */

/** @type {readonly { key: Key, option: string, prompt: string }[]} */
const FIELDS = [
  { key: 'name', option: '--name', prompt: 'App name (on the home screen, e.g. My App)' },
  { key: 'slug', option: '--slug', prompt: 'Slug and URL scheme (lowercase, e.g. my-app)' },
  {
    key: 'bundleId',
    option: '--bundle-id',
    prompt: 'iOS bundle identifier and Android package (e.g. com.yourname.myapp)',
  },
  { key: 'repo', option: '--repo', prompt: 'GitHub repository (owner/name)' },
];

/**
 * @param {readonly string[]} args
 * @returns {{ ok: true, help: boolean, values: Partial<Input> } | { ok: false, message: string }}
 */
export function parseInput(args) {
  try {
    const { values } = parseArgs({
      args: [...args],
      options: {
        name: { type: 'string' },
        slug: { type: 'string' },
        'bundle-id': { type: 'string' },
        repo: { type: 'string' },
        help: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    });
    /** @type {Partial<Input>} */
    const input = {};
    if (values.name !== undefined) input.name = values.name;
    if (values.slug !== undefined) input.slug = values.slug;
    if (values['bundle-id'] !== undefined) input.bundleId = values['bundle-id'];
    if (values.repo !== undefined) input.repo = values.repo;
    return { ok: true, help: values.help === true, values: input };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

// Control characters and line or paragraph separators: a name is one line
const NOT_ONE_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const MAX_NAME_LENGTH = 50;

/**
 * @param {string} value
 * @returns {string | undefined} what is wrong, or undefined
 */
export function validateName(value) {
  const name = value.trim();
  if (name === '') return 'is empty';
  if (NOT_ONE_LINE.test(name)) return 'must be one line, without control characters';
  // A backslash would need escaping in the TypeScript string, and no app name needs one
  if (name.includes('\\')) return 'must not contain a backslash';
  if ([...name].length > MAX_NAME_LENGTH) return `must be at most ${MAX_NAME_LENGTH} characters`;
  if (name.toLowerCase() === DEFAULT_NAME.toLowerCase()) return 'is the template default';
  return undefined;
}

// A URL scheme starts with a letter, so the slug does too
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * @param {string} slug
 * @returns {string | undefined}
 */
export function validateSlug(slug) {
  if (!SLUG.test(slug)) {
    return 'must be a slug: lowercase letters, digits and single hyphens, starting with a letter (it is also the URL scheme)';
  }
  if (slug === DEFAULT_SLUG) return 'is the template default';
  return undefined;
}

// Allowed in both an iOS bundle identifier (letters, digits, "-", ".") and an Android package
// (letters, digits, "_", each segment starting with a letter), as Expo CLI checks them
// (validateApplicationId in @expo/cli)
const BUNDLE_SEGMENT = /^[A-Za-z][A-Za-z0-9]*$/;

// Android rejects a package with a Java keyword as a segment (the list Expo CLI uses)
const JAVA_KEYWORDS = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double ' +
    'else enum extends final finally float for goto if implements import instanceof int ' +
    'interface long native new package private protected public return short static strictfp ' +
    'super switch synchronized this throw throws transient try void volatile while true false null'
  ).split(' '),
);

/**
 * @param {string} id
 * @returns {string | undefined}
 */
export function validateBundleId(id) {
  const segments = id.split('.');
  if (segments.length < 2 || !segments.every((s) => BUNDLE_SEGMENT.test(s))) {
    return 'must be a bundle ID: two or more segments separated by ".", each a letter followed by letters or digits';
  }
  const keyword = segments.find((s) => JAVA_KEYWORDS.has(s));
  if (keyword !== undefined) return `has the Java keyword "${keyword}", which Android rejects`;
  // Google Play rejects com.example, and the template's own ID is in it
  if (id.toLowerCase().startsWith('com.example.')) return 'must not be in com.example';
  return undefined;
}

// owner/name. GitHub user and organization names: letters, digits and single hyphens between
// them, at most 39. Repository names: letters, digits, ".", "_" and "-", at most 100
const REPO = /^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}\/[A-Za-z0-9._-]{1,100}$/;
const NOT_NPM_NAMES = new Set(['node_modules', 'favicon.ico']);

/**
 * @param {string} repo
 * @returns {string | undefined}
 */
export function validateRepo(repo) {
  const name = repoName(repo);
  if (!REPO.test(repo) || name === '.' || name === '..') {
    return 'must be a GitHub repo as owner/name';
  }
  const packageName = name.toLowerCase();
  if (/^[._]/.test(packageName) || NOT_NPM_NAMES.has(packageName)) {
    return `gives "${packageName}", which npm does not accept as a package name`;
  }
  if (packageName === DEFAULT_PACKAGE) return 'is the template name';
  return undefined;
}

/**
 * The part after the slash of owner/name.
 * @param {string} repo
 * @returns {string}
 */
function repoName(repo) {
  return repo.slice(repo.indexOf('/') + 1);
}

/** @type {Record<Key, (value: string) => string | undefined>} */
const VALIDATORS = {
  name: validateName,
  slug: validateSlug,
  bundleId: validateBundleId,
  repo: validateRepo,
};

/**
 * A TypeScript string literal for the value, quoted as Prettier with singleQuote prints it: single
 * quotes unless the value has more single than double quotes. The value has no backslash.
 * @param {string} value
 * @returns {string}
 */
export function toTsString(value) {
  const singles = value.split("'").length;
  const doubles = value.split('"').length;
  const quote = singles > doubles ? '"' : "'";
  return `${quote}${value.replaceAll(quote, `\\${quote}`)}${quote}`;
}

/**
 * @param {string} search
 * @param {string} replacement
 * @param {number} count how many times the template has `search`
 * @returns {{ search: string, replacement: string, count: number }}
 */
function edit(search, replacement, count = 1) {
  return { search, replacement, count };
}

/**
 * The replacements in each file. Each search text must appear exactly `count` times, or the file
 * is not the template's and nothing is written. Plain text replacements keep the formatting.
 * @param {Input} input
 */
function editsFor(input) {
  const name = repoName(input.repo);
  const packageName = JSON.stringify(name.toLowerCase());
  const json = JSON.stringify;
  const heading = edit(`# ${DEFAULT_PACKAGE}`, `# ${name}`);
  return {
    'app.json': [
      edit(`"name": ${json(DEFAULT_NAME)}`, `"name": ${json(input.name)}`),
      edit(`"slug": ${json(DEFAULT_SLUG)}`, `"slug": ${json(input.slug)}`),
      edit(`"scheme": ${json(DEFAULT_SLUG)}`, `"scheme": ${json(input.slug)}`),
      edit(
        `"bundleIdentifier": ${json(DEFAULT_BUNDLE_ID)}`,
        `"bundleIdentifier": ${json(input.bundleId)}`,
      ),
      edit(`"package": ${json(DEFAULT_BUNDLE_ID)}`, `"package": ${json(input.bundleId)}`),
    ],
    'package.json': [edit(`"name": ${json(DEFAULT_PACKAGE)}`, `"name": ${packageName}`)],
    // The top-level name and the root package's
    'package-lock.json': [edit(`"name": ${json(DEFAULT_PACKAGE)}`, `"name": ${packageName}`, 2)],
    'src/app/_layout.tsx': [
      edit(
        `const TITLE = ${toTsString(DEFAULT_NAME)};`,
        `const TITLE = ${toTsString(input.name)};`,
      ),
    ],
    'README.md': [heading],
    'README.ja.md': [heading],
  };
}

/**
 * Builds the new content of every file, without writing.
 * @param {string} root
 * @param {Input} input valid input
 * @returns {{ ok: true, files: FileChange[] } | { ok: false, message: string }}
 */
export function planChanges(root, input) {
  /** @type {FileChange[]} */
  const files = [];
  for (const [file, edits] of Object.entries(editsFor(input))) {
    const path = join(root, file);
    let original;
    try {
      original = readFileSync(path, 'utf8');
    } catch (error) {
      return { ok: false, message: `Could not read ${file}: ${errorMessage(error)}` };
    }
    let content = original;
    for (const { search, replacement, count } of edits) {
      const pieces = content.split(search);
      if (pieces.length - 1 !== count) {
        return {
          ok: false,
          message: `${file} does not look like the template's: expected ${search} ${count} time(s), found it ${pieces.length - 1}.`,
        };
      }
      content = pieces.join(replacement);
    }
    files.push({ file, path, original, content });
  }
  return { ok: true, files };
}

/** @type {WriteFs} */
const realFs = { writeFileSync, renameSync, rmSync };

/**
 * Writes every file or none: first a temporary copy next to each, then renames them over the
 * originals. If any step fails, the files already replaced get their original content back.
 * @param {readonly FileChange[]} files
 * @param {WriteFs} fs
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function applyChanges(files, fs = realFs) {
  /** @type {FileChange[]} */
  const replaced = [];
  try {
    for (const f of files) fs.writeFileSync(f.path + TEMP_SUFFIX, f.content);
    for (const f of files) {
      fs.renameSync(f.path + TEMP_SUFFIX, f.path);
      replaced.push(f);
    }
    return { ok: true };
  } catch (error) {
    /** @type {string[]} */
    const notRestored = [];
    for (const f of replaced) {
      try {
        fs.writeFileSync(f.path, f.original);
      } catch {
        notRestored.push(f.file);
      }
    }
    // A failure here must not hide the one above: each copy is tried, and the ones left are named
    /** @type {string[]} */
    const notRemoved = [];
    for (const f of files) {
      try {
        fs.rmSync(f.path + TEMP_SUFFIX, { force: true });
      } catch {
        notRemoved.push(f.file + TEMP_SUFFIX);
      }
    }
    const message = [`Could not write the files: ${errorMessage(error)}.`];
    message.push(
      notRestored.length === 0
        ? NOTHING_CHANGED
        : `Could not restore ${notRestored.join(', ')}; get them back with git checkout.`,
    );
    if (notRemoved.length > 0) {
      message.push(`Could not remove ${notRemoved.join(', ')}; delete them by hand.`);
    }
    return { ok: false, message: message.join(' ') };
  }
}

/**
 * What is left to do by hand, from README.md ("Getting started") and docs/eas-build.md.
 * @param {Input} input
 * @returns {string[]}
 */
export function nextSteps(input) {
  return [
    'Next steps (README.md "Getting started", docs/eas-build.md):',
    '1. Check the changes (git diff, npm run check), then commit them.',
    `2. Push to https://github.com/${input.repo} (check the remote with git remote -v).`,
    '3. On GitHub, create the labels in-progress, needs-decision, ready and human-approved',
    '   (guard-files.yml), and enhancement, bug, decision and chore (Issue templates). In the',
    '   security settings, enable Dependabot alerts and Dependabot security updates.',
    '4. For EAS builds (you, not the agent): install EAS CLI at the version in eas.json, then',
    '   eas login and eas init. Copy the project ID into EAS_PROJECT_ID on your machine and in the',
    '   EAS environment variables (development, preview), then undo the change eas init made with',
    '   git checkout -- app.json (app.config.ts adds the ID from EAS_PROJECT_ID). Commit first, or',
    '   that also undoes this init.',
  ];
}

/**
 * @param {{
 *   args: readonly string[],
 *   root: string,
 *   isTTY: boolean,
 *   ask: (prompt: string) => Promise<string | undefined>,
 *   log: (line: string) => void,
 *   error: (line: string) => void,
 *   fs?: WriteFs,
 * }} options
 * @returns {Promise<number>} the exit code
 */
export async function runInit({ args, root, isTTY, ask, log, error, fs = realFs }) {
  const parsed = parseInput(args);
  if (!parsed.ok) {
    error(`${parsed.message}\n\n${USAGE}`);
    return 1;
  }
  if (parsed.help) {
    log(USAGE);
    return 0;
  }

  const state = readBundleId(root);
  if (!state.ok) {
    error(`${state.message} ${NOTHING_CHANGED}`);
    return 1;
  }
  if (state.bundleId !== DEFAULT_BUNDLE_ID) {
    error(
      `This project is already initialized: app.json's bundle identifier is ${state.bundleId}, not the template's. ${NOTHING_CHANGED}`,
    );
    return 1;
  }

  const values = parsed.values;
  const missing = FIELDS.filter((f) => values[f.key] === undefined);
  if (missing.length > 0 && !isTTY) {
    error(`Missing ${missing.map((f) => f.option).join(', ')}. ${NOTHING_CHANGED}\n\n${USAGE}`);
    return 1;
  }
  // Asks, in order, for each value that is missing. `ask` gives undefined at the end of the input
  for (const { key, prompt } of FIELDS) {
    const value = values[key] ?? (await ask(`${prompt}: `));
    if (value === undefined) {
      error(`The input ended before every value was given. ${NOTHING_CHANGED}`);
      return 1;
    }
    values[key] = value.trim();
  }
  const input = /** @type {Input} */ (values);

  /** @type {string[]} */
  const problems = [];
  for (const { key, option } of FIELDS) {
    const problem = VALIDATORS[key](input[key]);
    if (problem !== undefined) problems.push(`${option} ${JSON.stringify(input[key])} ${problem}`);
  }
  if (problems.length > 0) {
    error([...problems, NOTHING_CHANGED].join('\n'));
    return 1;
  }

  const plan = planChanges(root, input);
  if (!plan.ok) {
    error(`${plan.message} ${NOTHING_CHANGED}`);
    return 1;
  }
  const result = applyChanges(plan.files, fs);
  if (!result.ok) {
    error(result.message);
    return 1;
  }
  log(`Initialized ${input.name}. Changed: ${plan.files.map((f) => f.file).join(', ')}.`);
  log('');
  for (const line of nextSteps(input)) log(line);
  return 0;
}

/**
 * @param {string} root
 * @returns {{ ok: true, bundleId: unknown } | { ok: false, message: string }}
 */
function readBundleId(root) {
  try {
    /** @type {{ expo?: { ios?: { bundleIdentifier?: unknown } } }} */
    const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'));
    return { ok: true, bundleId: app.expo?.ios?.bundleIdentifier };
  } catch (error) {
    return { ok: false, message: `Could not read app.json: ${errorMessage(error)}.` };
  }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * What main uses of a node:readline Interface: it shows each question with setPrompt and prompt,
 * and reads the answers as the lines of one stream. Once the input has ended, the interface closes
 * itself, and prompt would throw.
 * @typedef {{
 *   on: (event: 'close', listener: () => void) => unknown,
 *   setPrompt: (prompt: string) => void,
 *   prompt: () => void,
 *   close: () => void,
 *   [Symbol.asyncIterator]: () => AsyncIterator<string, undefined>,
 * }} Prompter
 * @typedef {(options: { input: NodeJS.ReadableStream, output: NodeJS.WritableStream }) => Prompter}
 *   OpenPrompter
 */

/**
 * The command line: runInit on the project this script is in (the parent of `scriptDir`). In a
 * terminal it opens the prompt on the first question only, and always closes it at the end.
 * Each answer is the next line of one line stream, so answers pasted together are kept, in order;
 * the end of the input (Ctrl+D) gives no answer, and runInit stops without writing.
 * @param {{
 *   args: readonly string[],
 *   scriptDir: string,
 *   stdin: NodeJS.ReadableStream & { isTTY?: boolean },
 *   stdout: NodeJS.WritableStream,
 *   log: (line: string) => void,
 *   error: (line: string) => void,
 *   createInterface: OpenPrompter,
 * }} options
 * @returns {Promise<number>} the exit code
 */
export async function main({ args, scriptDir, stdin, stdout, log, error, createInterface: open }) {
  /** @type {Prompter | undefined} */
  let prompter;
  /** @type {AsyncIterator<string, undefined> | undefined} */
  let lines;
  let closed = false;
  try {
    return await runInit({
      args,
      root: join(scriptDir, '..'),
      isTTY: stdin.isTTY === true,
      ask: async (prompt) => {
        if (prompter === undefined) {
          prompter = open({ input: stdin, output: stdout });
          prompter.on('close', () => {
            closed = true;
          });
          // Made right after the prompt opens, so that it keeps every line that comes before it is
          // asked for. After the end of the input it still gives the lines that came before it
          lines = prompter[Symbol.asyncIterator]();
        }
        if (!closed) {
          prompter.setPrompt(prompt);
          prompter.prompt();
        }
        // At the end of the input the value is undefined
        return (await /** @type {AsyncIterator<string, undefined>} */ (lines).next()).value;
      },
      log,
      error,
    });
  } finally {
    prompter?.close();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = await main({
    args: process.argv.slice(2),
    scriptDir: import.meta.dirname,
    stdin: process.stdin,
    stdout: process.stdout,
    log: (line) => {
      console.log(line);
    },
    error: (line) => {
      console.error(line);
    },
    createInterface,
  });
}
