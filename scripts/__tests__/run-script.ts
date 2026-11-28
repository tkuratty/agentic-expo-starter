import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';

// Runs a script's command line in the test process, by importing it as if node had started it
// (process.argv[1] names the script). mutator cannot see what a child process runs, so the CLIs that
// mutation testing covers (mutator.config.json) are also tested this way, next to their
// spawnSync tests.
//
// - The environment holds only `env` and NODE_ENV=test, as the spawnSync tests give.
// - `stdin` is what reading file descriptor 0 with node:fs returns, as with spawnSync({ input }).
// - The global fetch is `fetch`, or one that fails: a test never reaches the network.
// - `entry` replaces process.argv[1], to import the script as node would when it started another
//   file (a path) or no file (null).

export type ScriptRun = {
  /** process.exitCode after the run: undefined (0) or the code the script set. */
  exitCode: number | string | undefined;
  stdout: string;
  stderr: string;
};

type Options = {
  args?: readonly string[];
  env?: Record<string, string>;
  stdin?: string;
  fetch?: typeof globalThis.fetch;
  entry?: string | null;
};

const noNetwork = () => Promise.reject(new Error('the test gave no fetch'));

export async function runScript(script: string, options: Options = {}): Promise<ScriptRun> {
  return (await load(script, options)).run;
}

// Imports a script from a test the way another file would (process.argv[1] is this file), with
// standard input, fetch and the output replaced as above. A test that imports a script statically
// would let a broken entry check run the CLI on the test's own standard input, and wait there.
export async function importScript(script: string): Promise<unknown> {
  return (await load(script, { entry: import.meta.filename })).module;
}

async function load(
  script: string,
  options: Options,
): Promise<{ run: ScriptRun; module: unknown }> {
  const { args = [], env = {}, stdin = '', fetch = noNetwork, entry = script } = options;
  const saved = { argv: process.argv, env: process.env, exitCode: process.exitCode };
  const stdout: string[] = [];
  const stderr: string[] = [];
  const line =
    (out: string[]) =>
    (...values: unknown[]) => {
      out.push(`${values.map(String).join(' ')}\n`);
    };
  const spies = [
    vi.spyOn(console, 'log').mockImplementation(line(stdout)),
    vi.spyOn(console, 'error').mockImplementation(line(stderr)),
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    }),
  ];
  try {
    process.argv = entry === null ? [process.execPath] : [process.execPath, entry, ...args];
    process.env = { NODE_ENV: 'test', ...env };
    process.exitCode = undefined;
    vi.stubGlobal('fetch', fetch);
    vi.resetModules();
    vi.doMock('node:fs', async (importOriginal) => {
      const fs = await importOriginal<typeof import('node:fs')>();
      const readFileSync = ((file: unknown, encoding: unknown) =>
        file === 0
          ? readStdin(stdin, encoding)
          : fs.readFileSync(file as string, encoding as undefined)) as typeof fs.readFileSync;
      return { ...fs, readFileSync, default: { ...fs, readFileSync } };
    });
    const module: unknown = await import(pathToFileURL(script).href);
    const run = { exitCode: process.exitCode, stdout: stdout.join(''), stderr: stderr.join('') };
    return { run, module };
  } finally {
    vi.doUnmock('node:fs');
    vi.unstubAllGlobals();
    for (const spy of spies) spy.mockRestore();
    process.argv = saved.argv;
    process.env = saved.env;
    process.exitCode = saved.exitCode;
  }
}

// What readFileSync(0, encoding) gives for this input: a string for an encoding, a Buffer otherwise.
function readStdin(input: string, encoding: unknown): string | Buffer {
  const buffer = Buffer.from(input);
  return typeof encoding === 'string' && encoding !== ''
    ? buffer.toString(encoding as BufferEncoding)
    : buffer;
}
