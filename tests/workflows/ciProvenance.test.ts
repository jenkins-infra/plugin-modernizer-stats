import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CI_WORKFLOW_FILE = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
const DEPLOY_PROD_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'deploy.yml');
const BUILD_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-build.yml');
const DEPLOY_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-deploy.yml');
const CLEANUP_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-cleanup.yml');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<void>;

function dedentWorkflowBlock(block: string): string {
  const lines = block.split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
}

function extractPrepareScript(workflowYaml: string): string {
  const marker = '- name: Resolve PR identity and verify CI and build artifact provenance';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(/script:\s*\|\r?\n([\s\S]*?)\r?\n\s*# ─+/);
  expect(scriptMatch).not.toBeNull();
  return dedentWorkflowBlock(scriptMatch![1]);
}

function extractDownloadBuildScript(workflowYaml: string): string {
  const marker = '- name: Download verified build artifact';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(/script:\s*\|\r?\n([\s\S]*?)\r?\n\s*- name: Safely extract build artifact/);
  expect(scriptMatch).not.toBeNull();
  return dedentWorkflowBlock(scriptMatch![1]);
}

function extractVerifyShaScript(workflowYaml: string): string {
  const marker = '- name: Verify checked-out commit SHA';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const runMatch = afterMarker.match(/run:\s*\|\r?\n([\s\S]*?)\r?\n\s*- name: Setup Node\.js/);
  expect(runMatch).not.toBeNull();
  return dedentWorkflowBlock(runMatch![1]);
}

function extractPreflightScript(workflowYaml: string): string {
  const marker = '- name: Verify PR state and head SHA before deployment';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(
    /script:\s*\|\r?\n([\s\S]*?)\r?\n\s*# Checkout only the trusted default branch/
  );
  expect(scriptMatch).not.toBeNull();
  return dedentWorkflowBlock(scriptMatch![1]);
}

function extractCleanupVerifyScript(workflowYaml: string): string {
  const marker = '- name: Verify PR cleanup event';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(
    /script:\s*\|\r?\n([\s\S]*?)\r?\n\s*# Checkout only the trusted default branch/
  );
  expect(scriptMatch).not.toBeNull();
  return dedentWorkflowBlock(scriptMatch![1]);
}

function resolveBashExecutable(): string {
  const candidates = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return 'bash';
}

const HEAD_SHA = '9f92425b78a5bda8408c9fbb7780d0fe74df220f';
const REPO_ID = 1242613990;
const CI_WORKFLOW_ID = 1001;
const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';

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

function makeCiRun(id = 4001, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: 'CI',
    workflow_id: CI_WORKFLOW_ID,
    path: CI_WORKFLOW_PATH,
    event: 'pull_request',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at: '2026-12-28T09:58:00Z',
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

function makeCiBuildJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 7101,
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-28T09:58:10Z',
    completed_at: '2026-12-28T10:00:00Z',
    ...overrides,
  };
}

function makeBuildPreviewJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 7102,
    name: 'build-preview',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-28T10:00:05Z',
    completed_at: '2026-12-28T10:00:40Z',
    ...overrides,
  };
}

function makeBuildArtifact(runId: number, overrides: Record<string, unknown> = {}) {
  return {
    id: 9001,
    name: 'pr-preview-build',
    expired: false,
    size_in_bytes: 2048,
    created_at: '2026-12-28T10:00:38Z',
    workflow_run: {
      id: runId,
      repository_id: REPO_ID,
    },
    ...overrides,
  };
}

interface PrepareHarnessOptions {
  ciRunOverrides?: Record<string, unknown> | null;
  workflowPayload?: Record<string, unknown>;
  latestJobs?: Array<Record<string, unknown>>;
  attemptsJobs?: Record<number, Array<Record<string, unknown>>>;
  attemptJobErrors?: Record<number, string>;
  listJobsError?: string;
  artifacts?: Array<Record<string, unknown>>;
  repoWorkflows?: Array<Record<string, unknown>>;
  prsByNumber?: Record<number, Record<string, unknown>>;
  commitPRs?: Array<{ number: number }>;
  branchPRs?: Array<{ number: number }>;
  repositoryPayload?: Record<string, unknown> | null;
}

async function runPrepareStep(options: PrepareHarnessOptions = {}) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractPrepareScript(workflowYaml);

  const ciRun = options.ciRunOverrides === null ? null : makeCiRun(4001, options.ciRunOverrides ?? {});

  const attemptsJobs: Record<number, Array<Record<string, unknown>>> = options.attemptsJobs ?? {
    1: [makeCiBuildJob(), makeBuildPreviewJob()],
  };
  const attemptNumber = Number(ciRun && ciRun.run_attempt ? ciRun.run_attempt : 1);
  const latestJobs = options.latestJobs ?? attemptsJobs[attemptNumber] ?? [makeCiBuildJob(), makeBuildPreviewJob()];

  const artifacts = options.artifacts ?? [makeBuildArtifact(ciRun ? (ciRun.id as number) : 4001)];

  const repoWorkflows = options.repoWorkflows ?? [
    { id: CI_WORKFLOW_ID, name: 'CI', path: CI_WORKFLOW_PATH, state: 'active' },
  ];

  const prsByNumber: Record<number, Record<string, unknown>> = options.prsByNumber ?? {
    209: makePr(),
  };

  const commitPRs = options.commitPRs ?? [{ number: 209 }];
  const branchPRs = options.branchPRs ?? [{ number: 209 }];

  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];
  let listJobsCalls = 0;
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
      if (fn === github.rest.actions.listJobsForWorkflowRun) {
        listJobsCalls++;
        expect(params.filter).toBe('latest');
        if (options.listJobsError) {
          throw new Error(options.listJobsError);
        }
        if (options.attemptJobErrors && options.attemptJobErrors[attemptNumber]) {
          throw new Error(options.attemptJobErrors[attemptNumber]);
        }
        return latestJobs;
      }
      if (fn === github.rest.actions.listWorkflowRunArtifacts) {
        listWorkflowRunArtifactsCalls++;
        return artifacts;
      }
      if (fn === github.rest.repos.listPullRequestsAssociatedWithCommit) {
        return commitPRs;
      }
      if (fn === github.rest.pulls.list) {
        return branchPRs;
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
        listJobsForWorkflowRun: async () => ({ data: { jobs: latestJobs } }),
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
      ...(options.workflowPayload ? { workflow: options.workflowPayload } : {}),
      workflow_run: ciRun,
    },
  };

  const fn = new AsyncFunction('console', 'core', 'github', 'context', script);
  await fn({ log: () => {} }, core, github, context);

  return { failures, outputs, infos, listJobsCalls, listWorkflowRunArtifactsCalls };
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
  const artifacts = options.artifacts ?? [makeBuildArtifact(4001)];
  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const downloadedArtifactIds: number[] = [];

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
        downloadArtifact: async ({ artifact_id }: { artifact_id: number }) => {
          downloadedArtifactIds.push(artifact_id);
          return { data: Buffer.from('PK\x05\x06' + '\x00'.repeat(18)) };
        },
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
      PRODUCER_RUN_ID: options.producerRunId ?? '4001',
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

  return { failures, outputs, downloadedArtifactIds };
}

async function runPreflightStep(options: {
  pr?: Record<string, unknown>;
  ciRuns?: Array<Record<string, unknown>>;
  listWorkflowRunsError?: string;
  expectedPr?: string;
  expectedSha?: string;
  expectedHeadRepo?: string;
  expectedHeadBranch?: string;
  expectedRunId?: string;
  expectedRunAttempt?: string;
  ciWorkflowId?: string;
}) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractPreflightScript(workflowYaml);

  const pr = options.pr ?? makePr();
  const ciRuns = options.ciRuns ?? [makeCiRun(4001)];
  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];
  let listWorkflowRunsCalls = 0;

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
      if (fn === github.rest.actions.listWorkflowRuns) {
        listWorkflowRunsCalls++;
        expect(params.event).toBe('pull_request');
        if (options.listWorkflowRunsError) {
          throw new Error(options.listWorkflowRunsError);
        }
        return ciRuns;
      }
      throw new Error(`Unexpected paginate endpoint with params: ${JSON.stringify(params)}`);
    },
    rest: {
      pulls: {
        get: async () => ({ data: pr }),
      },
      actions: {
        listWorkflowRuns: async () => ({ data: { workflow_runs: ciRuns } }),
      },
    },
  };

  const context = {
    repo: { owner: 'jenkins-infra', repo: 'plugin-modernizer-stats' },
    payload: {
      repository: { id: REPO_ID, default_branch: 'main' },
    },
  };

  const fakeProcess = {
    ...process,
    env: {
      ...process.env,
      EXPECTED_PR: options.expectedPr ?? '209',
      EXPECTED_SHA: options.expectedSha ?? HEAD_SHA,
      EXPECTED_HEAD_REPO: options.expectedHeadRepo ?? 'jenkins-infra/plugin-modernizer-stats',
      EXPECTED_HEAD_BRANCH: options.expectedHeadBranch ?? 'issue-87-pr',
      EXPECTED_RUN_ID: options.expectedRunId ?? '4001',
      EXPECTED_RUN_ATTEMPT: options.expectedRunAttempt ?? '1',
      CI_WORKFLOW_ID: options.ciWorkflowId ?? String(CI_WORKFLOW_ID),
    },
  };

  const fn = new AsyncFunction('process', 'console', 'core', 'github', 'context', script);
  await fn(fakeProcess, { log: () => {} }, core, github, context);

  return { failures, outputs, infos, listWorkflowRunsCalls };
}

async function runCleanupVerifyStep(
  options: {
    payloadPr?: Record<string, unknown> | null;
    apiPr?: Record<string, unknown>;
    repositoryPayload?: Record<string, unknown> | null;
  } = {}
) {
  const workflowYaml = readFileSync(CLEANUP_PREVIEW_PATH, 'utf8');
  const script = extractCleanupVerifyScript(workflowYaml);

  const payloadPr =
    options.payloadPr === null ? undefined : (options.payloadPr ?? makePr({ state: 'closed', merged: true }));
  const apiPr = options.apiPr ?? makePr({ state: 'closed', merged: true });
  const repositoryPayload =
    options.repositoryPayload === null
      ? undefined
      : (options.repositoryPayload ?? { id: REPO_ID, default_branch: 'main' });

  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];
  let pullsGetCalls = 0;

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
    rest: {
      pulls: {
        get: async () => {
          pullsGetCalls++;
          return { data: apiPr };
        },
      },
    },
  };

  const context = {
    repo: { owner: 'jenkins-infra', repo: 'plugin-modernizer-stats' },
    payload: {
      ...(repositoryPayload === undefined ? {} : { repository: repositoryPayload }),
      ...(payloadPr === undefined ? {} : { pull_request: payloadPr }),
    },
  };

  const fn = new AsyncFunction('console', 'core', 'github', 'context', script);
  await fn({ log: () => {} }, core, github, context);

  return { failures, outputs, infos, pullsGetCalls };
}

describe('Two-workflow PR preview security architecture', () => {
  it('extends ci.yml with gated read-only build-preview job after CI checks pass and removes pr-preview-build.yml', () => {
    expect(existsSync(BUILD_PREVIEW_PATH)).toBe(false);
    expect(existsSync(DEPLOY_PROD_PATH)).toBe(true);

    const ciYaml = readFileSync(CI_WORKFLOW_FILE, 'utf8');

    expect(ciYaml).toMatch(/^name:\s*CI\s*$/m);
    expect(ciYaml).toMatch(/^on:\s*\r?\n\s*pull_request:\s*\r?\n\s*branches:\s*\[main\]/m);
    expect(ciYaml).toMatch(/^permissions:\s*\{\}/m);
    expect(ciYaml).toMatch(/build:\s*\r?\n[\s\S]*?permissions:\s*\r?\n\s*contents:\s*read/);
    expect(ciYaml).toMatch(
      /build-preview:\s*\r?\n\s*needs:\s*build\s*\r?\n[\s\S]*?permissions:\s*\r?\n\s*contents:\s*read/
    );
    expect(ciYaml).toContain('ref: ${{ github.event.pull_request.head.sha }}');
    expect(ciYaml).toContain('persist-credentials: false');
    expect(ciYaml).toContain('package-manager-cache: false');
    expect(ciYaml).toContain('npx vite build --base "/${REPO_NAME}/pr-preview/pr-${PR_NUMBER}/"');
    expect(ciYaml).toContain('node scripts/copy-404.js');
    expect(ciYaml).toContain('name: pr-preview-build');
    expect(ciYaml).not.toContain('pr-preview-meta');
    expect(ciYaml).not.toContain('secrets.');
  });

  it('triggers pr-preview-deploy.yml exclusively on CI workflow_run with tight job permissions and gh-pages lock', () => {
    const deployYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');

    expect(deployYaml).toMatch(/^on:\s*\r?\n\s*workflow_run:\s*\r?\n\s*workflows:\s*\['CI'\]/m);
    expect(deployYaml).not.toContain('Build PR Preview');
    expect(deployYaml).toMatch(/^permissions:\s*\{\}/m);
    expect(deployYaml).toMatch(
      /prepare:[\s\S]*?permissions:\s*\r?\n\s*actions:\s*read\s*\r?\n\s*pull-requests:\s*read/
    );
    expect(deployYaml).toMatch(
      /deploy-preview:[\s\S]*?permissions:\s*\r?\n\s*actions:\s*read\s*\r?\n\s*contents:\s*write\s*\r?\n\s*pull-requests:\s*write/
    );
    expect(deployYaml).toContain('group: gh-pages');
    expect(deployYaml).toContain('cancel-in-progress: false');
    expect(deployYaml).toContain('queue: max');
    expect(deployYaml).toContain('rossjrw/pr-preview-action');
    expect(deployYaml).toContain('marocchino/sticky-pull-request-comment');
  });

  it('allows pr-preview-cleanup.yml to clean up closed PRs regardless of target branch safely', () => {
    const cleanupYaml = readFileSync(CLEANUP_PREVIEW_PATH, 'utf8');

    expect(cleanupYaml).toMatch(/on:\s*\r?\n\s*pull_request_target:\s*\r?\n\s*types:\s*\r?\n\s*-\s*closed\s*\r?\n/);
    expect(cleanupYaml).not.toContain('branches: [main]');
    expect(cleanupYaml).toContain('github.event.pull_request.base.repo.full_name == github.repository');
    expect(cleanupYaml).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(cleanupYaml).toContain('group: gh-pages');
    expect(cleanupYaml).toContain('cancel-in-progress: false');
    expect(cleanupYaml).toContain('queue: max');
  });
});

describe('pr-preview-deploy.yml CI workflow_run provenance, job, and artifact security', () => {
  it('succeeds when triggered by pull_request CI workflow_run and verifies jobs, PR, and build artifact', async () => {
    const res = await runPrepareStep();
    expect(res.failures).toEqual([]);
    expect(res.outputs).toEqual({
      'should-deploy': 'true',
      'pr-number': '209',
      'pr-head-sha': HEAD_SHA,
      'pr-head-repo': 'jenkins-infra/plugin-modernizer-stats',
      'pr-head-branch': 'issue-87-pr',
      'build-artifact-id': '9001',
      'producer-run-id': '4001',
      'producer-run-attempt': '1',
      'ci-workflow-id': String(CI_WORKFLOW_ID),
    });
    expect(res.listJobsCalls).toBe(1);
    expect(res.listWorkflowRunArtifactsCalls).toBe(1);
  });

  it('ignores extra PR-uploaded artifacts while strictly selecting pr-preview-build', async () => {
    const res = await runPrepareStep({
      artifacts: [
        {
          id: 8888,
          name: 'pr-preview-meta',
          expired: false,
          size_in_bytes: 64,
          created_at: '2026-12-28T10:00:10Z',
          workflow_run: { id: 4001, repository_id: REPO_ID },
        },
        makeBuildArtifact(4001, {
          id: 9001,
          name: 'pr-preview-build',
          created_at: '2026-12-28T10:00:25Z',
        }),
        {
          id: 9999,
          name: 'evil-extra',
          expired: false,
          size_in_bytes: 64,
          created_at: '2026-12-28T10:00:30Z',
          workflow_run: { id: 4001, repository_id: REPO_ID },
        },
      ],
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['build-artifact-id']).toBe('9001');
  });

  it('fails closed on non-pull_request events, spoofed CI workflow_id, or mismatched payload workflow', async () => {
    const nonPrEvent = await runPrepareStep({
      ciRunOverrides: { event: 'push' },
    });
    expect(nonPrEvent.failures).toHaveLength(1);
    expect(nonPrEvent.failures[0]).toContain("expected 'pull_request'");

    const spoofedWorkflow = await runPrepareStep({
      ciRunOverrides: {
        name: 'CI',
        workflow_id: 9999,
        path: '.github/workflows/fake-ci.yml',
      },
    });
    expect(spoofedWorkflow.failures).toHaveLength(1);
    expect(spoofedWorkflow.failures[0]).toContain('Untrusted triggering workflow_run');

    const payloadWfMismatch = await runPrepareStep({
      workflowPayload: { id: 9999, path: '.github/workflows/fake-ci.yml' },
    });
    expect(payloadWfMismatch.failures).toHaveLength(1);
    expect(payloadWfMismatch.failures[0]).toContain('Triggering event workflow mismatch');
  });

  it('fails closed when expected CI workflow path is missing, inactive, duplicate, or renamed', async () => {
    const missingCi = await runPrepareStep({
      repoWorkflows: [{ id: 9999, name: 'CI', path: '.github/workflows/rogue.yml', state: 'active' }],
    });
    expect(missingCi.failures).toHaveLength(1);
    expect(missingCi.failures[0]).toContain("Expected exactly 1 registered workflow at '.github/workflows/ci.yml'");

    const inactiveCi = await runPrepareStep({
      repoWorkflows: [{ id: CI_WORKFLOW_ID, name: 'CI', path: CI_WORKFLOW_PATH, state: 'disabled_manually' }],
    });
    expect(inactiveCi.failures).toHaveLength(1);
    expect(inactiveCi.failures[0]).toContain('is invalid or inactive');

    const renamedCi = await runPrepareStep({
      repoWorkflows: [{ id: CI_WORKFLOW_ID, name: 'Not CI', path: CI_WORKFLOW_PATH, state: 'active' }],
    });
    expect(renamedCi.failures).toHaveLength(1);
    expect(renamedCi.failures[0]).toContain("has unexpected name 'Not CI', expected 'CI'");
  });

  it('fails closed when CI run jobs are missing, failed, duplicated, or missing timestamps', async () => {
    const missingPreviewJob = await runPrepareStep({
      attemptsJobs: { 1: [makeCiBuildJob()] },
    });
    expect(missingPreviewJob.failures).toHaveLength(1);
    expect(missingPreviewJob.failures[0]).toContain("Expected exactly 2 jobs ('build' and 'build-preview')");

    const extraJob = await runPrepareStep({
      attemptsJobs: {
        1: [
          makeCiBuildJob(),
          makeBuildPreviewJob(),
          { id: 7103, name: 'rogue', status: 'completed', conclusion: 'success' },
        ],
      },
    });
    expect(extraJob.failures).toHaveLength(1);
    expect(extraJob.failures[0]).toContain("Expected exactly 2 jobs ('build' and 'build-preview')");

    const failedBuild = await runPrepareStep({
      attemptsJobs: {
        1: [makeCiBuildJob({ conclusion: 'failure' }), makeBuildPreviewJob()],
      },
    });
    expect(failedBuild.failures).toHaveLength(1);
    expect(failedBuild.failures[0]).toContain('CI jobs did not both succeed cleanly');

    const skippedPreview = await runPrepareStep({
      attemptsJobs: {
        1: [makeCiBuildJob(), makeBuildPreviewJob({ conclusion: 'skipped' })],
      },
    });
    expect(skippedPreview.failures).toHaveLength(1);
    expect(skippedPreview.failures[0]).toContain('CI jobs did not both succeed cleanly');

    const missingStartedAt = await runPrepareStep({
      attemptsJobs: {
        1: [makeCiBuildJob(), makeBuildPreviewJob({ started_at: undefined })],
      },
    });
    expect(missingStartedAt.failures).toHaveLength(1);
    expect(missingStartedAt.failures[0]).toContain('Missing timestamp for build-preview job started_at');
  });

  it('supports clean reruns on attempt 2 while rejecting invalid run_attempt and pre-start artifacts', async () => {
    const validRerun = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeCiBuildJob({ started_at: '2026-12-28T09:50:00Z', completed_at: '2026-12-28T09:51:00Z' }),
          makeBuildPreviewJob({
            conclusion: 'failure',
            started_at: '2026-12-28T09:51:05Z',
            completed_at: '2026-12-28T09:51:30Z',
          }),
        ],
        2: [
          makeCiBuildJob({ started_at: '2026-12-28T10:00:00Z', completed_at: '2026-12-28T10:01:00Z' }),
          makeBuildPreviewJob({
            started_at: '2026-12-28T10:01:05Z',
            completed_at: '2026-12-28T10:01:40Z',
          }),
        ],
      },
      artifacts: [makeBuildArtifact(4001, { created_at: '2026-12-28T10:01:35Z' })],
    });
    expect(validRerun.failures).toEqual([]);
    expect(validRerun.outputs['should-deploy']).toBe('true');

    const preStartArtifact = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      attemptsJobs: {
        2: [
          makeCiBuildJob(),
          makeBuildPreviewJob({
            started_at: '2026-12-28T10:01:05Z',
            completed_at: '2026-12-28T10:01:40Z',
          }),
        ],
      },
      artifacts: [makeBuildArtifact(4001, { created_at: '2026-12-28T09:51:20Z' })],
    });
    expect(preStartArtifact.failures).toHaveLength(1);
    expect(preStartArtifact.failures[0]).toContain('predates current build-preview start');

    for (const badAttempt of [21, 0, -1, null]) {
      const badAttemptRes = await runPrepareStep({
        ciRunOverrides: { run_attempt: badAttempt },
      });
      expect(badAttemptRes.failures).toHaveLength(1);
      expect(badAttemptRes.failures[0]).toContain('has invalid run_attempt');
      expect(badAttemptRes.listJobsCalls).toBe(0);
    }
  });

  it('supports partial reruns via latest job evaluations while preserving attempt and artifact timestamp checks', async () => {
    // Case 1: build succeeded in attempt 1, build-preview failed in attempt 1 and was partially re-run in attempt 2
    const partialBuildPreviewRerun = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [
        makeCiBuildJob({
          run_attempt: 1,
          started_at: '2026-12-28T09:58:10Z',
          completed_at: '2026-12-28T10:00:00Z',
        }),
        makeBuildPreviewJob({
          run_attempt: 2,
          started_at: '2026-12-28T10:05:00Z',
          completed_at: '2026-12-28T10:05:40Z',
        }),
      ],
      artifacts: [makeBuildArtifact(4001, { created_at: '2026-12-28T10:05:35Z' })],
    });
    expect(partialBuildPreviewRerun.failures).toEqual([]);
    expect(partialBuildPreviewRerun.outputs['should-deploy']).toBe('true');
    expect(partialBuildPreviewRerun.outputs['producer-run-attempt']).toBe('2');

    // Stale artifact predating attempt 2 build-preview start is still rejected
    const staleAttempt1Artifact = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [
        makeCiBuildJob({ run_attempt: 1 }),
        makeBuildPreviewJob({
          run_attempt: 2,
          started_at: '2026-12-28T10:05:00Z',
          completed_at: '2026-12-28T10:05:40Z',
        }),
      ],
      artifacts: [makeBuildArtifact(4001, { created_at: '2026-12-28T10:00:38Z' })],
    });
    expect(staleAttempt1Artifact.failures).toHaveLength(1);
    expect(staleAttempt1Artifact.failures[0]).toContain('predates current build-preview start');

    // Case 2: build-preview succeeded in attempt 1 and only build was partially re-run in attempt 2
    const partialBuildOnlyRerun = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [
        makeCiBuildJob({
          run_attempt: 2,
          started_at: '2026-12-28T10:05:00Z',
          completed_at: '2026-12-28T10:06:00Z',
        }),
        makeBuildPreviewJob({
          run_attempt: 1,
          started_at: '2026-12-28T10:00:05Z',
          completed_at: '2026-12-28T10:00:40Z',
        }),
      ],
      artifacts: [makeBuildArtifact(4001, { created_at: '2026-12-28T10:00:38Z' })],
    });
    expect(partialBuildOnlyRerun.failures).toEqual([]);
    expect(partialBuildOnlyRerun.outputs['should-deploy']).toBe('true');

    // Case 3: Both old (attempt 1) and new (attempt 2) pr-preview-build artifacts exist in the same run
    const multiAttemptArtifacts = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [
        makeCiBuildJob({ run_attempt: 1 }),
        makeBuildPreviewJob({
          run_attempt: 2,
          started_at: '2026-12-28T10:05:00Z',
          completed_at: '2026-12-28T10:05:40Z',
        }),
      ],
      artifacts: [
        makeBuildArtifact(4001, { id: 9001, created_at: '2026-12-28T10:00:38Z' }),
        makeBuildArtifact(4001, { id: 9002, created_at: '2026-12-28T10:05:35Z' }),
      ],
    });
    expect(multiAttemptArtifacts.failures).toEqual([]);
    expect(multiAttemptArtifacts.outputs['should-deploy']).toBe('true');
    expect(multiAttemptArtifacts.outputs['build-artifact-id']).toBe('9002');

    // Fails closed if two pr-preview-build artifacts both have created_at >= current build-preview start
    const duplicateCurrentArtifacts = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [
        makeCiBuildJob({ run_attempt: 1 }),
        makeBuildPreviewJob({
          run_attempt: 2,
          started_at: '2026-12-28T10:05:00Z',
          completed_at: '2026-12-28T10:05:40Z',
        }),
      ],
      artifacts: [
        makeBuildArtifact(4001, { id: 9001, created_at: '2026-12-28T10:05:10Z' }),
        makeBuildArtifact(4001, { id: 9002, created_at: '2026-12-28T10:05:35Z' }),
      ],
    });
    expect(duplicateCurrentArtifacts.failures).toHaveLength(1);
    expect(duplicateCurrentArtifacts.failures[0]).toContain('found 2');

    // Fails closed if created_at is missing or invalid on any pr-preview-build artifact
    for (const badCreatedAt of [undefined, null, '', 'not-a-date']) {
      const badTimestamp = await runPrepareStep({
        artifacts: [makeBuildArtifact(4001, { created_at: badCreatedAt })],
      });
      expect(badTimestamp.failures).toHaveLength(1);
      expect(badTimestamp.failures[0]).toMatch(/Missing timestamp|Invalid timestamp/);
    }

    // Fails closed if latest jobs contain a higher run_attempt than triggering wr.run_attempt
    const futureJobAttempt = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [makeCiBuildJob({ run_attempt: 2 }), makeBuildPreviewJob({ run_attempt: 3 })],
    });
    expect(futureJobAttempt.failures).toHaveLength(1);
    expect(futureJobAttempt.failures[0]).toContain('invalid run_attempt=3');

    // Fails closed if neither latest job matches wr.run_attempt
    const misalignedAttempts = await runPrepareStep({
      ciRunOverrides: { run_attempt: 2 },
      latestJobs: [makeCiBuildJob({ run_attempt: 1 }), makeBuildPreviewJob({ run_attempt: 1 })],
    });
    expect(misalignedAttempts.failures).toHaveLength(1);
    expect(misalignedAttempts.failures[0]).toContain('do not align with triggering run_attempt=2');

    // Fails closed if listJobsForWorkflowRun errors
    const listErr = await runPrepareStep({ listJobsError: 'API rate limit' });
    expect(listErr.failures).toHaveLength(1);
    expect(listErr.failures[0]).toContain('Failed to list latest jobs for CI run 4001');
  });

  it('skips cleanly when PR already closed and fails closed on ambiguity or non-default base', async () => {
    const closedRes = await runPrepareStep({
      prsByNumber: { 209: makePr({ state: 'closed' }) },
    });
    expect(closedRes.failures).toEqual([]);
    expect(closedRes.outputs['should-deploy']).toBe('false');

    const ambiguousRes = await runPrepareStep({
      prsByNumber: {
        209: makePr({ number: 209 }),
        210: makePr({ number: 210 }),
      },
      commitPRs: [{ number: 209 }, { number: 210 }],
      branchPRs: [{ number: 209 }, { number: 210 }],
    });
    expect(ambiguousRes.failures).toHaveLength(1);
    expect(ambiguousRes.failures[0]).toContain('Ambiguous match');

    const nonDefaultBase = await runPrepareStep({
      prsByNumber: {
        209: makePr({
          base: { ref: 'develop', repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' } },
        }),
      },
    });
    expect(nonDefaultBase.failures).toHaveLength(1);
    expect(nonDefaultBase.failures[0]).toContain("does not target 'main'");
  });

  it('fails closed when same-repo pull_requests on CI run is missing, ambiguous, or mismatched', async () => {
    const missingSameRepo = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
    });
    expect(missingSameRepo.failures).toHaveLength(1);
    expect(missingSameRepo.failures[0]).toContain('missing an associated pull_requests entry');

    const ambiguousSameRepo = await runPrepareStep({
      ciRunOverrides: { pull_requests: [makeSameRepoPrEntry({ number: 209 }), makeSameRepoPrEntry({ number: 210 })] },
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
    expect(ambiguousSameRepo.failures).toHaveLength(1);
    expect(ambiguousSameRepo.failures[0]).toContain('ambiguous pull_requests entries');

    const mismatchedSha = await runPrepareStep({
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
    expect(mismatchedSha.failures).toHaveLength(1);
    expect(mismatchedSha.failures[0]).toContain('pull_requests[0] mismatch');
  });

  it('supports fork PRs with empty ciRun.pull_requests and enforces head_repository.id provenance', async () => {
    const forkHeadRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };

    const okFork = await runPrepareStep({
      ciRunOverrides: { head_repository: forkHeadRepo, pull_requests: [] },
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
    expect(okFork.failures).toEqual([]);
    expect(okFork.outputs['should-deploy']).toBe('true');

    const spoofedForkRepoId = await runPrepareStep({
      ciRunOverrides: { head_repository: forkHeadRepo, pull_requests: [] },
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
    expect(spoofedForkRepoId.failures).toHaveLength(1);
    expect(spoofedForkRepoId.failures[0]).toContain('head repository ID (888888) does not match CI run');
  });

  it('fails closed on missing or invalid head_repository.id or pr.head.repo.id (same-repo and fork)', async () => {
    for (const badId of [undefined, null, 0, -5, '777777', 1.5]) {
      const badWrId = await runPrepareStep({
        ciRunOverrides: {
          head_repository: {
            id: badId,
            full_name: 'jenkins-infra/plugin-modernizer-stats',
            owner: { login: 'jenkins-infra' },
          },
        },
      });
      expect(badWrId.failures).toHaveLength(1);
      expect(badWrId.failures[0]).toContain('Incomplete or invalid CI workflow_run event data');
      expect(badWrId.outputs['should-deploy']).toBeUndefined();

      const forkHeadRepo = {
        id: 777777,
        full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
        owner: { login: 'Saraswat-Deepika' },
      };
      const badPrId = await runPrepareStep({
        ciRunOverrides: { head_repository: forkHeadRepo, pull_requests: [] },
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
      expect(badPrId.failures).toHaveLength(1);
      expect(badPrId.failures[0]).toContain('missing or invalid head.repo.id');
      expect(badPrId.outputs['should-deploy']).toBeUndefined();
    }
  });

  it('fails closed on expired or wrong-run build artifacts and enforces strict positive safe int repository IDs', async () => {
    const expired = await runPrepareStep({
      artifacts: [makeBuildArtifact(4001, { expired: true })],
    });
    expect(expired.failures).toHaveLength(1);
    expect(expired.failures[0]).toContain('is expired');

    const wrongRun = await runPrepareStep({
      artifacts: [makeBuildArtifact(9999)],
    });
    expect(wrongRun.failures).toHaveLength(1);
    expect(wrongRun.failures[0]).toContain('producer run mismatch');

    const downloadMatch = await runDownloadBuildStep({
      artifacts: [makeBuildArtifact(4001, { workflow_run: { id: 4001, repository_id: REPO_ID } })],
    });
    expect(downloadMatch.failures).toEqual([]);
    expect(downloadMatch.outputs['build-zip-path']).toBeTruthy();

    // Multi-attempt partial rerun: old (9001) and new (9002) pr-preview-build artifacts in same run -> downloads exact ID 9002
    const downloadMultiAttempt = await runDownloadBuildStep({
      buildArtifactId: '9002',
      artifacts: [
        makeBuildArtifact(4001, { id: 9001, created_at: '2026-12-28T10:00:38Z' }),
        makeBuildArtifact(4001, { id: 9002, created_at: '2026-12-28T10:05:35Z' }),
      ],
    });
    expect(downloadMultiAttempt.failures).toEqual([]);
    expect(downloadMultiAttempt.downloadedArtifactIds).toEqual([9002]);
    expect(downloadMultiAttempt.outputs['build-zip-path']).toBeTruthy();

    // Fails closed if artifact ID exists under a wrong name or is missing
    const downloadWrongName = await runDownloadBuildStep({
      buildArtifactId: '9002',
      artifacts: [makeBuildArtifact(4001, { id: 9001 }), makeBuildArtifact(4001, { id: 9002, name: 'other-artifact' })],
    });
    expect(downloadWrongName.failures).toHaveLength(1);
    expect(downloadWrongName.failures[0]).toContain('matching ID 9002');
    expect(downloadWrongName.downloadedArtifactIds).toEqual([]);

    for (const badArtRepoId of [undefined, null, 0, -5, '777777', 1.5, 424242]) {
      const prepareBadArtRepo = await runPrepareStep({
        artifacts: [makeBuildArtifact(4001, { workflow_run: { id: 4001, repository_id: badArtRepoId } })],
      });
      expect(prepareBadArtRepo.failures).toHaveLength(1);
      expect(prepareBadArtRepo.failures[0]).toMatch(
        /missing or invalid workflow_run\.repository_id|repository_id mismatch/
      );
      expect(prepareBadArtRepo.outputs['should-deploy']).toBeUndefined();

      const downloadBadArtRepo = await runDownloadBuildStep({
        artifacts: [makeBuildArtifact(4001, { workflow_run: { id: 4001, repository_id: badArtRepoId } })],
      });
      expect(downloadBadArtRepo.failures).toHaveLength(1);
      expect(downloadBadArtRepo.failures[0]).toContain('Build artifact provenance/integrity check failed');
      expect(downloadBadArtRepo.outputs['build-zip-path']).toBeUndefined();
    }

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

  it('safely skips stale builds when PR head has advanced while preserving provenance and ambiguity checks', async () => {
    const newerSha = '1111111111111111111111111111111111111111';
    const unrelatedSha = '2222222222222222222222222222222222222222';

    const staleSameRepo = await runPrepareStep({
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
    expect(staleSameRepo.failures).toEqual([]);
    expect(staleSameRepo.outputs['should-deploy']).toBe('false');
    expect(staleSameRepo.infos.some((m) => m.includes('PR head SHA advanced') && m.includes(newerSha))).toBe(true);

    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const staleFork = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepo, pull_requests: [] },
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

    const missingPr = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
      commitPRs: [],
      branchPRs: [],
    });
    expect(missingPr.failures).toHaveLength(1);
    expect(missingPr.failures[0]).toContain('Could not find an open PR matching head SHA');

    const staleWithBadWrSha = await runPrepareStep({
      ciRunOverrides: {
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

    const staleWithRepoIdMismatch = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepo, pull_requests: [] },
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

    const nonDefaultUnrelatedSha = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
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

describe('CI checkout SHA, deploy preflight, and cleanup runtime checks', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function setupCommitFixture(): { repoDir: string; commitSha: string; otherSha: string } {
    const baseDir = mkdtempSync(path.join(os.tmpdir(), 'build-sha-check-'));
    tempDirs.push(baseDir);

    const repoDir = path.join(baseDir, 'repo');
    rmSync(repoDir, { recursive: true, force: true });
    execFileSync('git', ['init', '--initial-branch=main', repoDir]);
    execFileSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'CI Test'], { cwd: repoDir });

    writeFileSync(path.join(repoDir, 'file.txt'), 'first\n', 'utf8');
    execFileSync('git', ['add', 'file.txt'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'First commit'], { cwd: repoDir });
    const otherSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

    writeFileSync(path.join(repoDir, 'file.txt'), 'second\n', 'utf8');
    execFileSync('git', ['add', 'file.txt'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'Second commit'], { cwd: repoDir });
    const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();

    return { repoDir, commitSha, otherSha };
  }

  function runVerifyShaShell(script: string, cwd: string, expectedSha: string): { status: number; output: string } {
    const bash = resolveBashExecutable();
    try {
      const stdout = execFileSync(bash, ['-eo', 'pipefail', '-c', script], {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          EXPECTED_SHA: expectedSha,
        },
      });
      return { status: 0, output: stdout };
    } catch (err) {
      const error = err as { status?: number; stdout?: string; stderr?: string };
      return {
        status: error.status ?? 1,
        output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
      };
    }
  }

  it('executes Verify checked-out commit SHA script from ci.yml against git fixtures', () => {
    const ciYaml = readFileSync(CI_WORKFLOW_FILE, 'utf8');
    const verifyShaScript = extractVerifyShaScript(ciYaml);
    const { repoDir, commitSha, otherSha } = setupCommitFixture();

    const matching = runVerifyShaShell(verifyShaScript, repoDir, commitSha);
    expect(matching.status).toBe(0);
    expect(matching.output).toContain(`Expected SHA: ${commitSha}`);

    const upperMatching = runVerifyShaShell(verifyShaScript, repoDir, commitSha.toUpperCase());
    expect(upperMatching.status).toBe(0);
    expect(upperMatching.output).toContain(`Expected SHA: ${commitSha}`);

    const mismatch = runVerifyShaShell(verifyShaScript, repoDir, otherSha);
    expect(mismatch.status).not.toBe(0);
    expect(mismatch.output).toContain('does not match expected PR head SHA');

    for (const invalidExpected of ['', 'HEAD', 'abc123', 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz']) {
      const invalidRes = runVerifyShaShell(verifyShaScript, repoDir, invalidExpected);
      expect(invalidRes.status).not.toBe(0);
      expect(invalidRes.output).toContain('Missing or invalid expected PR head SHA');
    }
  });

  it('executes deploy-preview preflight script and fails closed on queued close, SHA advance, base change, or head change', async () => {
    const ok = await runPreflightStep({});
    expect(ok.failures).toEqual([]);
    expect(ok.outputs['deploy-ready']).toBe('true');

    const closedWhileQueued = await runPreflightStep({
      pr: makePr({ state: 'closed' }),
    });
    expect(closedWhileQueued.failures).toEqual([]);
    expect(closedWhileQueued.outputs['deploy-ready']).toBe('false');
    expect(closedWhileQueued.infos.some((m) => m.includes("became 'closed' while queued"))).toBe(true);

    const newerSha = '1111111111111111111111111111111111111111';
    const advancedWhileQueued = await runPreflightStep({
      pr: makePr({
        head: {
          ref: 'issue-87-pr',
          sha: newerSha,
          repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
        },
      }),
    });
    expect(advancedWhileQueued.failures).toEqual([]);
    expect(advancedWhileQueued.outputs['deploy-ready']).toBe('false');
    expect(advancedWhileQueued.infos.some((m) => m.includes('head SHA advanced'))).toBe(true);

    const baseBranchChanged = await runPreflightStep({
      pr: makePr({
        base: {
          ref: 'release',
          repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
        },
      }),
    });
    expect(baseBranchChanged.failures).toHaveLength(1);
    expect(baseBranchChanged.failures[0]).toContain('base mismatch');
    expect(baseBranchChanged.outputs['deploy-ready']).toBeUndefined();

    const headRepoChanged = await runPreflightStep({
      pr: makePr({
        head: {
          ref: 'issue-87-pr',
          sha: HEAD_SHA,
          repo: { id: 777777, full_name: 'someone-else/plugin-modernizer-stats' },
        },
      }),
    });
    expect(headRepoChanged.failures).toHaveLength(1);
    expect(headRepoChanged.failures[0]).toContain('head repository/branch changed unexpectedly');
    expect(headRepoChanged.outputs['deploy-ready']).toBeUndefined();

    const headBranchChanged = await runPreflightStep({
      pr: makePr({
        head: {
          ref: 'renamed-branch',
          sha: HEAD_SHA,
          repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
        },
      }),
    });
    expect(headBranchChanged.failures).toHaveLength(1);
    expect(headBranchChanged.failures[0]).toContain('head repository/branch changed unexpectedly');
    expect(headBranchChanged.outputs['deploy-ready']).toBeUndefined();
  });

  it('skips queued deploy-preview safely when triggering CI run or attempt is superseded, running, or failed', async () => {
    // Superseding CI run created for same head SHA (even if still in_progress or failed or succeeded)
    for (const newerState of [
      { status: 'in_progress', conclusion: null },
      { status: 'completed', conclusion: 'failure' },
      { status: 'completed', conclusion: 'success' },
    ]) {
      const supersededByNewRun = await runPreflightStep({
        ciRuns: [
          makeCiRun(4001, { created_at: '2026-12-28T09:58:00Z', run_attempt: 1 }),
          makeCiRun(4002, { created_at: '2026-12-28T10:02:00Z', run_attempt: 1, ...newerState }),
        ],
      });
      expect(supersededByNewRun.failures).toEqual([]);
      expect(supersededByNewRun.outputs['deploy-ready']).toBe('false');
      expect(supersededByNewRun.infos.some((m) => m.includes('no longer the latest CI run'))).toBe(true);
    }

    // Same CI run ID re-run to a newer run_attempt while queued (in_progress, failure, or success)
    for (const attemptState of [
      { status: 'in_progress', conclusion: null },
      { status: 'completed', conclusion: 'failure' },
      { status: 'completed', conclusion: 'success' },
    ]) {
      const supersededByAttempt = await runPreflightStep({
        expectedRunId: '4001',
        expectedRunAttempt: '1',
        ciRuns: [makeCiRun(4001, { run_attempt: 2, ...attemptState })],
      });
      expect(supersededByAttempt.failures).toEqual([]);
      expect(supersededByAttempt.outputs['deploy-ready']).toBe('false');
      expect(supersededByAttempt.infos.some((m) => m.includes('no longer the latest attempt'))).toBe(true);
    }

    // Triggering CI run itself is no longer completed/success
    const degradedTriggerRun = await runPreflightStep({
      ciRuns: [makeCiRun(4001, { run_attempt: 1, status: 'completed', conclusion: 'cancelled' })],
    });
    expect(degradedTriggerRun.failures).toEqual([]);
    expect(degradedTriggerRun.outputs['deploy-ready']).toBe('false');
    expect(degradedTriggerRun.infos.some((m) => m.includes('completed/cancelled'))).toBe(true);

    // Triggering CI run missing from head_sha run list skips safely
    const missingTriggerRun = await runPreflightStep({
      ciRuns: [],
    });
    expect(missingTriggerRun.failures).toEqual([]);
    expect(missingTriggerRun.outputs['deploy-ready']).toBe('false');
    expect(missingTriggerRun.infos.some((m) => m.includes('was not found'))).toBe(true);

    // Unrelated workflow or different fork repo run sharing commit SHA is ignored; current partial rerun attempt 2 deploys
    const partialRerunOk = await runPreflightStep({
      expectedRunId: '4001',
      expectedRunAttempt: '2',
      ciRuns: [
        makeCiRun(4001, { run_attempt: 2, status: 'completed', conclusion: 'success' }),
        makeCiRun(4999, { workflow_id: 9999, created_at: '2026-12-28T10:10:00Z' }),
        makeCiRun(5000, {
          head_repository: { id: 777777, full_name: 'other/fork', owner: { login: 'other' } },
          created_at: '2026-12-28T10:11:00Z',
        }),
      ],
    });
    expect(partialRerunOk.failures).toEqual([]);
    expect(partialRerunOk.outputs['deploy-ready']).toBe('true');

    // Fails closed on invalid preflight run metadata or API error
    const invalidMeta = await runPreflightStep({ expectedRunAttempt: '0' });
    expect(invalidMeta.failures).toHaveLength(1);
    expect(invalidMeta.failures[0]).toContain('Invalid CI run metadata in preflight');
    expect(invalidMeta.outputs['deploy-ready']).toBeUndefined();

    const apiError = await runPreflightStep({ listWorkflowRunsError: 'GitHub API unavailable' });
    expect(apiError.failures).toHaveLength(1);
    expect(apiError.failures[0]).toContain('Failed to query CI workflow runs');
    expect(apiError.outputs['deploy-ready']).toBeUndefined();
  });

  it('proceeds with cleanup when pr.head.repo is null (deleted fork) for closed and merged PRs on matching base repo', async () => {
    const deletedForkClosed = makePr({
      state: 'closed',
      merged: false,
      head: {
        ref: 'deleted-fork-branch',
        sha: HEAD_SHA,
        repo: null,
      },
    });
    const closedRes = await runCleanupVerifyStep({
      payloadPr: deletedForkClosed,
      apiPr: deletedForkClosed,
    });
    expect(closedRes.failures).toEqual([]);
    expect(closedRes.outputs['should-cleanup']).toBe('true');
    expect(closedRes.outputs['pr-number']).toBe('209');
    expect(closedRes.outputs['is-merged']).toBe('false');

    const deletedForkMerged = makePr({
      state: 'closed',
      merged: true,
      head: {
        ref: 'deleted-fork-branch',
        sha: HEAD_SHA,
        repo: null,
      },
    });
    const mergedRes = await runCleanupVerifyStep({
      payloadPr: deletedForkMerged,
      apiPr: deletedForkMerged,
    });
    expect(mergedRes.failures).toEqual([]);
    expect(mergedRes.outputs['should-cleanup']).toBe('true');
    expect(mergedRes.outputs['pr-number']).toBe('209');
    expect(mergedRes.outputs['is-merged']).toBe('true');
  });

  it('skips cleanup safely without failing when the API reports the PR is still open', async () => {
    const openApiPr = makePr({
      state: 'open',
      merged: false,
    });
    const res = await runCleanupVerifyStep({
      apiPr: openApiPr,
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-cleanup']).toBe('false');
    expect(res.outputs['pr-number']).toBeUndefined();
    expect(res.infos.some((m) => m.includes("is currently 'open' (not closed)"))).toBe(true);
  });

  it('fails closed when payload base repo, API base repo, or PR number is mismatched or invalid', async () => {
    const payloadMismatch = await runCleanupVerifyStep({
      payloadPr: makePr({
        state: 'closed',
        base: {
          ref: 'main',
          repo: { id: 999999, full_name: 'attacker/other-repo' },
        },
      }),
    });
    expect(payloadMismatch.failures).toHaveLength(1);
    expect(payloadMismatch.failures[0]).toContain("does not match 'jenkins-infra/plugin-modernizer-stats'");
    expect(payloadMismatch.pullsGetCalls).toBe(0);
    expect(payloadMismatch.outputs['should-cleanup']).toBeUndefined();

    const apiMismatch = await runCleanupVerifyStep({
      apiPr: makePr({
        state: 'closed',
        base: {
          ref: 'main',
          repo: { id: 999999, full_name: 'attacker/other-repo' },
        },
      }),
    });
    expect(apiMismatch.failures).toHaveLength(1);
    expect(apiMismatch.failures[0]).toContain('API base repository');
    expect(apiMismatch.outputs['should-cleanup']).toBeUndefined();

    const missingApiBaseRepo = await runCleanupVerifyStep({
      apiPr: makePr({
        state: 'closed',
        base: { ref: 'main', repo: null },
      }),
    });
    expect(missingApiBaseRepo.failures).toHaveLength(1);
    expect(missingApiBaseRepo.failures[0]).toContain('API base repository');

    const invalidNumber = await runCleanupVerifyStep({
      payloadPr: makePr({ number: 0, state: 'closed' }),
    });
    expect(invalidNumber.failures).toHaveLength(1);
    expect(invalidNumber.failures[0]).toContain('Invalid or missing pull_request number');
    expect(invalidNumber.pullsGetCalls).toBe(0);
  });
});
