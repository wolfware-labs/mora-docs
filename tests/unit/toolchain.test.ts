// The pnpm version is stated once, in package.json `packageManager`; CI and the image read it from there.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

type Step = { uses?: string; with?: Record<string, unknown> };

/** The shell commands of every RUN instruction, continuation lines joined, comments dropped. */
const runCommands = (dockerfile: string) =>
  dockerfile
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^RUN\s/i.test(line))
    .map((line) => line.replace(/^RUN\s+/i, ''))
    .map((body) => (body.startsWith('[') ? (JSON.parse(body) as string[]).join(' ') : body))
    .flatMap((body) => body.split(/&&|\|\||;|\|/))
    .map((command) => command.trim())
    .filter(Boolean);

/**
 * True when a Dockerfile gets pnpm only from corepack, which reads `packageManager`: an allowlist.
 * Every command that runs corepack, npm or npx, or names pnpm, is `corepack enable` or `pnpm install ...`,
 * with flags only, apart from deleting the tools; `corepack enable` is among them.
 */
const pnpmFromPackageManager = (dockerfile: string) => {
  const commands = runCommands(dockerfile);
  const touchesPnpm = (command: string) => /^(corepack|npm|npx)\b/.test(command) || /pnpm/.test(command);
  const allowed = (command: string) =>
    command === 'corepack enable' || /^pnpm install(\s+--?[\w-]+(=\S+)?)*$/.test(command) || /^rm\s/.test(command);
  return commands.includes('corepack enable') && commands.filter(touchesPnpm).every(allowed);
};

describe('pnpm version', () => {
  it('is pinned with its hash in package.json', () => {
    const { packageManager } = JSON.parse(read('package.json'));
    expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/);
  });

  it('comes from packageManager in the Dockerfile', () => {
    expect(pnpmFromPackageManager(read('Dockerfile'))).toBe(true);
  });

  it('accepts corepack enable and pnpm install split over lines', () => {
    const dockerfile = 'RUN corepack enable && \\\n    pnpm install --prod --frozen-lockfile\nRUN rm -f /usr/local/bin/corepack';
    expect(pnpmFromPackageManager(dockerfile)).toBe(true);
  });

  it.each([
    ['a literal version', 'RUN corepack enable && corepack prepare pnpm@9.15.0 --activate'],
    ['a version from an ARG', 'ARG V=9.15.0\nRUN corepack enable && corepack prepare pnpm@${V} --activate'],
    ['an npm global install', 'RUN npm i -g pnpm && pnpm install'],
    ['an npm global install with a version', 'RUN npm install --global pnpm@${V}'],
    ['no corepack at all', 'RUN pnpm install --frozen-lockfile'],
    ['corepack enable only in a comment', '# corepack enable\nRUN pnpm install'],
    ['a line continuation', 'RUN corepack enable && npm i -g \\\n    pnpm && pnpm install'],
    ['npm add', 'RUN corepack enable && npm add -g pnpm && pnpm install'],
    ['npm flags before the verb', 'RUN corepack enable && npm -g install pnpm && pnpm install'],
    ['a download script', 'RUN corepack enable && wget -qO- https://get.pnpm.io/install.sh | sh -'],
    ['a version in a variable', 'ARG PM=pnpm@9.15.0\nRUN corepack enable && corepack prepare $PM --activate'],
    ['pnpm install of a package', 'RUN corepack enable && pnpm install pnpm@9.15.0'],
    ['the exec form','RUN ["npm", "i", "-g", "pnpm"]\nRUN corepack enable && pnpm install'],
  ])('rejects a Dockerfile that installs pnpm through %s', (_, dockerfile) => {
    expect(pnpmFromPackageManager(dockerfile)).toBe(false);
  });

  it('is not passed to pnpm/action-setup in the build action', () => {
    const action = read('.github/actions/build-site/action.yml');
    expect(action).not.toMatch(/pnpm@\d/);
    const steps: Step[] = parse(action).runs.steps;
    const setup = steps.find((step) => step.uses?.startsWith('pnpm/action-setup@'));
    expect(setup, 'the build action uses pnpm/action-setup').toBeDefined();
    expect(setup?.with?.version).toBeUndefined();
  });
});
