// The pnpm version is stated once, in package.json `packageManager`; CI and the image read it from there.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

type Step = { uses?: string; with?: Record<string, unknown> };

/** True when a Dockerfile gets pnpm only from corepack, which reads `packageManager`. */
const pnpmFromPackageManager = (dockerfile: string) => {
  const code = dockerfile.replace(/^\s*#.*$/gm, '');
  return (
    /\bcorepack enable\b/.test(code) &&
    !/\bcorepack (prepare|install)\b|\bnpm (i|install)\b[^\n]*\bpnpm\b|\bpnpm@/.test(code)
  );
};

describe('pnpm version', () => {
  it('is pinned with its hash in package.json', () => {
    const { packageManager } = JSON.parse(read('package.json'));
    expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/);
  });

  it('comes from packageManager in the Dockerfile', () => {
    expect(pnpmFromPackageManager(read('Dockerfile'))).toBe(true);
  });

  it.each([
    ['a literal version', 'RUN corepack enable && corepack prepare pnpm@9.15.0 --activate'],
    ['a version from an ARG', 'ARG V=9.15.0\nRUN corepack enable && corepack prepare pnpm@${V} --activate'],
    ['an npm global install', 'RUN npm i -g pnpm && pnpm install'],
    ['an npm global install with a version', 'RUN npm install --global pnpm@${V}'],
    ['no corepack at all', 'RUN pnpm install --frozen-lockfile'],
    ['corepack enable only in a comment', '# corepack enable\nRUN pnpm install'],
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
