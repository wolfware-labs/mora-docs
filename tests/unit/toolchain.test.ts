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

  it('is checked in the built image by CI', () => {
    // The Dockerfile's text is not checked: scripts/check-image-pnpm.sh builds its deps stage and checks
    // that the pnpm there is corepack's, at the pinned version, whatever the Dockerfile does.
    const steps: { run?: string }[] = parse(read('.github/workflows/ci.yml')).jobs.image.steps;
    expect(steps.some((step) => /^bash scripts\/check-image-pnpm\.sh\b/m.test(step.run ?? ''))).toBe(true);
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
