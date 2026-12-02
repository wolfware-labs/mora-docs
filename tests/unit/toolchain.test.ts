// The pnpm version is stated once, in package.json `packageManager`; CI and the image read it from there.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

type Step = { uses?: string; run?: string; with?: Record<string, unknown> };

describe('pnpm version', () => {
  it('is pinned with its hash in package.json', () => {
    const { packageManager } = JSON.parse(read('package.json'));
    expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/);
  });

  it('is checked in every image a workflow builds', () => {
    // The Dockerfile's text is not checked: scripts/check-image-pnpm.sh builds its deps stage and checks
    // that the pnpm it leaves on PATH is corepack's, at the pinned version.
    const runs = (steps: Step[], pattern: RegExp) => steps.some((step) => pattern.test(step.run ?? ''));
    const jobs = readdirSync(new URL('../../.github/workflows', import.meta.url)).flatMap((file) =>
      Object.entries<{ steps?: Step[] }>(parse(read(`.github/workflows/${file}`)).jobs).map(
        ([name, job]) => ({ name: `${file} ${name}`, steps: job.steps ?? [] }),
      ),
    );
    const builders = jobs.filter((job) => runs(job.steps, /^docker build\b/m));
    expect(builders, 'some workflow builds the image').not.toEqual([]);
    const unchecked = builders.filter((job) => !runs(job.steps, /^bash scripts\/check-image-pnpm\.sh\b/m));
    expect(unchecked.map((job) => job.name)).toEqual([]);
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
