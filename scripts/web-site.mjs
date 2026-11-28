#!/usr/bin/env node
// Exports the app for the web (expo export --platform web) and serves the exported files.
// npm run test:e2e uses it (playwright.config.ts).
//
// Usage:
//   node scripts/web-site.mjs export <dir>          export to <dir>
//   node scripts/web-site.mjs serve <dir> <port>    serve <dir> on 127.0.0.1:<port> (until stopped)

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** Exports to siteDir with expo export --platform web. False when it fails */
export function exportSite(siteDir, log = (message) => console.log(`[web-site] ${message}`)) {
  const root = process.cwd();
  log(`Exporting for the web (expo export --platform web -> ${relative(root, siteDir)})`);
  // Run the expo CLI file (bin.expo in expo's package.json, the same file npx expo runs) with
  // node instead of npx: npx is a .cmd on Windows and needs a shell, and shell with an argument
  // array prints DEP0190 and passes the arguments unescaped
  const result = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules', 'expo', 'bin', 'cli'),
      'export',
      '--platform',
      'web',
      '--output-dir',
      relative(root, siteDir),
    ],
    { stdio: 'inherit' },
  );
  return result.status === 0;
}

export function hasSite(siteDir) {
  return existsSync(join(siteDir, 'index.html'));
}

/**
 * Serves the exported files. A path that does not exist gets index.html (the app does the routing).
 * Port 0 picks a free port. A port in use fails, so the tests never use another server
 */
export function startServer(siteDir, port = 0) {
  const site = resolve(siteDir);
  const index = join(site, 'index.html');
  const server = createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      // A malformed escape such as /%E0 throws URIError; answer it instead of stopping the server
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }
    const candidate = resolve(site, `.${pathname}`);
    const inside = candidate === site || candidate.startsWith(site + sep);
    const file =
      inside && existsSync(candidate) && statSync(candidate).isFile() ? candidate : index;
    res.setHeader(
      'Content-Type',
      CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    );
    res.end(readFileSync(file));
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        rejectServer(new Error('no server address'));
        return;
      }
      resolveServer({ server, origin: `http://127.0.0.1:${String(address.port)}` });
    });
  });
}

async function cli([command, dir, port]) {
  if (command === 'export' && dir !== undefined) {
    if (!exportSite(resolve(dir))) {
      console.error('[web-site] The export failed');
      process.exit(1);
    }
    return;
  }
  if (command === 'serve' && dir !== undefined && port !== undefined) {
    if (!hasSite(dir)) {
      console.error(`[web-site] ${join(dir, 'index.html')} does not exist. Export first`);
      process.exit(1);
    }
    try {
      const { origin } = await startServer(dir, Number(port));
      console.log(`[web-site] Serving ${dir} on ${origin}`);
    } catch (error) {
      console.error(`[web-site] Could not start serving: ${String(error)}`);
      process.exit(1);
    }
    return;
  }
  console.error('[web-site] Usage: export <dir> | serve <dir> <port>');
  process.exit(2);
}

// Only when node runs this file. Node resolves symlinks in import.meta.url but not in
// process.argv[1], so both sides are compared as real paths. existsSync is false for a missing
// argv[1] (undefined) too.
const entry = process.argv[1];
if (existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  await cli(process.argv.slice(2));
}
