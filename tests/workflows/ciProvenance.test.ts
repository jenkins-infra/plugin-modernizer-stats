import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEPLOY_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-deploy.yml');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<void>;

function extractVerifyScript(workflowYaml: string): string {
  const marker = '- name: Verify PR metadata against workflow run and GitHub API';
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

interface HarnessOptions {
  metaOverrides?: Record<string, unknown>;
  ciRunOverrides?: Record<string, unknown>;
  prOverrides?: Record<string, unknown>;
}

async function runVerifyStep(options: HarnessOptions = {}) {
  const workflowYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
  const script = extractVerifyScript(workflowYaml);

  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'ci-provenance-test-'));
  const metaPath = path.join(tempDir, 'metadata.json');
  const headSha = '9f92425b78a5bda8408c9fbb7780d0fe74df220f';

  const metadata = {
    producerRunId: '5001',
    producerEvent: 'workflow_run',
    ciRunId: '4001',
    prNumber: 209,
    action: 'deploy',
    baseRepo: 'jenkins-infra/plugin-modernizer-stats',
    headRepo: 'jenkins-infra/plugin-modernizer-stats',
    headBranch: 'issue-87-pr',
    headSha,
    ...options.metaOverrides,
  };
  writeFileSync(metaPath, JSON.stringify(metadata), 'utf8');

  const ciRun = {
    id: 4001,
    name: 'CI',
    event: 'pull_request',
    conclusion: 'success',
    head_sha: headSha,
    head_branch: 'issue-87-pr',
    repository: { full_name: 'jenkins-infra/plugin-modernizer-stats' },
    head_repository: { id: 1242613990, full_name: 'jenkins-infra/plugin-modernizer-stats' },
    pull_requests: [
      {
        number: 209,
        head: {
          ref: 'issue-87-pr',
          sha: headSha,
          repo: {
            id: 1242613990,
            url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats',
            name: 'plugin-modernizer-stats',
          },
        },
        base: {
          ref: 'main',
          repo: {
            id: 1242613990,
            url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats',
            name: 'plugin-modernizer-stats',
          },
        },
      },
    ],
    ...options.ciRunOverrides,
  };

  const pr = {
    number: 209,
    state: 'open',
    base: {
      repo: { id: 1242613990, full_name: 'jenkins-infra/plugin-modernizer-stats' },
    },
    head: {
      ref: 'issue-87-pr',
      sha: headSha,
      repo: { id: 1242613990, full_name: 'jenkins-infra/plugin-modernizer-stats' },
    },
    ...options.prOverrides,
  };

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
      actions: {
        getWorkflowRun: async () => ({ data: ciRun }),
      },
      pulls: {
        get: async () => ({ data: pr }),
      },
    },
  };

  const context = {
    repo: { owner: 'jenkins-infra', repo: 'plugin-modernizer-stats' },
    payload: {
      workflow_run: {
        id: 5001,
        event: 'workflow_run',
      },
    },
  };

  const fakeProcess = {
    ...process,
    env: {
      ...process.env,
      META_FILE: metaPath,
      BUILD_ARTIFACT_ID: '9001',
    },
  };

  const req = createRequire(import.meta.url);
  const fn = new AsyncFunction('require', 'process', 'console', 'core', 'github', 'context', script);

  try {
    await fn(req, fakeProcess, { log: () => {} }, core, github, context);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  return { failures, outputs, infos };
}

describe('pr-preview-deploy.yml CI workflow-run provenance validation', () => {
  it('passes for same-repo PR when ciRun.pull_requests matches PR number, SHA, head repo URL, and branch', async () => {
    const res = await runVerifyStep();
    expect(res.failures).toEqual([]);
    expect(res.outputs['should-deploy']).toBe('true');
    expect(res.outputs['pr-number']).toBe('209');
  });

  it('fails closed when ciRun.pull_requests is missing on a same-repo PR run', async () => {
    const res = await runVerifyStep({
      ciRunOverrides: {
        pull_requests: [],
      },
    });
    expect(res.failures).toHaveLength(1);
    expect(res.failures[0]).toContain('missing an associated pull_requests entry');
    expect(res.outputs['should-deploy']).toBeUndefined();
  });

  it('fails closed when ciRun.pull_requests contains multiple ambiguous entries', async () => {
    const headSha = '9f92425b78a5bda8408c9fbb7780d0fe74df220f';
    const res = await runVerifyStep({
      ciRunOverrides: {
        pull_requests: [
          {
            number: 209,
            head: {
              ref: 'issue-87-pr',
              sha: headSha,
              repo: { id: 1242613990, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          },
          {
            number: 210,
            head: {
              ref: 'other-branch',
              sha: headSha,
              repo: { id: 1242613990, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          },
        ],
      },
    });
    expect(res.failures).toHaveLength(1);
    expect(res.failures[0]).toContain('ambiguous pull_requests entries (2)');
  });

  it('fails closed when ciRun.pull_requests[0].head.sha mismatches even if ciRun.head_sha matches', async () => {
    const res = await runVerifyStep({
      ciRunOverrides: {
        pull_requests: [
          {
            number: 209,
            head: {
              ref: 'issue-87-pr',
              sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              repo: { id: 1242613990, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          },
        ],
      },
    });
    expect(res.failures).toHaveLength(1);
    expect(res.failures[0]).toContain('pull_requests[0] mismatch');
  });

  it('fails closed when ciRun.pull_requests[0] has mismatched PR number, branch, or head repo', async () => {
    const headSha = '9f92425b78a5bda8408c9fbb7780d0fe74df220f';
    const wrongNumber = await runVerifyStep({
      ciRunOverrides: {
        pull_requests: [
          {
            number: 999,
            head: {
              ref: 'issue-87-pr',
              sha: headSha,
              repo: { id: 1242613990, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          },
        ],
      },
    });
    expect(wrongNumber.failures).toHaveLength(1);
    expect(wrongNumber.failures[0]).toContain('pull_requests[0] mismatch');

    const wrongBranch = await runVerifyStep({
      ciRunOverrides: {
        pull_requests: [
          {
            number: 209,
            head: {
              ref: 'spoofed-branch',
              sha: headSha,
              repo: { id: 1242613990, url: 'https://api.github.com/repos/jenkins-infra/plugin-modernizer-stats' },
            },
          },
        ],
      },
    });
    expect(wrongBranch.failures).toHaveLength(1);
    expect(wrongBranch.failures[0]).toContain('pull_requests[0] mismatch');

    const wrongRepo = await runVerifyStep({
      ciRunOverrides: {
        pull_requests: [
          {
            number: 209,
            head: {
              ref: 'issue-87-pr',
              sha: headSha,
              repo: { id: 999999, url: 'https://api.github.com/repos/evil/plugin-modernizer-stats' },
            },
          },
        ],
      },
    });
    expect(wrongRepo.failures).toHaveLength(1);
    expect(wrongRepo.failures[0]).toContain('pull_requests[0] mismatch');
  });

  it('preserves existing CI workflow-run SHA, name, event, and conclusion provenance checks', async () => {
    const wrongCiSha = await runVerifyStep({
      ciRunOverrides: {
        head_sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      },
    });
    expect(wrongCiSha.failures).toHaveLength(1);
    expect(wrongCiSha.failures[0]).toContain('CI workflow run 4001 mismatch');

    const wrongConclusion = await runVerifyStep({
      ciRunOverrides: {
        conclusion: 'failure',
      },
    });
    expect(wrongConclusion.failures).toHaveLength(1);
    expect(wrongConclusion.failures[0]).toContain('CI workflow run 4001 mismatch');
  });

  it('supports fork PRs when ciRun.pull_requests is empty and head_repository.id matches PR API', async () => {
    const headSha = '9f92425b78a5bda8408c9fbb7780d0fe74df220f';
    const forkOk = await runVerifyStep({
      metaOverrides: {
        headRepo: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      },
      ciRunOverrides: {
        head_repository: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
        pull_requests: [],
      },
      prOverrides: {
        head: {
          ref: 'issue-87-pr',
          sha: headSha,
          repo: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
        },
      },
    });
    expect(forkOk.failures).toEqual([]);
    expect(forkOk.outputs['should-deploy']).toBe('true');

    const forkRepoIdMismatch = await runVerifyStep({
      metaOverrides: {
        headRepo: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test',
      },
      ciRunOverrides: {
        head_repository: { id: 777777, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
        pull_requests: [],
      },
      prOverrides: {
        head: {
          ref: 'issue-87-pr',
          sha: headSha,
          repo: { id: 888888, full_name: 'Saraswat-Deepika/plugin-modernizer-stats-preview-test' },
        },
      },
    });
    expect(forkRepoIdMismatch.failures).toHaveLength(1);
    expect(forkRepoIdMismatch.failures[0]).toContain('head repository ID');
  });
});
