import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BUILD_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-build.yml');
const DEPLOY_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-deploy.yml');
const CLEANUP_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-cleanup.yml');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<void>;

function extractPrepareScript(workflowYaml: string): string {
  const marker = '- name: Resolve PR identity and verify CI and build artifact provenance';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(/script:\s*\|\r?\n([\s\S]*?)\r?\n\s*# ─+/);
  expect(scriptMatch).not.toBeNull();

  const lines = scriptMatch![1].split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
}

function extractDownloadBuildScript(workflowYaml: string): string {
  const marker = '- name: Download verified build artifact';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(/script:\s*\|\r?\n([\s\S]*?)\r?\n\s*- name: Safely extract build artifact/);
  expect(scriptMatch).not.toBeNull();

  const lines = scriptMatch![1].split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
}

const HEAD_SHA = '9f92425b78a5bda8408c9fbb7780d0fe74df220f';
const REPO_ID = 1242613990;

function makeSameRepoPrEntry(overrides: Record<string, unknown> = {}) {
  return {
    number: 209,
    head: {
      ref: 'issue-87-pr',
      sha: HEAD_SHA,
      repo: {
        id: REPO_ID,
        url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats',
        name: 'plugin-modernizer-stats',
      },
    },
    base: {
      ref: 'main',
      repo: {
        id: REPO_ID,
        url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats',
        name: 'plugin-modernizer-stats',
      },
    },
    ...overrides,
  };
}

const CI_WORKFLOW_ID = 1001;
const BUILD_WORKFLOW_ID = 1002;
const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';
const BUILD_WORKFLOW_PATH = '.github/workflows/pr-preview-build.yml';

function makeWorkflowRun(name: 'CI' | 'Build PR Preview', id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    workflow_id: name === 'CI' ? CI_WORKFLOW_ID : BUILD_WORKFLOW_ID,
    path: name === 'CI' ? CI_WORKFLOW_PATH : BUILD_WORKFLOW_PATH,
    event: 'pull_request',
    status: 'completed',
    conclusion: 'success',
    head_sha: HEAD_SHA,
    head_branch: 'issue-87-pr',
    repository: { full_name: 'jenkins-infra/plugin-modernizer-stats' },
    head_repository: {
      id: REPO_ID,
      full_name: 'jenkins-infra/plugin-modernizer-stats',
      owner: { login: 'jenkins-infra' },
    },
    pull_requests: [makeSameRepoPrEntry()],
    ...overrides,
  };
}

function makePr(overrides: Record<string, unknown> = {}) {
  return {
    number: 209,
    state: 'open',
    base: {
      ref: 'main',
      repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
    },
    head: {
      ref: 'issue-87-pr',
      sha: HEAD_SHA,
      repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
    },
    ...overrides,
  };
}

function makeBuildArtifact(runId: number, overrides: Record<string, unknown> = {}) {
  return {
    id: 9001,
    name: 'pr-preview-build',
    expired: false,
    size_in_bytes: 2048,
    workflow_run: {
      id: runId,
      repository_id: REPO_ID,
    },
    ...overrides,
  };
}

interface HarnessOptions {
  triggerWorkflowName?: 'Build PR Preview' | 'CI';
  wrOverrides?: Record<string, unknown>;
  ciRunOverrides?: Record<string, unknown> | null;
  buildRunOverrides?: Record<string, unknown> | null;
  extraRunsForSha?: Array<Record<string, unknown>>;
  repoWorkflows?: Array<Record<string, unknown>>;
  prsByNumber?: Record<number, Record<string, unknown>>;
  commitPRs?: Array<{ number: number }>;
  branchPRs?: Array<{ number: number }>;
  artifacts?: Array<Record<string, unknown>>;
  repositoryPayload?: Record<string, unknown> | null;
}

async function runDownloadBuildStep(
  options: {
    artifacts?: Array<Record<string, unknown>>;
    repositoryPayload?: Record<string, unknown> | null;
    producerRunId?: string;
    buildArtifactId?: string;
  } = {}
) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractDownloadBuildScript(workflowYaml);

  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'download-build-test-'));
  const artifacts = options.artifacts ?? [makeBuildArtifact(5001)];
  const failures: string[] = [];
  const outputs: Record<string, string> = {};

  const core = {
    setFailed: (msg: string) => {
      failures.push(msg);
    },
    setOutput: (key: string, val: string) => {
      outputs[key] = val;
    },
  };

  const github = {
    paginate: async (fn: unknown) => {
      if (fn === github.rest.actions.listWorkflowRunArtifacts) {
        return artifacts;
      }
      throw new Error('Unexpected paginate endpoint');
    },
    rest: {
      actions: {
        listWorkflowRunArtifacts: async () => ({ data: artifacts }),
        downloadArtifact: async () => ({ data: Buffer.from('PK\x05\x06' + '\x00'.repeat(18)) }),
      },
    },
  };

  const repositoryPayload =
    options.repositoryPayload === null
      ? undefined
      : (options.repositoryPayload ?? { id: REPO_ID, default_branch: 'main' });

  const context = {
    repo: { owner: 'jenkins-infra', repo: 'plugin-modernizer-stats' },
    payload: {
      ...(repositoryPayload === undefined ? {} : { repository: repositoryPayload }),
    },
  };

  const fakeProcess = {
    ...process,
    env: {
      ...process.env,
      RUNNER_TEMP: tempDir,
      PRODUCER_RUN_ID: options.producerRunId ?? '5001',
      BUILD_ARTIFACT_ID: options.buildArtifactId ?? '9001',
    },
  };

  const req = createRequire(import.meta.url);
  const fn = new AsyncFunction('require', 'process', 'console', 'core', 'github', 'context', script);

  try {
    await fn(req, fakeProcess, { log: () => {} }, core, github, context);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  return { failures, outputs };
}

async function runPrepareStep(options: HarnessOptions = {}) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractPrepareScript(workflowYaml);

  const ciRun = options.ciRunOverrides === null ? null : makeWorkflowRun('CI', 4001, options.ciRunOverrides ?? {});
  const buildRun =
    options.buildRunOverrides === null
      ? null
      : makeWorkflowRun('Build PR Preview', 5001, options.buildRunOverrides ?? {});

  const triggerName = options.triggerWorkflowName ?? 'Build PR Preview';
  const baseTriggerRun = triggerName === 'Build PR Preview' ? buildRun! : ciRun!;
  const triggeringWr = {
    ...baseTriggerRun,
    ...options.wrOverrides,
  };

  const repoWorkflows = options.repoWorkflows ?? [
    { id: CI_WORKFLOW_ID, name: 'CI', path: CI_WORKFLOW_PATH, state: 'active' },
    { id: BUILD_WORKFLOW_ID, name: 'Build PR Preview', path: BUILD_WORKFLOW_PATH, state: 'active' },
  ];

  const prsByNumber: Record<number, Record<string, unknown>> = options.prsByNumber ?? {
    209: makePr(),
  };

  const commitPRs = options.commitPRs ?? [{ number: 209 }];
  const branchPRs = options.branchPRs ?? [{ number: 209 }];
  const artifacts = options.artifacts ?? [makeBuildArtifact(buildRun ? buildRun.id : 5001)];

  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];
  let listWorkflowRunsForRepoCalls = 0;
  let listWorkflowRunArtifactsCalls = 0;

  const core = {
    setFailed: (msg: string) => {
      failures.push(msg);
    },
    setOutput: (key: string, val: string) => {
      outputs[key] = val;
    },
    info: (msg: string) => {
      infos.push(msg);
    },
  };

  const github = {
    paginate: async (fn: unknown, params: Record<string, unknown>) => {
      if (fn === github.rest.actions.listRepoWorkflows) {
        return repoWorkflows;
      }
      if (fn === github.rest.repos.listPullRequestsAssociatedWithCommit) {
        return commitPRs;
      }
      if (fn === github.rest.pulls.list) {
        return branchPRs;
      }
      if (fn === github.rest.actions.listWorkflowRunsForRepo) {
        listWorkflowRunsForRepoCalls++;
        const runs: Array<Record<string, unknown>> = [];
        if (ciRun) runs.push(ciRun);
        if (buildRun) runs.push(buildRun);
        if (options.extraRunsForSha) runs.push(...options.extraRunsForSha);
        return runs;
      }
      if (fn === github.rest.actions.listWorkflowRunArtifacts) {
        listWorkflowRunArtifactsCalls++;
        return artifacts;
      }
      throw new Error(`Unexpected paginate endpoint with params: ${JSON.stringify(params)}`);
    },
    rest: {
      pulls: {
        get: async ({ pull_number }: { pull_number: number }) => {
          const found = prsByNumber[pull_number];
          if (!found) {
            throw new Error(`PR #${pull_number} not found`);
          }
          return { data: found };
        },
        list: async () => ({ data: branchPRs }),
      },
      repos: {
        listPullRequestsAssociatedWithCommit: async () => ({ data: commitPRs }),
      },
      actions: {
        listRepoWorkflows: async () => ({ data: { workflows: repoWorkflows } }),
        listWorkflowRunsForRepo: async () => ({ data: [] }),
        listWorkflowRunArtifacts: async () => ({ data: artifacts }),
      },
    },
  };

  const repositoryPayload =
    options.repositoryPayload === null
      ? undefined
      : (options.repositoryPayload ?? { id: REPO_ID, default_branch: 'main' });

  const context = {
    repo: { owner: 'jenkins-infra', repo: 'plugin-modernizer-stats' },
    payload: {
      ...(repositoryPayload === undefined ? {} : { repository: repositoryPayload }),
      workflow_run: triggeringWr,
    },
  };

  const fn = new AsyncFunction('console', 'core', 'github', 'context', script);
  await fn({ log: () => {} }, core, github, context);

  return { failures, outputs, infos, listWorkflowRunsForRepoCalls, listWorkflowRunArtifactsCalls };
}

describe('P0 & P1 workflow security architecture', () => {
  it('isolates pr-preview-build.yml to pull_request with disabled caching and no PR metadata artifact', () => {
    const buildYaml = readFileSync(BUILD_PREVIEW_PATH, 'utf8');

    expect(buildYaml).toMatch(/^on:\s*\r?\n\s*pull_request:\s*\r?\n\s*branches:\s*\[main\]/m);
    expect(buildYaml).not.toContain('workflow_run:');
    expect(buildYaml).not.toContain('workflow_dispatch:');
    expect(buildYaml).not.toContain('allow-unsafe-pr-checkout');
    expect(buildYaml).not.toContain('pr-metadata');
    expect(buildYaml).toMatch(/permissions:\s*\r?\n\s*contents:\s*read/);
    expect(buildYaml).toContain('ref: ${{ github.event.pull_request.head.sha }}');
    expect(buildYaml).toContain('persist-credentials: false');
    expect(buildYaml).toContain('package-manager-cache: false');
    expect(buildYaml).not.toContain('cache: npm');
  });

  it('allows pr-preview-cleanup.yml to clean up closed PRs regardless of target branch safely', () => {
    const cleanupYaml = readFileSync(CLEANUP_PREVIEW_PATH, 'utf8');

    expect(cleanupYaml).toMatch(/on:\s*\r?\n\s*pull_request_target:\s*\r?\n\s*types:\s*\r?\n\s*-\s*closed\s*\r?\n/);
    expect(cleanupYaml).not.toContain('branches: [main]');
    expect(cleanupYaml).toContain('github.event.pull_request.base.repo.full_name == github.repository');
    expect(cleanupYaml).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(cleanupYaml).toContain('group: gh-pages');
    expect(cleanupYaml).toContain('queue: max');
  });

  it('configures pr-preview-deploy.yml without metadata artifact trust and with tight job permissions', () => {
    const deployYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');

    expect(deployYaml).toMatch(/workflows:\s*\['Build PR Preview', 'CI'\]/);
    expect(deployYaml).toMatch(/^permissions:\s*\{\}/m);
    expect(deployYaml).toMatch(
      /prepare:[\s\S]*?permissions:\s*\r?\n\s*actions:\s*read\s*\r?\n\s*pull-requests:\s*read/
    );
    expect(deployYaml).toMatch(
      /deploy-preview:[\s\S]*?permissions:\s*\r?\n\s*actions:\s*read\s*\r?\n\s*contents:\s*write\s*\r?\n\s*pull-requests:\s*write/
    );
    expect(deployYaml).not.toContain('pr-metadata');
    expect(deployYaml).not.toContain('metadata.json');
    expect(deployYaml).toContain('group: gh-pages');
    expect(deployYaml).toContain('queue: max');
  });
});

describe('pr-preview-deploy.yml trusted PR resolution and provenance validation', () => {
  it('succeeds when triggered by Build PR Preview and CI already succeeded for same-repo PR', async () => {
    const res = await runPrepareStep({ triggerWorkflowName: 'Build PR Preview' });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
    expect(res.outputs['producer-run-id']).toBe('5001');
    expect(res.outputs['build-artifact-id']).toBe('9001');
  });

  it('succeeds when CI completes after Build PR Preview and triggers deploy', async () => {
    const res = await runPrepareStep({ triggerWorkflowName: 'CI' });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
    expect(res.outputs['producer-run-id']).toBe('5001');
    expect(res.outputs['build-artifact-id']).toBe('9001');
  });

  it('ignores extra PR-uploaded pr-metadata artifacts and uses only trusted API provenance', async () => {
    const res = await runPrepareStep({
      artifacts: [
        makeBuildArtifact(5001),
        {
          id: 9999,
          name: 'pr-metadata',
          expired: false,
          size_in_bytes: 128,
          workflow_run: { id: 5001, repository_id: REPO_ID },
        },
      ],
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
  });

  it('skips cleanly without failure while partner CI or build workflow is still running or failed', async () => {
    const pendingCi = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      ciRunOverrides: { status: 'in_progress', conclusion: null },
    });
    expect(pendingCi.failures).toEqual([]);
    expect(pendingCi.outputs['should-deploy']).toBe('false');

    const failedCi = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      ciRunOverrides: { status: 'completed', conclusion: 'failure' },
    });
    expect(failedCi.failures).toEqual([]);
    expect(failedCi.outputs['should-deploy']).toBe('false');

    const pendingBuild = await runPrepareStep({
      triggerWorkflowName: 'CI',
      buildRunOverrides: { status: 'queued', conclusion: null },
    });
    expect(pendingBuild.failures).toEqual([]);
    expect(pendingBuild.outputs['should-deploy']).toBe('false');
  });

  it('skips cleanly when the matching PR already closed before prepare executed', async () => {
    const res = await runPrepareStep({
      prsByNumber: {
        209: makePr({ state: 'closed' }),
      },
      branchPRs: [],
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('false');
  });

  it('fails closed when multiple open PRs match ambiguously or target a non-default branch', async () => {
    const ambiguous = await runPrepareStep({
      prsByNumber: {
        209: makePr({ number: 209 }),
        210: makePr({ number: 210 }),
      },
      commitPRs: [{ number: 209 }, { number: 210 }],
      branchPRs: [{ number: 209 }, { number: 210 }],
    });
    expect(ambiguous.failures).toHaveLength(1);
    expect(ambiguous.failures[0]).toContain('Ambiguous match');

    const nonMainTarget = await runPrepareStep({
      prsByNumber: {
        209: makePr({
          base: {
            ref: 'feature-base',
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(nonMainTarget.failures).toHaveLength(1);
    expect(nonMainTarget.failures[0]).toContain("does not target 'main'");
  });

  it('fails closed when same-repo pull_requests is missing, ambiguous, or mismatched on CI or Build run', async () => {
    const missingSameRepoPrs = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
    });
    expect(missingSameRepoPrs.failures).toHaveLength(1);
    expect(missingSameRepoPrs.failures[0]).toContain('missing an associated pull_requests entry');

    const ambiguousPrs = await runPrepareStep({
      buildRunOverrides: {
        pull_requests: [makeSameRepoPrEntry({ number: 209 }), makeSameRepoPrEntry({ number: 210 })],
      },
      prsByNumber: {
        209: makePr({ number: 209 }),
        210: makePr({
          number: 210,
          head: {
            ref: 'other-branch',
            sha: HEAD_SHA,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(ambiguousPrs.failures).toHaveLength(1);
    expect(ambiguousPrs.failures[0]).toContain('ambiguous pull_requests entries (2)');

    const shaMismatch = await runPrepareStep({
      ciRunOverrides: {
        pull_requests: [
          makeSameRepoPrEntry({
            head: {
              ref: 'issue-87-pr',
              sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              repo: { id: REPO_ID, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          }),
        ],
      },
    });
    expect(shaMismatch.failures).toHaveLength(1);
    expect(shaMismatch.failures[0]).toContain('pull_requests[0] mismatch');
  });

  it('supports fork PRs with empty pull_requests and enforces head_repository.id provenance', async () => {
    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const forkOk = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepo, pull_requests: [] },
      buildRunOverrides: { head_repository: forkRepo, pull_requests: [] },
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: HEAD_SHA,
            repo: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
          },
        }),
      },
    });
    expect(forkOk.failures).toEqual([]);
    expect(forkOk.outputs['should-deploy']).toBe('true');

    const forkRepoIdMismatch = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepo, pull_requests: [] },
      buildRunOverrides: { head_repository: forkRepo, pull_requests: [] },
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: HEAD_SHA,
            repo: { id: 888888, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
          },
        }),
      },
    });
    expect(forkRepoIdMismatch.failures).toHaveLength(1);
    expect(forkRepoIdMismatch.failures[0]).toContain('head repository ID');
  });

  it('fails closed on expired, wrong-run, or wrong-repository build artifacts', async () => {
    const wrongRunArt = await runPrepareStep({
      artifacts: [makeBuildArtifact(999999)],
    });
    expect(wrongRunArt.failures).toHaveLength(1);
    expect(wrongRunArt.failures[0]).toContain('producer run mismatch');

    const expiredArt = await runPrepareStep({
      artifacts: [makeBuildArtifact(5001, { expired: true })],
    });
    expect(expiredArt.failures).toHaveLength(1);
    expect(expiredArt.failures[0]).toContain('expired');

    const wrongRepoIdArt = await runPrepareStep({
      artifacts: [
        makeBuildArtifact(5001, {
          workflow_run: { id: 5001, repository_id: 424242 },
        }),
      ],
    });
    expect(wrongRepoIdArt.failures).toHaveLength(1);
    expect(wrongRepoIdArt.failures[0]).toContain('repository_id mismatch');
  });

  it('rejects a different triggering workflow that shares the same display name as CI or Build PR Preview', async () => {
    const spoofedBuildTrigger = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      wrOverrides: {
        name: 'Build PR Preview',
        workflow_id: 9999,
        path: '.github/workflows/spoof-build.yml',
      },
    });
    expect(spoofedBuildTrigger.failures).toHaveLength(1);
    expect(spoofedBuildTrigger.failures[0]).toContain('Untrusted triggering workflow_run');
    expect(spoofedBuildTrigger.outputs['should-deploy']).toBeUndefined();

    const spoofedCiTrigger = await runPrepareStep({
      triggerWorkflowName: 'CI',
      wrOverrides: {
        name: 'CI',
        workflow_id: 8888,
        path: '.github/workflows/spoof-ci.yml',
      },
    });
    expect(spoofedCiTrigger.failures).toHaveLength(1);
    expect(spoofedCiTrigger.failures[0]).toContain('Untrusted triggering workflow_run');
    expect(spoofedCiTrigger.outputs['should-deploy']).toBeUndefined();
  });

  it('does not allow a spoofed workflow sharing the display name in listWorkflowRunsForRepo to satisfy partner provenance', async () => {
    const spoofedCiPartner = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      ciRunOverrides: null,
      extraRunsForSha: [
        makeWorkflowRun('CI', 6001, {
          workflow_id: 8888,
          path: '.github/workflows/spoof-ci.yml',
          conclusion: 'success',
        }),
      ],
    });
    expect(spoofedCiPartner.failures).toEqual([]);
    expect(spoofedCiPartner.outputs['should-deploy']).toBe('false');

    const spoofedBuildPartner = await runPrepareStep({
      triggerWorkflowName: 'CI',
      buildRunOverrides: null,
      extraRunsForSha: [
        makeWorkflowRun('Build PR Preview', 6002, {
          workflow_id: 9999,
          path: '.github/workflows/spoof-build.yml',
          conclusion: 'success',
        }),
      ],
    });
    expect(spoofedBuildPartner.failures).toEqual([]);
    expect(spoofedBuildPartner.outputs['should-deploy']).toBe('false');
    const spoofedCiOverFailedRealCi = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      ciRunOverrides: { conclusion: 'failure' },
      extraRunsForSha: [
        makeWorkflowRun('CI', 6003, {
          workflow_id: 8888,
          path: '.github/workflows/spoof-ci.yml',
          conclusion: 'success',
        }),
      ],
    });
    expect(spoofedCiOverFailedRealCi.failures).toEqual([]);
    expect(spoofedCiOverFailedRealCi.outputs['should-deploy']).toBe('false');
  });

  it('fails closed when expected workflow paths are missing or inactive on the base repository', async () => {
    const inactiveCi = await runPrepareStep({
      repoWorkflows: [
        { id: CI_WORKFLOW_ID, name: 'CI', path: CI_WORKFLOW_PATH, state: 'disabled_manually' },
        { id: BUILD_WORKFLOW_ID, name: 'Build PR Preview', path: BUILD_WORKFLOW_PATH, state: 'active' },
      ],
    });
    expect(inactiveCi.failures).toHaveLength(1);
    expect(inactiveCi.failures[0]).toContain('invalid or inactive');

    const missingWorkflow = await runPrepareStep({
      repoWorkflows: [{ id: BUILD_WORKFLOW_ID, name: 'Build PR Preview', path: BUILD_WORKFLOW_PATH, state: 'active' }],
    });
    expect(missingWorkflow.failures).toHaveLength(1);
    expect(missingWorkflow.failures[0]).toContain(
      "Expected exactly 1 registered workflow at '.github/workflows/ci.yml'"
    );
  });

  it('fails closed on missing or invalid head_repository.id or pr.head.repo.id across CI and Build PR Preview (same-repo and fork)', async () => {
    const forkRepoValid = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const forkPrValid = {
      209: makePr({
        head: {
          ref: 'issue-87-pr',
          sha: HEAD_SHA,
          repo: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
        },
      }),
    };

    for (const badId of [undefined, null, 0, -5, '777777', 1.5]) {
      // Missing/invalid run.head_repository.id on Build PR Preview (fork PR)
      const badForkBuildId = await runPrepareStep({
        triggerWorkflowName: 'Build PR Preview',
        buildRunOverrides: {
          head_repository: { ...forkRepoValid, id: badId },
          pull_requests: [],
        },
        ciRunOverrides: {
          head_repository: forkRepoValid,
          pull_requests: [],
        },
        prsByNumber: forkPrValid,
      });
      expect(badForkBuildId.failures).toHaveLength(1);
      expect(badForkBuildId.failures[0]).toContain(
        'Build PR Preview workflow run 5001 has missing or invalid head_repository.id'
      );

      // Missing/invalid run.head_repository.id on CI (fork PR)
      const badForkCiId = await runPrepareStep({
        triggerWorkflowName: 'Build PR Preview',
        buildRunOverrides: {
          head_repository: forkRepoValid,
          pull_requests: [],
        },
        ciRunOverrides: {
          head_repository: { ...forkRepoValid, id: badId },
          pull_requests: [],
        },
        prsByNumber: forkPrValid,
      });
      expect(badForkCiId.failures).toHaveLength(1);
      expect(badForkCiId.failures[0]).toContain('CI workflow run 4001 has missing or invalid head_repository.id');

      // Missing/invalid pr.head.repo.id (fork PR)
      const badForkPrId = await runPrepareStep({
        triggerWorkflowName: 'CI',
        buildRunOverrides: {
          head_repository: forkRepoValid,
          pull_requests: [],
        },
        ciRunOverrides: {
          head_repository: forkRepoValid,
          pull_requests: [],
        },
        prsByNumber: {
          209: makePr({
            head: {
              ref: 'issue-87-pr',
              sha: HEAD_SHA,
              repo: { id: badId, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
            },
          }),
        },
      });
      expect(badForkPrId.failures).toHaveLength(1);
      expect(badForkPrId.failures[0]).toContain('PR #209 has missing or invalid head.repo.id');

      // Missing/invalid run.head_repository.id on same-repo CI run
      const badSameRepoCiId = await runPrepareStep({
        triggerWorkflowName: 'Build PR Preview',
        ciRunOverrides: {
          head_repository: {
            id: badId,
            full_name: 'jenkins-infra/plugin-modernizer-stats',
            owner: { login: 'jenkins-infra' },
          },
        },
      });
      expect(badSameRepoCiId.failures).toHaveLength(1);
      expect(badSameRepoCiId.failures[0]).toContain('CI workflow run 4001 has missing or invalid head_repository.id');

      // Missing/invalid run.head_repository.id on same-repo Build PR Preview run
      const badSameRepoBuildId = await runPrepareStep({
        triggerWorkflowName: 'CI',
        buildRunOverrides: {
          head_repository: {
            id: badId,
            full_name: 'jenkins-infra/plugin-modernizer-stats',
            owner: { login: 'jenkins-infra' },
          },
        },
      });
      expect(badSameRepoBuildId.failures).toHaveLength(1);
      expect(badSameRepoBuildId.failures[0]).toContain(
        'Build PR Preview workflow run 5001 has missing or invalid head_repository.id'
      );

      // Missing/invalid pr.head.repo.id on same-repo PR
      const badSameRepoPrId = await runPrepareStep({
        prsByNumber: {
          209: makePr({
            head: {
              ref: 'issue-87-pr',
              sha: HEAD_SHA,
              repo: { id: badId, full_name: 'jenkins-infra/plugin-modernizer-stats' },
            },
          }),
        },
      });
      expect(badSameRepoPrId.failures).toHaveLength(1);
      expect(badSameRepoPrId.failures[0]).toContain('PR #209 has missing or invalid head.repo.id');
    }
  });

  it('enforces strict positive safe integer artifact and context repository IDs in both prepare and deploy-preview', async () => {
    // Matching valid positive safe integers succeed in both validation paths (same-repo & fork)
    const forkRepoValid = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const prepareForkMatch = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepoValid, pull_requests: [] },
      buildRunOverrides: { head_repository: forkRepoValid, pull_requests: [] },
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: HEAD_SHA,
            repo: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
          },
        }),
      },
      artifacts: [makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: REPO_ID } })],
    });
    expect(prepareForkMatch.failures).toEqual([]);
    expect(prepareForkMatch.outputs['should-deploy']).toBe('true');

    const downloadMatch = await runDownloadBuildStep({
      artifacts: [makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: REPO_ID } })],
    });
    expect(downloadMatch.failures).toEqual([]);
    expect(downloadMatch.outputs['build-zip-path']).toBeTruthy();

    // Missing/invalid/mismatched artifact.workflow_run.repository_id fails closed in both paths
    for (const badArtRepoId of [undefined, null, 0, -5, '777777', 1.5, 424242]) {
      const prepareBadArtRepo = await runPrepareStep({
        artifacts: [makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: badArtRepoId } })],
      });
      expect(prepareBadArtRepo.failures).toHaveLength(1);
      expect(prepareBadArtRepo.failures[0]).toMatch(
        /missing or invalid workflow_run\.repository_id|repository_id mismatch/
      );
      expect(prepareBadArtRepo.outputs['should-deploy']).toBeUndefined();

      const downloadBadArtRepo = await runDownloadBuildStep({
        artifacts: [makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: badArtRepoId } })],
      });
      expect(downloadBadArtRepo.failures).toHaveLength(1);
      expect(downloadBadArtRepo.failures[0]).toContain('Build artifact provenance/integrity check failed');
      expect(downloadBadArtRepo.outputs['build-zip-path']).toBeUndefined();
    }

    // Missing/null/invalid context.payload.repository.id fails closed in both paths
    const missingCtxRepo = await runPrepareStep({ repositoryPayload: null });
    expect(missingCtxRepo.failures).toHaveLength(1);
    expect(missingCtxRepo.failures[0]).toContain('Invalid or missing context.payload.repository.id');

    const downloadMissingCtxRepo = await runDownloadBuildStep({ repositoryPayload: null });
    expect(downloadMissingCtxRepo.failures).toHaveLength(1);
    expect(downloadMissingCtxRepo.failures[0]).toContain('Invalid or missing context.payload.repository.id');

    for (const badCtxRepoId of [undefined, null, 0, -5, '1242613990', 1.5]) {
      const prepareBadCtxRepo = await runPrepareStep({
        repositoryPayload: { id: badCtxRepoId, default_branch: 'main' },
      });
      expect(prepareBadCtxRepo.failures).toHaveLength(1);
      expect(prepareBadCtxRepo.failures[0]).toContain('Invalid or missing context.payload.repository.id');

      const downloadBadCtxRepo = await runDownloadBuildStep({
        repositoryPayload: { id: badCtxRepoId, default_branch: 'main' },
      });
      expect(downloadBadCtxRepo.failures).toHaveLength(1);
      expect(downloadBadCtxRepo.failures[0]).toContain('Invalid or missing context.payload.repository.id');
    }
  });

  it('safely skips stale builds when an otherwise matching open PR head has advanced to a newer SHA', async () => {
    const newerSha = '1111111111111111111111111111111111111111';

    // Same-repo PR: older Build PR Preview run arrives after PR #209 pushed newerSha
    const staleSameRepoBuild = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      commitPRs: [],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: newerSha,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(staleSameRepoBuild.failures).toEqual([]);
    expect(staleSameRepoBuild.outputs['should-deploy']).toBe('false');
    expect(staleSameRepoBuild.infos.some((m) => m.includes('PR head SHA advanced') && m.includes(newerSha))).toBe(true);
    expect(staleSameRepoBuild.listWorkflowRunsForRepoCalls).toBe(0);
    expect(staleSameRepoBuild.listWorkflowRunArtifactsCalls).toBe(0);

    // Same-repo PR triggered by CI where pull_requests[0].head.sha already reflects newerSha
    const staleSameRepoCi = await runPrepareStep({
      triggerWorkflowName: 'CI',
      wrOverrides: {
        pull_requests: [
          makeSameRepoPrEntry({
            head: {
              ref: 'issue-87-pr',
              sha: newerSha,
              repo: { id: REPO_ID, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          }),
        ],
      },
      commitPRs: [{ number: 209 }],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: newerSha,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(staleSameRepoCi.failures).toEqual([]);
    expect(staleSameRepoCi.outputs['should-deploy']).toBe('false');
    expect(staleSameRepoCi.infos.some((m) => m.includes('PR head SHA advanced'))).toBe(true);
    expect(staleSameRepoCi.listWorkflowRunsForRepoCalls).toBe(0);
    expect(staleSameRepoCi.listWorkflowRunArtifactsCalls).toBe(0);

    // Fork PR stale build (pull_requests empty, discovered via Strategy 3 branch listing)
    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const staleFork = await runPrepareStep({
      triggerWorkflowName: 'Build PR Preview',
      buildRunOverrides: { head_repository: forkRepo, pull_requests: [] },
      commitPRs: [],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: newerSha,
            repo: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
          },
        }),
      },
    });
    expect(staleFork.failures).toEqual([]);
    expect(staleFork.outputs['should-deploy']).toBe('false');
    expect(staleFork.infos.some((m) => m.includes('PR head SHA advanced'))).toBe(true);
    expect(staleFork.listWorkflowRunsForRepoCalls).toBe(0);
    expect(staleFork.listWorkflowRunArtifactsCalls).toBe(0);
  });

  it('continues enforcing full provenance, missing PR fail-closed, and ambiguity checks alongside stale handling', async () => {
    const newerSha = '1111111111111111111111111111111111111111';
    const unrelatedSha = '2222222222222222222222222222222222222222';

    // Normal current-head matching PR still runs full provenance + artifact validation
    const currentPr = await runPrepareStep({ triggerWorkflowName: 'Build PR Preview' });
    expect(currentPr.failures).toEqual([]);
    expect(currentPr.outputs['should-deploy']).toBe('true');
    expect(currentPr.listWorkflowRunsForRepoCalls).toBe(1);
    expect(currentPr.listWorkflowRunArtifactsCalls).toBe(1);

    // Genuinely missing PR still fails closed
    const missingPr = await runPrepareStep({
      wrOverrides: { pull_requests: [] },
      commitPRs: [],
      branchPRs: [],
    });
    expect(missingPr.failures).toHaveLength(1);
    expect(missingPr.failures[0]).toContain('Could not find an open PR matching head SHA');

    // Different branch does NOT match stale identity and fails closed
    const differentBranch = await runPrepareStep({
      wrOverrides: { pull_requests: [] },
      commitPRs: [],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'different-branch',
            sha: newerSha,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(differentBranch.failures).toHaveLength(1);
    expect(differentBranch.failures[0]).toContain('Could not find an open PR matching head SHA');

    // Stale candidate cannot bypass unrelated SHA in wr.pull_requests or mismatched head_repository.id
    const staleWithBadWrSha = await runPrepareStep({
      wrOverrides: {
        pull_requests: [
          makeSameRepoPrEntry({
            head: {
              ref: 'issue-87-pr',
              sha: unrelatedSha,
              repo: { id: REPO_ID, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          }),
        ],
      },
      commitPRs: [],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: newerSha,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(staleWithBadWrSha.failures).toHaveLength(1);
    expect(staleWithBadWrSha.failures[0]).toContain('pull_requests[0] mismatch');

    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const staleWithRepoIdMismatch = await runPrepareStep({
      buildRunOverrides: { head_repository: forkRepo, pull_requests: [] },
      commitPRs: [],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: newerSha,
            repo: { id: 888888, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
          },
        }),
      },
    });
    expect(staleWithRepoIdMismatch.failures).toHaveLength(1);
    expect(staleWithRepoIdMismatch.failures[0]).toContain('head repository ID');

    // Ambiguous open PR (one at headSha + second stale on exact same head repo/branch) fails closed
    const ambiguousWithStale = await runPrepareStep({
      prsByNumber: {
        209: makePr({ number: 209 }),
        210: makePr({
          number: 210,
          head: {
            ref: 'issue-87-pr',
            sha: newerSha,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
      commitPRs: [{ number: 209 }],
      branchPRs: [{ number: 209 }, { number: 210 }],
    });
    expect(ambiguousWithStale.failures).toHaveLength(1);
    expect(ambiguousWithStale.failures[0]).toContain('Ambiguous match');

    // Unrelated-SHA PR targeting a non-default base branch does not trigger nonDefaultBaseMatches
    const nonDefaultUnrelatedSha = await runPrepareStep({
      wrOverrides: { pull_requests: [] },
      commitPRs: [],
      branchPRs: [{ number: 209 }],
      prsByNumber: {
        209: makePr({
          base: {
            ref: 'feature-base',
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
          head: {
            ref: 'issue-87-pr',
            sha: unrelatedSha,
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(nonDefaultUnrelatedSha.failures).toHaveLength(1);
    expect(nonDefaultUnrelatedSha.failures[0]).toContain('Could not find an open PR matching head SHA');
  });
});
