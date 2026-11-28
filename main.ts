import { createReadStream, existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';

const ROOT = import.meta.dirname ?? process.cwd();
const REQUIRED_FILES = ['index.html', 'game.js', 'three.module.js'];

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return bytes + ' bytes';
}

function checkFiles(): boolean {
  let ok = true;
  for (const name of REQUIRED_FILES) {
    const path = join(ROOT, name);
    if (!existsSync(path) || !statSync(path).isFile()) {
      console.error('FAIL  ' + name + ' is missing');
      ok = false;
      continue;
    }
    const size = statSync(path).size;
    if (size === 0) {
      console.error('FAIL  ' + name + ' is empty');
      ok = false;
      continue;
    }
    console.log('OK  ' + name + ' (' + formatSize(size) + ')');
  }
  return ok;
}

function checkGameParses(): boolean {
  const gamePath = join(ROOT, 'game.js');
  if (!existsSync(gamePath)) {
    console.error('FAIL  game.js parse check skipped (file missing)');
    return false;
  }
  const source = readFileSync(gamePath, 'utf8');
  const tmp = join(tmpdir(), 'skyblock-gravity-check-' + process.pid + '.mjs');
  try {
    writeFileSync(tmp, source, 'utf8');
    const result = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
    if (result.status === 0) {
      console.log('OK  game.js parses as an ES module');
      return true;
    }
    const detail = (result.stderr || result.stdout || 'unknown parse error').trim().split('\n').slice(0, 4).join(' | ');
    console.error('FAIL  game.js parse error: ' + detail);
    return false;
  } finally {
    try { unlinkSync(tmp); } catch { /* temp file may not exist */ }
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

function serve(): void {
  const port = Number(process.env.PORT || 3000);
  const root = resolve(ROOT);

  const server = createServer((req, res) => {
    let pathname = '/';
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }
    if (pathname === '/' || pathname === '') pathname = '/index.html';

    const filePath = resolve(join(root, normalize(pathname).replace(/^(\.\.[/\\])+/, '')));
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let stats;
    try {
      stats = statSync(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    if (stats.isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const headers = {
      'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': String(stats.size),
      'Cache-Control': 'no-store',
    };
    if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      res.end();
      return;
    }
    res.writeHead(200, headers);
    createReadStream(filePath).on('error', () => res.end()).pipe(res);
  });

  server.on('error', (err) => {
    console.error('Server error: ' + err.message);
    process.exitCode = 1;
  });

  server.listen(port, '0.0.0.0', () => {
    console.log('SKYBLOCK GRAVITY serving ' + root);
    console.log('http://localhost:' + port);
    console.log('Press Ctrl+C to stop.');
  });
}

if (process.argv.includes('--serve')) {
  serve();
} else {
  const filesOk = checkFiles();
  const parseOk = checkGameParses();
  if (filesOk && parseOk) {
    console.log('OK  all checks passed — run "node main.ts --serve" to play');
    process.exit(0);
  } else {
    console.error('Some checks failed.');
    process.exit(1);
  }
}
