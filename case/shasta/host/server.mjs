#!/usr/bin/env node
// Lightweight dev server for the Mount Shasta zero-triangle voxel world demo.
// Compiles fresh WGSL + scene.json from Term (`case/shasta/code/base.term`) on
// startup unless `--skip-compile` is passed, and serves `host/` on port 4077.

import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const SHASTA_ENTRY = resolve(HOST_DIR, '../code/base.term');
const LINE_JS = resolve(HOST_DIR, '../../../../term/host/line.js');

const args = process.argv.slice(2);
const skipCompile = args.includes('--skip-compile');
const portArg = args.find((a) => a.startsWith('--port='));
const PORT = Number(portArg ? portArg.split('=')[1] : process.env.PORT || 4077);

if (!skipCompile) {
  console.log(`[shasta-server] Compiling WGSL bundle from ${SHASTA_ENTRY}...`);
  execFileSync(process.execPath, [LINE_JS, 'run', SHASTA_ENTRY], {
    stdio: 'inherit',
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const safePath = normalize(join(HOST_DIR, rel));
  if (!safePath.startsWith(HOST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!existsSync(safePath) || statSync(safePath).isDirectory()) {
    res.writeHead(404);
    res.end(`Not found: ${urlPath}`);
    return;
  }
  const mime = MIME[extname(safePath)] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': 'no-store',
  });
  createReadStream(safePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[shasta-server] Live Mount Shasta voxel demo at http://127.0.0.1:${PORT}/`);
});
