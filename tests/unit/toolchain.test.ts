// The pnpm version is stated once, in package.json `packageManager`; CI and the image read it from there.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

type Step = { uses?: string; with?: Record<string, unknown> };

describe('pnpm version', () => {
  it('is pinned with its hash in package.json', () => {
    const { packageManager } = JSON.parse(read('package.json'));
    expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/);
  });

  it('is not named in the Dockerfile', () => {
    expect(read('Dockerfile')).not.toMatch(/pnpm@\d/);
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
