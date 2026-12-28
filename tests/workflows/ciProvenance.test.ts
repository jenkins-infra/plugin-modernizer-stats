import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CI_WORKFLOW_FILE = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
const BUILD_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-build.yml');
const DEPLOY_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-deploy.yml');
const CLEANUP_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-cleanup.yml');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<void>;

function extractResolveScript(workflowYaml: string): string {
  const marker = '- name: Resolve PR identity from triggering CI run';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const scriptMatch = afterMarker.match(/script:\s*\|\r?\n([\s\S]*?)\r?\n\s*- name: Upload trusted PR metadata/);
  expect(scriptMatch).not.toBeNull();

  const lines = scriptMatch![1].split(/\r?\n/);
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

function dedentWorkflowBlock(block: string): string {
  const lines = block.split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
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
const MAIN_HEAD_SHA = 'c836544e739b0d9bb2692b32de38037ae23cdc67';
const REPO_ID = 1242613990;

const CI_WORKFLOW_ID = 1001;
const BUILD_WORKFLOW_ID = 1002;
const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';
const BUILD_WORKFLOW_PATH = '.github/workflows/pr-preview-build.yml';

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

function makeBuildWorkflowRun(id = 5001, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: 'Build PR Preview',
    workflow_id: BUILD_WORKFLOW_ID,
    path: BUILD_WORKFLOW_PATH,
    event: 'workflow_run',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at: '2026-12-28T09:59:59Z',
    head_sha: MAIN_HEAD_SHA,
    head_branch: 'main',
    repository: { full_name: 'jenkins-infra/plugin-modernizer-stats' },
    head_repository: {
      id: REPO_ID,
      full_name: 'jenkins-infra/plugin-modernizer-stats',
      owner: { login: 'jenkins-infra' },
    },
    pull_requests: [],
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

function makeResolveJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 7101,
    name: 'resolve',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-28T10:00:00Z',
    completed_at: '2026-12-28T10:00:04Z',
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

function makeMetaArtifact(runId: number, overrides: Record<string, unknown> = {}) {
  return {
    id: 9000,
    name: 'pr-preview-meta',
    expired: false,
    size_in_bytes: 128,
    created_at: '2026-12-28T10:00:01Z',
    workflow_run: {
      id: runId,
      repository_id: REPO_ID,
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
    created_at: '2026-12-28T10:00:38Z',
    workflow_run: {
      id: runId,
      repository_id: REPO_ID,
    },
    ...overrides,
  };
}

function makeSingleZipBuffer(entries: Array<{ name: string; content: Buffer; method?: 0 | 8 }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const method = entry.method ?? 8;
    const raw = entry.content;
    const compressed = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const crc = 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compressed);
    cdParts.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

interface ResolveHarnessOptions {
  ciWrOverrides?: Record<string, unknown> | null;
  workflowPayload?: Record<string, unknown>;
  repoWorkflows?: Array<Record<string, unknown>>;
  prsByNumber?: Record<number, Record<string, unknown>>;
  commitPRs?: Array<{ number: number }>;
  branchPRs?: Array<{ number: number }>;
  repositoryPayload?: Record<string, unknown> | null;
}

async function runResolveStep(options: ResolveHarnessOptions = {}) {
  const workflowYaml = readFileSync(BUILD_PREVIEW_PATH, 'utf8');
  const script = extractResolveScript(workflowYaml);

  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'resolve-step-test-'));
  const ciWr = options.ciWrOverrides === null ? null : makeCiRun(4001, options.ciWrOverrides ?? {});
  const repoWorkflows = options.repoWorkflows ?? [
    { id: CI_WORKFLOW_ID, name: 'CI', path: CI_WORKFLOW_PATH, state: 'active' },
  ];
  const prsByNumber = options.prsByNumber ?? { 209: makePr() };
  const commitPRs = options.commitPRs ?? [{ number: 209 }];
  const branchPRs = options.branchPRs ?? [{ number: 209 }];

  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];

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
    paginate: async (fn: unknown) => {
      if (fn === github.rest.actions.listRepoWorkflows) return repoWorkflows;
      if (fn === github.rest.repos.listPullRequestsAssociatedWithCommit) return commitPRs;
      if (fn === github.rest.pulls.list) return branchPRs;
      throw new Error('Unexpected paginate endpoint in resolve');
    },
    rest: {
      pulls: {
        get: async ({ pull_number }: { pull_number: number }) => {
          const found = prsByNumber[pull_number];
          if (!found) throw new Error(`PR #${pull_number} not found`);
          return { data: found };
        },
        list: async () => ({ data: branchPRs }),
      },
      repos: {
        listPullRequestsAssociatedWithCommit: async () => ({ data: commitPRs }),
      },
      actions: {
        listRepoWorkflows: async () => ({ data: { workflows: repoWorkflows } }),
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
      workflow_run: ciWr,
    },
  };

  const fakeProcess = {
    ...process,
    env: {
      ...process.env,
      RUNNER_TEMP: tempDir,
    },
  };

  const req = createRequire(import.meta.url);
  const fn = new AsyncFunction('require', 'process', 'console', 'core', 'github', 'context', script);
  let writtenMeta: Record<string, unknown> | null;

  try {
    await fn(req, fakeProcess, { log: () => {} }, core, github, context);
    const metaFile = path.join(tempDir, 'pr-preview-meta', 'meta.json');
    try {
      writtenMeta = JSON.parse(readFileSync(metaFile, 'utf8'));
    } catch {
      writtenMeta = null;
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  return { failures, outputs, infos, writtenMeta };
}

interface PrepareHarnessOptions {
  wrBuildOverrides?: Record<string, unknown> | null;
  workflowPayload?: Record<string, unknown>;
  ciRunOverrides?: Record<string, unknown> | null;
  fetchCiError?: string;
  attemptsJobs?: Record<number, Array<Record<string, unknown>>>;
  attemptJobErrors?: Record<number, string>;
  artifacts?: Array<Record<string, unknown>>;
  metaPayload?: Record<string, unknown> | string;
  metaZipBuffer?: Buffer;
  repoWorkflows?: Array<Record<string, unknown>>;
  prsByNumber?: Record<number, Record<string, unknown>>;
  commitPRs?: Array<{ number: number }>;
  branchPRs?: Array<{ number: number }>;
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

async function runPrepareStep(options: PrepareHarnessOptions = {}) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractPrepareScript(workflowYaml);

  const wrBuild = options.wrBuildOverrides === null ? null : makeBuildWorkflowRun(5001, options.wrBuildOverrides ?? {});
  const ciRun = options.ciRunOverrides === null ? null : makeCiRun(4001, options.ciRunOverrides ?? {});

  const attemptsJobs: Record<number, Array<Record<string, unknown>>> = options.attemptsJobs ?? {
    1: [makeResolveJob(), makeBuildPreviewJob()],
  };

  const artifacts = options.artifacts ?? [
    makeMetaArtifact(wrBuild ? (wrBuild.id as number) : 5001),
    makeBuildArtifact(wrBuild ? (wrBuild.id as number) : 5001),
  ];

  const metaJsonText =
    typeof options.metaPayload === 'string'
      ? options.metaPayload
      : JSON.stringify(
          options.metaPayload ?? {
            ciRunId: ciRun ? ciRun.id : 4001,
            prNumber: 209,
            prHeadSha: HEAD_SHA,
          }
        );

  const metaZip =
    options.metaZipBuffer ?? makeSingleZipBuffer([{ name: 'meta.json', content: Buffer.from(metaJsonText, 'utf8') }]);

  const repoWorkflows = options.repoWorkflows ?? [
    { id: CI_WORKFLOW_ID, name: 'CI', path: CI_WORKFLOW_PATH, state: 'active' },
    { id: BUILD_WORKFLOW_ID, name: 'Build PR Preview', path: BUILD_WORKFLOW_PATH, state: 'active' },
  ];

  const prsByNumber: Record<number, Record<string, unknown>> = options.prsByNumber ?? {
    209: makePr(),
  };

  const commitPRs = options.commitPRs ?? [{ number: 209 }];
  const branchPRs = options.branchPRs ?? [{ number: 209 }];

  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];
  let getWorkflowRunCalls = 0;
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
      if (fn === github.rest.actions.listJobsForWorkflowRunAttempt) {
        const attempt = Number(params.attempt_number);
        if (options.attemptJobErrors && options.attemptJobErrors[attempt]) {
          throw new Error(options.attemptJobErrors[attempt]);
        }
        return attemptsJobs[attempt] ?? [];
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
        listJobsForWorkflowRunAttempt: async () => ({ data: { jobs: [] } }),
        listWorkflowRunArtifacts: async () => ({ data: artifacts }),
        downloadArtifact: async ({ artifact_id }: { artifact_id: number }) => {
          const metaArt = artifacts.find((a) => a.name === 'pr-preview-meta');
          if (!metaArt || artifact_id !== metaArt.id) {
            throw new Error(`Unexpected downloadArtifact call for id ${artifact_id}`);
          }
          return { data: metaZip };
        },
        getWorkflowRun: async () => {
          getWorkflowRunCalls++;
          if (options.fetchCiError) {
            throw new Error(options.fetchCiError);
          }
          if (!ciRun) {
            throw new Error('CI run not found');
          }
          return { data: ciRun };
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
      ...(options.workflowPayload ? { workflow: options.workflowPayload } : {}),
      workflow_run: wrBuild,
    },
  };

  const req = createRequire(import.meta.url);
  const fn = new AsyncFunction('require', 'console', 'core', 'github', 'context', script);
  await fn(req, { log: () => {} }, core, github, context);

  return { failures, outputs, infos, getWorkflowRunCalls, listWorkflowRunArtifactsCalls };
}

describe('Three-workflow sequential security architecture', () => {
  it('keeps ci.yml on pull_request with normal CI checks only', () => {
    const ciYaml = readFileSync(CI_WORKFLOW_FILE, 'utf8');

    expect(ciYaml).toMatch(/^name:\s*CI\s*$/m);
    expect(ciYaml).toMatch(/^on:\s*\r?\n\s*pull_request:\s*\r?\n\s*branches:\s*\[main\]/m);
    expect(ciYaml).toMatch(/permissions:\s*\r?\n\s*contents:\s*read/);
    expect(ciYaml).not.toContain('preview-build');
    expect(ciYaml).not.toContain('pr-preview');
  });

  it('isolates pr-preview-build.yml to workflow_run[CI] with separate resolve and read-only build-preview jobs', () => {
    const buildYaml = readFileSync(BUILD_PREVIEW_PATH, 'utf8');

    expect(buildYaml).toMatch(/^name:\s*Build PR Preview\s*$/m);
    expect(buildYaml).toMatch(
      /^on:\s*\r?\n\s*workflow_run:\s*\r?\n\s*workflows:\s*\['CI'\]\s*\r?\n\s*types:\s*\[completed\]/m
    );
    expect(buildYaml).not.toMatch(/\bpull_request:/);
    expect(buildYaml).not.toContain('workflow_dispatch:');
    expect(buildYaml).toMatch(/^permissions:\s*\{\}/m);
    expect(buildYaml).toMatch(/resolve:[\s\S]*?permissions:\s*\r?\n\s*actions:\s*read\s*\r?\n\s*pull-requests:\s*read/);
    expect(buildYaml).toContain('name: pr-preview-meta');
    expect(buildYaml).toContain('run: sleep 3');
    expect(buildYaml).toMatch(/build-preview:[\s\S]*?needs:\s*resolve[\s\S]*?permissions:\s*\r?\n\s*contents:\s*read/);
    expect(buildYaml).toContain('ref: refs/pull/${{ needs.resolve.outputs.pr-number }}/head');
    expect(buildYaml).toContain('persist-credentials: false');
    expect(buildYaml).toContain('package-manager-cache: false');
    expect(buildYaml).toContain('node scripts/copy-404.js');
    expect(buildYaml).not.toContain('cache: npm');
    expect(buildYaml).not.toContain('secrets.');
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

  it('triggers pr-preview-deploy.yml exclusively on Build PR Preview with tight job permissions and gh-pages lock', () => {
    const deployYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');

    expect(deployYaml).toMatch(/^on:\s*\r?\n\s*workflow_run:\s*\r?\n\s*workflows:\s*\['Build PR Preview'\]/m);
    expect(deployYaml).not.toContain("workflows: ['Build PR Preview', 'CI']");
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
});

describe('pr-preview-build.yml trusted resolve job provenance', () => {
  it('resolves same-repo PRs from CI run and writes trusted pr-preview-meta payload', async () => {
    const res = await runResolveStep();
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-build']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
    expect(res.outputs['pr-head-sha']).toBe(HEAD_SHA);
    expect(res.writtenMeta).toEqual({
      ciRunId: 4001,
      prNumber: 209,
      prHeadSha: HEAD_SHA,
    });
  });

  it('resolves fork PRs with empty pull_requests and enforces head_repository.id provenance', async () => {
    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const ok = await runResolveStep({
      ciWrOverrides: { head_repository: forkRepo, pull_requests: [] },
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
    expect(ok.failures).toEqual([]);
    expect(ok.outputs['should-build']).toBe('true');
    expect(ok.writtenMeta).toEqual({ ciRunId: 4001, prNumber: 209, prHeadSha: HEAD_SHA });

    const mismatch = await runResolveStep({
      ciWrOverrides: { head_repository: forkRepo, pull_requests: [] },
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
    expect(mismatch.failures).toHaveLength(1);
    expect(mismatch.failures[0]).toContain('head repository ID');
    expect(mismatch.writtenMeta).toBeNull();
  });

  it('skips cleanly on stale CI runs or closed PRs and fails closed on spoofed CI workflow_id', async () => {
    const newerSha = '1111111111111111111111111111111111111111';
    const stale = await runResolveStep({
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
    expect(stale.failures).toEqual([]);
    expect(stale.outputs['should-build']).toBe('false');
    expect(stale.writtenMeta).toBeNull();

    const closed = await runResolveStep({
      prsByNumber: { 209: makePr({ state: 'closed' }) },
      branchPRs: [],
    });
    expect(closed.failures).toEqual([]);
    expect(closed.outputs['should-build']).toBe('false');

    const spoofed = await runResolveStep({
      ciWrOverrides: {
        name: 'CI',
        workflow_id: 9999,
        path: '.github/workflows/spoof-ci.yml',
      },
    });
    expect(spoofed.failures).toHaveLength(1);
    expect(spoofed.failures[0]).toContain('Untrusted triggering workflow_run');
  });
});

describe('pr-preview-deploy.yml sequential provenance, rerun, and artifact security', () => {
  it('succeeds when triggered by Build PR Preview (workflow_run head_sha=main) and resolves PR from independently verified CI run', async () => {
    const res = await runPrepareStep({
      wrBuildOverrides: {
        event: 'workflow_run',
        head_sha: MAIN_HEAD_SHA,
        head_branch: 'main',
        pull_requests: [],
      },
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
    expect(res.outputs['pr-head-sha']).toBe(HEAD_SHA);
    expect(res.outputs['producer-run-id']).toBe('5001');
    expect(res.outputs['build-artifact-id']).toBe('9001');
    expect(res.getWorkflowRunCalls).toBe(1);
  });

  it('supports stored ZIP metadata archives and ignores extra PR-uploaded artifacts', async () => {
    const storedZip = makeSingleZipBuffer([
      {
        name: 'meta.json',
        content: Buffer.from(JSON.stringify({ ciRunId: 4001, prNumber: 209, prHeadSha: HEAD_SHA }), 'utf8'),
        method: 0,
      },
    ]);
    const res = await runPrepareStep({
      metaZipBuffer: storedZip,
      artifacts: [
        makeMetaArtifact(5001),
        makeBuildArtifact(5001),
        {
          id: 9999,
          name: 'pr-metadata',
          expired: false,
          size_in_bytes: 128,
          created_at: '2026-12-28T10:00:15Z',
          workflow_run: { id: 5001, repository_id: REPO_ID },
        },
      ],
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
  });

  it('fails closed if triggered directly by a pull_request CI workflow_run or spoofed Build workflow_id', async () => {
    const wrongEvent = await runPrepareStep({
      wrBuildOverrides: {
        event: 'pull_request',
        head_sha: HEAD_SHA,
        head_branch: 'issue-87-pr',
        pull_requests: [makeSameRepoPrEntry()],
      },
    });
    expect(wrongEvent.failures).toHaveLength(1);
    expect(wrongEvent.failures[0]).toContain("expected 'workflow_run'");
    expect(wrongEvent.outputs['should-deploy']).toBeUndefined();

    const spoofedBuildTrigger = await runPrepareStep({
      wrBuildOverrides: {
        name: 'Build PR Preview',
        workflow_id: 9999,
        path: '.github/workflows/spoof-build.yml',
      },
    });
    expect(spoofedBuildTrigger.failures).toHaveLength(1);
    expect(spoofedBuildTrigger.failures[0]).toContain('Untrusted triggering workflow_run');
  });

  it('rejects spoofed, failed, non-pull_request, or future CI runs referenced in metadata', async () => {
    const spoofedCi = await runPrepareStep({
      ciRunOverrides: {
        name: 'CI',
        workflow_id: 8888,
        path: '.github/workflows/spoof-ci.yml',
      },
    });
    expect(spoofedCi.failures).toHaveLength(1);
    expect(spoofedCi.failures[0]).toContain('workflow_id mismatch');

    const failedCi = await runPrepareStep({
      ciRunOverrides: { conclusion: 'failure' },
    });
    expect(failedCi.failures).toHaveLength(1);
    expect(failedCi.failures[0]).toContain('failed basic validity');

    const nonPrCi = await runPrepareStep({
      ciRunOverrides: { event: 'push', pull_requests: [] },
    });
    expect(nonPrCi.failures).toHaveLength(1);
    expect(nonPrCi.failures[0]).toContain('failed basic validity');

    const futureCi = await runPrepareStep({
      ciRunOverrides: { created_at: '2026-12-28T10:05:00Z' },
    });
    expect(futureCi.failures).toHaveLength(1);
    expect(futureCi.failures[0]).toContain('was created after Build PR Preview');
  });

  it('defeats same-run ACTIONS_RUNTIME_TOKEN metadata artifact replacement using server-side job timestamps', async () => {
    // Metadata replaced during build-preview (>= buildJob.started_at)
    const replacedDuringBuild = await runPrepareStep({
      artifacts: [makeMetaArtifact(5001, { created_at: '2026-12-28T10:00:10Z' }), makeBuildArtifact(5001)],
    });
    expect(replacedDuringBuild.failures).toHaveLength(1);
    expect(replacedDuringBuild.failures[0]).toContain('outside trusted resolve window');

    // Exact 1-second boundary collision (= resolveJob.completed_at or = buildJob.started_at) fails closed
    const boundaryAtResolveEnd = await runPrepareStep({
      artifacts: [makeMetaArtifact(5001, { created_at: '2026-12-28T10:00:04Z' }), makeBuildArtifact(5001)],
    });
    expect(boundaryAtResolveEnd.failures).toHaveLength(1);
    expect(boundaryAtResolveEnd.failures[0]).toContain('outside trusted resolve window');

    const boundaryBeforeBuildWithZeroGap = await runPrepareStep({
      attemptsJobs: {
        1: [
          makeResolveJob({ completed_at: '2026-12-28T10:00:06Z' }),
          makeBuildPreviewJob({ started_at: '2026-12-28T10:00:05Z' }),
        ],
      },
    });
    expect(boundaryBeforeBuildWithZeroGap.failures).toHaveLength(1);
    expect(boundaryBeforeBuildWithZeroGap.failures[0]).toContain('Invalid job timestamp ordering');

    // Duplicate or missing pr-preview-meta fails closed
    const duplicateMeta = await runPrepareStep({
      artifacts: [makeMetaArtifact(5001, { id: 9000 }), makeMetaArtifact(5001, { id: 9002 }), makeBuildArtifact(5001)],
    });
    expect(duplicateMeta.failures).toHaveLength(1);
    expect(duplicateMeta.failures[0]).toContain("Expected exactly 1 artifact named 'pr-preview-meta'");

    // Extra or non-succeeding job in Build PR Preview fails closed
    const extraJob = await runPrepareStep({
      attemptsJobs: {
        1: [
          makeResolveJob(),
          makeBuildPreviewJob(),
          { id: 7103, name: 'rogue', status: 'completed', conclusion: 'success' },
        ],
      },
    });
    expect(extraJob.failures).toHaveLength(1);
    expect(extraJob.failures[0]).toContain('Expected exactly 2 jobs');

    // Tampered ZIP entry name or schema mismatch fails closed
    const badZipEntry = await runPrepareStep({
      metaZipBuffer: makeSingleZipBuffer([
        { name: 'evil.json', content: Buffer.from('{"ciRunId":4001,"prNumber":209,"prHeadSha":"' + HEAD_SHA + '"}') },
      ]),
    });
    expect(badZipEntry.failures).toHaveLength(1);
    expect(badZipEntry.failures[0]).toContain("Unexpected metadata archive entry 'evil.json'");

    // Metadata claiming a different PR number than resolved from ciRun fails closed
    const wrongPrInMeta = await runPrepareStep({
      metaPayload: { ciRunId: 4001, prNumber: 42, prHeadSha: HEAD_SHA },
    });
    expect(wrongPrInMeta.failures).toHaveLength(1);
    expect(wrongPrInMeta.failures[0]).toContain('Metadata PR number (42) does not match resolved open PR #209');
  });

  it('protects against partial workflow reruns while allowing legitimate failed-build reruns', async () => {
    // Attack: Attempt 1 resolve succeeded (10:00:00..04), Attempt 1 build-preview started (10:00:05),
    // swapped pr-preview-meta at 10:00:10, and failed; Attempt 2 re-ran failed build-preview (10:05:00..30).
    const rerunAttackReusedResolve = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7102,
            conclusion: 'failure',
            started_at: '2026-12-28T10:00:05Z',
            completed_at: '2026-12-28T10:00:20Z',
          }),
        ],
        2: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7202,
            conclusion: 'success',
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
      artifacts: [
        makeMetaArtifact(5001, { created_at: '2026-12-28T10:00:10Z' }),
        makeBuildArtifact(5001, { created_at: '2026-12-28T10:05:25Z' }),
      ],
    });
    expect(rerunAttackReusedResolve.failures).toHaveLength(1);
    expect(rerunAttackReusedResolve.failures[0]).toContain('outside trusted resolve window');

    // Attack: Earlier Attempt 1 build-preview succeeded/failed with missing completed_at -> fail closed
    const missingCompletedEarlierAttempt = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob(),
          makeBuildPreviewJob({ id: 7102, status: 'in_progress', conclusion: null, completed_at: null }),
        ],
        2: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
      artifacts: [makeMetaArtifact(5001), makeBuildArtifact(5001, { created_at: '2026-12-28T10:05:25Z' })],
    });
    expect(missingCompletedEarlierAttempt.failures).toHaveLength(1);
    expect(missingCompletedEarlierAttempt.failures[0]).toContain('Unverifiable earlier attempt 1 build-preview job');

    // Legitimate partial rerun: Attempt 1 resolve succeeded (10:00:00..04), uploaded meta (10:00:01),
    // Attempt 1 build-preview failed transiently (10:00:05..20), Attempt 2 build-preview succeeded (10:05:00..30)
    const legitimatePartialRerun = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7102,
            conclusion: 'failure',
            started_at: '2026-12-28T10:00:05Z',
            completed_at: '2026-12-28T10:00:20Z',
          }),
        ],
        2: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7202,
            conclusion: 'success',
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
      artifacts: [
        makeMetaArtifact(5001, { created_at: '2026-12-28T10:00:01Z' }),
        makeBuildArtifact(5001, { created_at: '2026-12-28T10:05:25Z' }),
      ],
    });
    expect(legitimatePartialRerun.failures).toEqual([]);
    expect(legitimatePartialRerun.outputs['should-deploy']).toBe('true');

    // Stale build artifact from Attempt 1 cannot survive into Attempt 2 rerun
    const staleBuildArtFromAttempt1 = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7102,
            conclusion: 'failure',
            started_at: '2026-12-28T10:00:05Z',
            completed_at: '2026-12-28T10:00:20Z',
          }),
        ],
        2: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
      artifacts: [
        makeMetaArtifact(5001, { created_at: '2026-12-28T10:00:01Z' }),
        makeBuildArtifact(5001, { created_at: '2026-12-28T10:00:15Z' }),
      ],
    });
    expect(staleBuildArtFromAttempt1.failures).toHaveLength(1);
    expect(staleBuildArtFromAttempt1.failures[0]).toContain('predates current build-preview start');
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

  it('fails closed when same-repo pull_requests on CI run is missing, ambiguous, or mismatched', async () => {
    const missingSameRepoPrs = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
    });
    expect(missingSameRepoPrs.failures).toHaveLength(1);
    expect(missingSameRepoPrs.failures[0]).toContain('missing an associated pull_requests entry');

    const ambiguousPrs = await runPrepareStep({
      ciRunOverrides: {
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

  it('supports fork PRs with empty ciRun.pull_requests and enforces head_repository.id provenance', async () => {
    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const forkOk = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepo, pull_requests: [] },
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
      artifacts: [makeMetaArtifact(5001), makeBuildArtifact(999999)],
    });
    expect(wrongRunArt.failures).toHaveLength(1);
    expect(wrongRunArt.failures[0]).toContain('producer run mismatch');

    const expiredArt = await runPrepareStep({
      artifacts: [makeMetaArtifact(5001), makeBuildArtifact(5001, { expired: true })],
    });
    expect(expiredArt.failures).toHaveLength(1);
    expect(expiredArt.failures[0]).toContain('expired');

    const wrongRepoIdArt = await runPrepareStep({
      artifacts: [
        makeMetaArtifact(5001),
        makeBuildArtifact(5001, {
          workflow_run: { id: 5001, repository_id: 424242 },
        }),
      ],
    });
    expect(wrongRepoIdArt.failures).toHaveLength(1);
    expect(wrongRepoIdArt.failures[0]).toContain('repository_id mismatch');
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

  it('fails closed on missing or invalid head_repository.id or pr.head.repo.id on CI run (same-repo and fork)', async () => {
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
      const badForkCiId = await runPrepareStep({
        ciRunOverrides: {
          head_repository: { ...forkRepoValid, id: badId },
          pull_requests: [],
        },
        prsByNumber: forkPrValid,
      });
      expect(badForkCiId.failures).toHaveLength(1);
      expect(badForkCiId.failures[0]).toContain('Incomplete or mismatched CI workflow_run event data');

      const badForkPrId = await runPrepareStep({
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

      const badSameRepoCiId = await runPrepareStep({
        ciRunOverrides: {
          head_repository: {
            id: badId,
            full_name: 'jenkins-infra/plugin-modernizer-stats',
            owner: { login: 'jenkins-infra' },
          },
        },
      });
      expect(badSameRepoCiId.failures).toHaveLength(1);
      expect(badSameRepoCiId.failures[0]).toContain('Incomplete or mismatched CI workflow_run event data');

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

  it('enforces strict positive safe integer artifact and context repository IDs across meta, build, and download-build', async () => {
    const forkRepoValid = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
    const prepareForkMatch = await runPrepareStep({
      ciRunOverrides: { head_repository: forkRepoValid, pull_requests: [] },
      prsByNumber: {
        209: makePr({
          head: {
            ref: 'issue-87-pr',
            sha: HEAD_SHA,
            repo: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
          },
        }),
      },
      artifacts: [
        makeMetaArtifact(5001, { workflow_run: { id: 5001, repository_id: REPO_ID } }),
        makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: REPO_ID } }),
      ],
    });
    expect(prepareForkMatch.failures).toEqual([]);
    expect(prepareForkMatch.outputs['should-deploy']).toBe('true');

    const downloadMatch = await runDownloadBuildStep({
      artifacts: [makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: REPO_ID } })],
    });
    expect(downloadMatch.failures).toEqual([]);
    expect(downloadMatch.outputs['build-zip-path']).toBeTruthy();

    for (const badArtRepoId of [undefined, null, 0, -5, '777777', 1.5, 424242]) {
      const prepareBadMetaRepo = await runPrepareStep({
        artifacts: [
          makeMetaArtifact(5001, { workflow_run: { id: 5001, repository_id: badArtRepoId } }),
          makeBuildArtifact(5001),
        ],
      });
      expect(prepareBadMetaRepo.failures).toHaveLength(1);
      expect(prepareBadMetaRepo.failures[0]).toContain("Artifact 'pr-preview-meta'");

      const prepareBadArtRepo = await runPrepareStep({
        artifacts: [
          makeMetaArtifact(5001),
          makeBuildArtifact(5001, { workflow_run: { id: 5001, repository_id: badArtRepoId } }),
        ],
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

    const staleCiPayload = await runPrepareStep({
      ciRunOverrides: {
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
    expect(staleCiPayload.failures).toEqual([]);
    expect(staleCiPayload.outputs['should-deploy']).toBe('false');
    expect(staleCiPayload.infos.some((m) => m.includes('PR head SHA advanced'))).toBe(true);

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
  });

  it('continues enforcing full provenance, missing PR fail-closed, and ambiguity checks alongside stale handling', async () => {
    const newerSha = '1111111111111111111111111111111111111111';
    const unrelatedSha = '2222222222222222222222222222222222222222';

    const currentPr = await runPrepareStep();
    expect(currentPr.failures).toEqual([]);
    expect(currentPr.outputs['should-deploy']).toBe('true');
    expect(currentPr.getWorkflowRunCalls).toBe(1);
    expect(currentPr.listWorkflowRunArtifactsCalls).toBe(1);

    const missingPr = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
      commitPRs: [],
      branchPRs: [],
    });
    expect(missingPr.failures).toHaveLength(1);
    expect(missingPr.failures[0]).toContain('Could not find an open PR matching head SHA');

    const differentBranch = await runPrepareStep({
      ciRunOverrides: { pull_requests: [] },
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

    const forkRepo = {
      id: 777777,
      full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      owner: { login: 'Saraswat-Deepika' },
    };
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

async function runPreflightStep(options: {
  pr?: Record<string, unknown>;
  expectedPr?: string;
  expectedSha?: string;
  expectedHeadRepo?: string;
  expectedHeadBranch?: string;
}) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractPreflightScript(workflowYaml);

  const pr = options.pr ?? makePr();
  const failures: string[] = [];
  const outputs: Record<string, string> = {};
  const infos: string[] = [];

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
        get: async () => ({ data: pr }),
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
    },
  };

  const fn = new AsyncFunction('process', 'console', 'core', 'github', 'context', script);
  await fn(fakeProcess, { log: () => {} }, core, github, context);

  return { failures, outputs, infos };
}

describe('Additional provenance, rerun, ZIP, checkout SHA, and preflight regression tests', () => {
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

  it('rejects invalid wrBuild.run_attempt values (> 20, < 1, and null)', async () => {
    for (const badAttempt of [21, 0, -1, null]) {
      const res = await runPrepareStep({
        wrBuildOverrides: { run_attempt: badAttempt },
      });
      expect(res.failures).toHaveLength(1);
      expect(res.failures[0]).toContain('has invalid run_attempt');
      expect(res.outputs['should-deploy']).toBeUndefined();
    }
  });

  it('fails closed on missing Attempt 1 resolve job, inconsistent reused resolve metadata, or stale Attempt 1 meta on full Attempt 2 rerun', async () => {
    const missingAttempt1Resolve = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [makeBuildPreviewJob({ id: 7102, conclusion: 'failure' })],
        2: [
          makeResolveJob(),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
    });
    expect(missingAttempt1Resolve.failures).toHaveLength(1);
    expect(missingAttempt1Resolve.failures[0]).toContain("Original attempt 1 'resolve' job missing");

    const inconsistentConclusion = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob({ id: 7101, conclusion: 'failure' }),
          makeBuildPreviewJob({ id: 7102, conclusion: 'failure' }),
        ],
        2: [
          makeResolveJob({ id: 7101, conclusion: 'success' }),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
    });
    expect(inconsistentConclusion.failures).toHaveLength(1);
    expect(inconsistentConclusion.failures[0]).toContain(
      "Original attempt 1 'resolve' job state/timestamps inconsistent on rerun"
    );

    const inconsistentTimestamp = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob({ id: 7101, completed_at: '2026-12-28T10:00:02Z' }),
          makeBuildPreviewJob({ id: 7102, conclusion: 'failure' }),
        ],
        2: [
          makeResolveJob({ id: 7101, completed_at: '2026-12-28T10:00:04Z' }),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
    });
    expect(inconsistentTimestamp.failures).toHaveLength(1);
    expect(inconsistentTimestamp.failures[0]).toContain(
      "Original attempt 1 'resolve' job state/timestamps inconsistent on rerun"
    );

    // Full Attempt 2 rerun: new resolveJob (7201) runs at 10:05:00..04, but stale Attempt 1 meta (10:00:01) survives
    const fullAttempt2WithStaleMeta = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob({
            id: 7101,
            conclusion: 'failure',
            started_at: '2026-12-28T10:00:00Z',
            completed_at: '2026-12-28T10:00:04Z',
          }),
          makeBuildPreviewJob({
            id: 7102,
            status: 'skipped',
            conclusion: 'skipped',
            started_at: undefined,
            completed_at: undefined,
          }),
        ],
        2: [
          makeResolveJob({
            id: 7201,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:04Z',
          }),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:05Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
      artifacts: [
        makeMetaArtifact(5001, { created_at: '2026-12-28T10:00:01Z' }),
        makeBuildArtifact(5001, { created_at: '2026-12-28T10:05:25Z' }),
      ],
    });
    expect(fullAttempt2WithStaleMeta.failures).toHaveLength(1);
    expect(fullAttempt2WithStaleMeta.failures[0]).toContain('outside trusted resolve window');
  });

  it('allows legitimate Attempt 2 rerun when Attempt 1 build-preview was skipped with undefined started_at', async () => {
    const res = await runPrepareStep({
      wrBuildOverrides: { run_attempt: 2 },
      attemptsJobs: {
        1: [
          makeResolveJob({
            id: 7101,
            conclusion: 'failure',
            started_at: '2026-12-28T10:00:00Z',
            completed_at: '2026-12-28T10:00:04Z',
          }),
          makeBuildPreviewJob({
            id: 7102,
            status: 'skipped',
            conclusion: 'skipped',
            started_at: undefined,
            completed_at: undefined,
          }),
        ],
        2: [
          makeResolveJob({
            id: 7201,
            started_at: '2026-12-28T10:05:00Z',
            completed_at: '2026-12-28T10:05:04Z',
          }),
          makeBuildPreviewJob({
            id: 7202,
            started_at: '2026-12-28T10:05:05Z',
            completed_at: '2026-12-28T10:05:30Z',
          }),
        ],
      },
      artifacts: [
        makeMetaArtifact(5001, { created_at: '2026-12-28T10:05:01Z' }),
        makeBuildArtifact(5001, { created_at: '2026-12-28T10:05:25Z' }),
      ],
    });
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
  });

  it('fails closed when stale candidate PR number differs from parsedMeta.prNumber', async () => {
    const newerSha = '1111111111111111111111111111111111111111';
    const res = await runPrepareStep({
      metaPayload: { ciRunId: 4001, prNumber: 42, prHeadSha: HEAD_SHA },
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
    expect(res.failures).toHaveLength(1);
    expect(res.failures[0]).toContain('Metadata PR number (42) does not match resolved stale PR #209');
    expect(res.outputs['should-deploy']).toBeUndefined();
  });

  it('directly tests resolve step for ambiguous PRs, non-default base, missing/ambiguous pull_requests, and missing repository.id', async () => {
    const ambiguous = await runResolveStep({
      prsByNumber: {
        209: makePr({ number: 209 }),
        210: makePr({ number: 210 }),
      },
      commitPRs: [{ number: 209 }, { number: 210 }],
      branchPRs: [{ number: 209 }, { number: 210 }],
    });
    expect(ambiguous.failures).toHaveLength(1);
    expect(ambiguous.failures[0]).toContain('Ambiguous match');
    expect(ambiguous.writtenMeta).toBeNull();

    const nonDefaultBase = await runResolveStep({
      prsByNumber: {
        209: makePr({
          base: {
            ref: 'feature-base',
            repo: { id: REPO_ID, full_name: 'jenkins-infra/plugin-modernizer-stats' },
          },
        }),
      },
    });
    expect(nonDefaultBase.failures).toHaveLength(1);
    expect(nonDefaultBase.failures[0]).toContain("does not target 'main'");

    const missingSameRepoPrs = await runResolveStep({
      ciWrOverrides: { pull_requests: [] },
    });
    expect(missingSameRepoPrs.failures).toHaveLength(1);
    expect(missingSameRepoPrs.failures[0]).toContain('missing an associated pull_requests entry');

    const ambiguousSameRepoPrs = await runResolveStep({
      ciWrOverrides: {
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
    expect(ambiguousSameRepoPrs.failures).toHaveLength(1);
    expect(ambiguousSameRepoPrs.failures[0]).toContain('ambiguous pull_requests entries (2)');

    const missingCtxRepo = await runResolveStep({ repositoryPayload: null });
    expect(missingCtxRepo.failures).toHaveLength(1);
    expect(missingCtxRepo.failures[0]).toContain('Invalid or missing context.payload.repository.id');

    const invalidCtxRepo = await runResolveStep({ repositoryPayload: { id: 0, default_branch: 'main' } });
    expect(invalidCtxRepo.failures).toHaveLength(1);
    expect(invalidCtxRepo.failures[0]).toContain('Invalid or missing context.payload.repository.id');
  });

  it('rejects adversarial metadata ZIP inputs in extractSingleZipFile', async () => {
    // 1. Missing EOCD
    const missingEocd = await runPrepareStep({
      metaZipBuffer: Buffer.from('not-a-valid-zip-archive-at-all'),
    });
    expect(missingEocd.failures).toHaveLength(1);
    expect(missingEocd.failures[0]).toContain('missing End of Central Directory record');

    // 2. More than one ZIP entry
    const multiEntryZip = makeSingleZipBuffer([
      {
        name: 'meta.json',
        content: Buffer.from(JSON.stringify({ ciRunId: 4001, prNumber: 209, prHeadSha: HEAD_SHA })),
      },
      { name: 'extra.txt', content: Buffer.from('extra') },
    ]);
    const multiEntry = await runPrepareStep({ metaZipBuffer: multiEntryZip });
    expect(multiEntry.failures).toHaveLength(1);
    expect(multiEntry.failures[0]).toContain('Expected exactly 1 metadata archive entry, found 2');

    // 3. Local file data extending beyond the central directory
    const validForCdOverflow = makeSingleZipBuffer([
      {
        name: 'meta.json',
        content: Buffer.from(JSON.stringify({ ciRunId: 4001, prNumber: 209, prHeadSha: HEAD_SHA })),
      },
    ]);
    const eocdPos = validForCdOverflow.length - 22;
    const cdPos = validForCdOverflow.readUInt32LE(eocdPos + 16);
    validForCdOverflow.writeUInt32LE(validForCdOverflow.length, cdPos + 20);
    const cdOverflow = await runPrepareStep({ metaZipBuffer: validForCdOverflow });
    expect(cdOverflow.failures).toHaveLength(1);
    expect(cdOverflow.failures[0]).toContain('compressed data exceeds Central Directory offset');

    // 4. Oversized uncompressed metadata (> 4096)
    const oversizedPayload = Buffer.alloc(5000, 'a');
    const oversizedZip = makeSingleZipBuffer([{ name: 'meta.json', content: oversizedPayload, method: 8 }]);
    const oversized = await runPrepareStep({ metaZipBuffer: oversizedZip });
    expect(oversized.failures).toHaveLength(1);
    expect(oversized.failures[0]).toContain('entry size out of bounds: 5000 bytes');

    // 5. Unsupported compression method
    const badMethodZip = makeSingleZipBuffer([
      {
        name: 'meta.json',
        content: Buffer.from(JSON.stringify({ ciRunId: 4001, prNumber: 209, prHeadSha: HEAD_SHA })),
      },
    ]);
    const badMethodCd = badMethodZip.readUInt32LE(badMethodZip.length - 22 + 16);
    badMethodZip.writeUInt16LE(9, badMethodCd + 10);
    const unsupportedMethod = await runPrepareStep({ metaZipBuffer: badMethodZip });
    expect(unsupportedMethod.failures).toHaveLength(1);
    expect(unsupportedMethod.failures[0]).toContain('Unsupported metadata archive compression method: 9');

    // 6. Inflate output exceeding configured limit (header lies uncompressedSize=100 while stream inflates to 5000)
    const inflateBombZip = makeSingleZipBuffer([{ name: 'meta.json', content: Buffer.alloc(5000, 'b'), method: 8 }]);
    const bombCd = inflateBombZip.readUInt32LE(inflateBombZip.length - 22 + 16);
    inflateBombZip.writeUInt32LE(100, bombCd + 24);
    const inflateLimit = await runPrepareStep({ metaZipBuffer: inflateBombZip });
    expect(inflateLimit.failures).toHaveLength(1);
    expect(inflateLimit.failures[0]).toContain("Failed to download or parse 'pr-preview-meta'");

    // 7. Invalid JSON and invalid metadata schemas
    for (const badPayload of [
      '{not-json',
      '[1,2,3]',
      { ciRunId: 4001, prNumber: 209, prHeadSha: HEAD_SHA, extra: true },
      { ciRunId: 0, prNumber: 209, prHeadSha: HEAD_SHA },
      { ciRunId: 4001, prNumber: 209, prHeadSha: 'not-a-40-char-sha' },
    ]) {
      const res = await runPrepareStep({ metaPayload: badPayload });
      expect(res.failures).toHaveLength(1);
      expect(res.failures[0]).toMatch(/Failed to download or parse 'pr-preview-meta'|Invalid schema/);
    }
  });

  it('executes Verify checked-out commit SHA script from pr-preview-build.yml against git fixtures', () => {
    const buildYaml = readFileSync(BUILD_PREVIEW_PATH, 'utf8');
    const verifyShaScript = extractVerifyShaScript(buildYaml);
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
});

async function runCleanupVerifyStep(
  options: {
    payloadPr?: Record<string, unknown> | null;
    apiPr?: Record<string, unknown>;
  } = {}
) {
  const workflowYaml = readFileSync(CLEANUP_PREVIEW_PATH, 'utf8');
  const script = extractCleanupVerifyScript(workflowYaml);

  const defaultClosedPr = makePr({
    state: 'closed',
    merged: false,
  });

  const payloadPr = options.payloadPr === undefined ? defaultClosedPr : options.payloadPr;
  const apiPr = options.apiPr ?? defaultClosedPr;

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
      ...(payloadPr === null ? {} : { pull_request: payloadPr }),
    },
  };

  const fn = new AsyncFunction('console', 'core', 'github', 'context', script);
  await fn({ log: () => {} }, core, github, context);

  return { failures, outputs, infos, pullsGetCalls };
}

describe('pr-preview-cleanup.yml Verify PR cleanup event runtime checks', () => {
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
