import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/smoke-image.sh', import.meta.url));

let dir: string;

// Stands in for a container that serves the whole site. LINKS is how many style sheets the landing page has,
// SERVER the first Server header and SERVERS how many are sent, the others without a version.
const CURL = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const { pathname, port } = new URL(args.at(-1));
if (port !== '49152') process.exit(7); // nothing listens on any other port
if (!args.includes('-D')) process.exit(0);
const redirects = { '/roadmap': '/roadmap/', '/docs': '/docs/' };
const location = redirects[pathname];
const status = location ? 301 : pathname === '/_image' || pathname === '/no-such-page/' ? 404 : 200;
const card = (name) => '<meta property="og:image" content="https://moralang.org/og/' + name + '.png">';
const links = Array.from({ length: Number(process.env.LINKS ?? 1) }, (_, i) => '<link href="/_astro/' + i + '.css">');
const bodies = {
  '/': '<title>Mora</title>' + card('index') + links.join(''),
  '/roadmap/': '<p data-testid="as-of">today</p>',
  '/docs/install/': card('docs/install'),
  '/no-such-page/': '<title>Not found</title>',
};
writeFileSync(after('-D'), [
  'HTTP/1.1 ' + status,
  ...Array.from({ length: Number(process.env.SERVERS ?? 1) }, (_, i) => 'Server: ' + ((i ? null : process.env.SERVER) ?? 'mora')),
  'Content-Type: ' + (pathname.endsWith('.png') ? 'image/png' : 'text/html'),
  'Cache-Control: ' + (pathname.startsWith('/_astro/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: strict-origin-when-cross-origin',
  ...(location ? ['Location: ' + location] : []),
  ...(args.includes('Accept-Encoding: gzip') ? ['Content-Encoding: gzip'] : []),
  '',
].join('\\r\\n'));
writeFileSync(after('-o'), bodies[pathname] ?? '');
process.stdout.write(String(status));
`;

const DOCKER = '#!/bin/sh\ncase "$1" in run) echo cid ;; port) echo 0.0.0.0:49152 ;; exec) echo 101 ;; esac\n';

// Enough input to fill a pipe several times over. The tests pin which value is taken, not how the pipe ends,
// since `|| true` hides a broken pipe. The published port is the exception: its line ends in `|| fail`.
const MANY = 20_000;

function stub(name: string, body: string) {
  const path = join(dir, 'bin', name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function smoke(extra: NodeJS.ProcessEnv = {}) {
  const env = { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, ...extra };
  return spawnSync('bash', [join(dir, 'scripts', 'smoke-image.sh'), 'site:ci'], { env, encoding: 'utf8' });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'smoke-'));
  for (const sub of ['bin', 'scripts', 'dist/client']) mkdirSync(join(dir, sub), { recursive: true });
  copyFileSync(script, join(dir, 'scripts', 'smoke-image.sh'));
  writeFileSync(join(dir, 'dist', 'client', '404.html'), '<title>Not found</title>');
  stub('curl', CURL);
  stub('docker', DOCKER);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Each check starts several processes, which can outlast the default limit on a busy machine.
describe('smoke-image.sh', { timeout: 60_000 }, () => {
  it('passes a container that serves every page and card', () => {
    const result = smoke();
    expect(result.stdout).not.toContain('FAIL');
    expect(result.stderr).not.toContain('FAIL');
    expect(result.status).toBe(0);
  });

  it('takes the first of many style sheets', () => {
    const result = smoke({ LINKS: String(MANY) });
    expect(result.stdout).toContain('ok: /_astro/0.css is cached as immutable');
    expect(result.status).toBe(0);
  });

  it('takes the first of many titles', () => {
    const titles = '<title>Not found</title>\n' + '<title>Another page</title>\n'.repeat(MANY);
    writeFileSync(join(dir, 'dist', 'client', '404.html'), titles);
    expect(smoke().status).toBe(0);
  });

  it('takes the first of many published ports', () => {
    writeFileSync(join(dir, 'ports'), '0.0.0.0:49152\n' + '0.0.0.0:49153\n'.repeat(MANY));
    stub('docker', DOCKER.replace('echo 0.0.0.0:49152', `cat "${join(dir, 'ports')}"`));
    expect(smoke().status).toBe(0);
  });

  it.each([1, MANY])('fails when the first Server header shows a version, out of %i', (times) => {
    const result = smoke({ SERVER: 'nginx/1.29.4', SERVERS: String(times) });
    expectFailure(result, 'FAIL: / Server header names no version');
  });

  it('passes a container that sends no Server header', () => {
    expect(smoke({ SERVERS: '0' }).status).toBe(0);
  });

  // A command that fails inside an assignment ends the script at once under `set -e`, so each of these also checks
  // that the reason is printed, not only the exit code.
  function expectFailure(result: ReturnType<typeof smoke>, line: string) {
    expect(result.stdout.split('\n')).toContain(line);
    expect(result.status).toBe(1);
  }

  it('says why when the 404 page has no title', () => {
    writeFileSync(join(dir, 'dist', 'client', '404.html'), '<p>Not found</p>');
    expectFailure(smoke(), 'FAIL: no <title> in dist/client/404.html');
  });

  it('says why when the landing page has no style sheet', () => {
    expectFailure(smoke({ LINKS: '0' }), 'FAIL: / references a /_astro css file');
  });

  it.each([
    ['fails', 'exit 1'],
    ['prints nothing', ':'],
  ])('says why when docker port %s', (_, command) => {
    stub('docker', DOCKER.replace('echo 0.0.0.0:49152', command));
    expectFailure(smoke(), 'FAIL: container publishes port 8080');
  });

  // A failure that no check handles still ends with one FAIL line.
  function expectUnhandled(result: ReturnType<typeof smoke>, code: number) {
    const lines = `${result.stdout}${result.stderr}`.split('\n').filter((line) => line.startsWith('FAIL'));
    expect(lines).toEqual([expect.stringMatching(new RegExp(`^FAIL: line \\d+ ended with status ${code}$`))]);
    expect(result.status).toBe(code);
  }

  it('prints one FAIL line when curl fails on a page after the container is ready', () => {
    const ready = "if (!args.includes('-D')) process.exit(0);";
    stub('curl', CURL.replace(ready, `${ready}\nprocess.exit(52);`));
    expectUnhandled(smoke(), 52);
  });

  it('prints one FAIL line when docker exec fails', () => {
    stub('docker', DOCKER.replace('exec) echo 101', 'exec) exit 126'));
    expectUnhandled(smoke(), 126);
  });
});
