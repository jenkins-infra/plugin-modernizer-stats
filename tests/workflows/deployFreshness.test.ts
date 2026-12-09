import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEPLOY_WORKFLOW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'deploy.yml');

function resolveBashExecutable(): string {
  const candidates = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return 'bash';
}

function extractFreshnessScript(workflowYaml: string): string {
  const marker = '- name: Verify production build freshness';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const runMatch = afterMarker.match(/run:\s*\|\r?\n([\s\S]*?)\r?\n\s*- name: Deploy to GitHub Pages/);
  expect(runMatch).not.toBeNull();

  const lines = runMatch![1].split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
}

describe('deploy.yml production artifact freshness validation', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupGitRepoFixture(): { workDir: string; commitA: string; commitB: string } {
    const baseDir = mkdtempSync(path.join(os.tmpdir(), 'deploy-freshness-'));
    tempDirs.push(baseDir);

    const originDir = path.join(baseDir, 'origin.git');
    const workDir = path.join(baseDir, 'work');

    execFileSync('git', ['init', '--bare', '--initial-branch=main', originDir]);
    execFileSync('git', ['clone', originDir, workDir]);
    execFileSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: workDir });
    execFileSync('git', ['config', 'user.name', 'CI Test'], { cwd: workDir });

    writeFileSync(path.join(workDir, 'file.txt'), 'commit A\n');
    execFileSync('git', ['add', 'file.txt'], { cwd: workDir });
    execFileSync('git', ['commit', '-m', 'Commit A'], { cwd: workDir });
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: workDir });
    const commitA = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workDir, encoding: 'utf8' }).trim();

    writeFileSync(path.join(workDir, 'file.txt'), 'commit B\n');
    execFileSync('git', ['add', 'file.txt'], { cwd: workDir });
    execFileSync('git', ['commit', '-m', 'Commit B'], { cwd: workDir });
    execFileSync('git', ['push', 'origin', 'main'], { cwd: workDir });
    const commitB = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workDir, encoding: 'utf8' }).trim();

    return { workDir, commitA, commitB };
  }

  function runFreshnessScript(
    script: string,
    cwd: string,
    envOverrides: Record<string, string>
  ): { status: number; stdout: string; githubOutput: string } {
    const bash = resolveBashExecutable();
    const outputFile = path.join(cwd, 'github_output.txt');
    writeFileSync(outputFile, '', 'utf8');

    try {
      const stdout = execFileSync(bash, ['-eo', 'pipefail', '-c', script], {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          GITHUB_OUTPUT: outputFile,
          EVENT_NAME: 'push',
          EVENT_REF: 'refs/heads/main',
          DEFAULT_BRANCH: 'main',
          ...envOverrides,
        },
      });
      return {
        status: 0,
        stdout,
        githubOutput: readFileSync(outputFile, 'utf8'),
      };
    } catch (err) {
      const error = err as { status?: number; stdout?: string; stderr?: string };
      return {
        status: error.status ?? 1,
        stdout: `${error.stdout ?? ''}${error.stderr ?? ''}`,
        githubOutput: readFileSync(outputFile, 'utf8'),
      };
    }
  }

  it('configures explicit default-branch checkout, shared gh-pages lock, least-privilege permissions, and gated deploy step', () => {
    const yamlContent = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');

    expect(yamlContent).toMatch(/^permissions:\s*\{\}/m);
    expect(yamlContent).toMatch(/build:[\s\S]*?permissions:\s*\r?\n\s*contents:\s*read/);
    expect(yamlContent).toMatch(/group:\s*pages-build[\s\S]*?cancel-in-progress:\s*true/);
    expect(yamlContent).toMatch(/deploy:[\s\S]*?permissions:\s*\r?\n\s*contents:\s*write/);
    expect(yamlContent).toMatch(/group:\s*gh-pages[\s\S]*?cancel-in-progress:\s*false[\s\S]*?queue:\s*max/);
    expect(yamlContent).toMatch(/ref:\s*\$\{\{\s*github\.event\.repository\.default_branch\s*\}\}/);
    expect(yamlContent).toContain('clean-exclude: pr-preview');
    expect(yamlContent).toContain('force: false');

    // Deploy action must be strictly gated on freshness output
    expect(yamlContent).toMatch(
      /- name: Deploy to GitHub Pages\r?\n\s*if:\s*steps\.freshness\.outputs\.is-fresh == 'true'/
    );

    const freshnessIdx = yamlContent.indexOf('- name: Verify production build freshness');
    const deployIdx = yamlContent.indexOf('- name: Deploy to GitHub Pages');
    expect(freshnessIdx).toBeGreaterThan(-1);
    expect(deployIdx).toBeGreaterThan(freshnessIdx);
  });

  it('marks build as fresh when trigger SHA matches current default branch HEAD on push', () => {
    const workflowYaml = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');
    const script = extractFreshnessScript(workflowYaml);
    const { workDir, commitB } = setupGitRepoFixture();

    const result = runFreshnessScript(script, workDir, {
      TRIGGER_SHA: commitB.toUpperCase(),
      EVENT_NAME: 'push',
      EVENT_REF: 'refs/heads/main',
    });

    expect(result.status).toBe(0);
    expect(result.githubOutput).toContain('is-fresh=true');
    expect(result.stdout).toContain(`Production artifact matches current main HEAD (${commitB}).`);
  });

  it('marks build as fresh for workflow_dispatch on main when trigger SHA matches current default branch HEAD', () => {
    const workflowYaml = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');
    const script = extractFreshnessScript(workflowYaml);
    const { workDir, commitB } = setupGitRepoFixture();

    const result = runFreshnessScript(script, workDir, {
      TRIGGER_SHA: commitB,
      EVENT_NAME: 'workflow_dispatch',
      EVENT_REF: 'refs/heads/main',
    });

    expect(result.status).toBe(0);
    expect(result.githubOutput).toContain('is-fresh=true');
  });

  it('skips deployment safely when artifact trigger SHA is older than current default branch HEAD', () => {
    const workflowYaml = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');
    const script = extractFreshnessScript(workflowYaml);
    const { workDir, commitA, commitB } = setupGitRepoFixture();

    const result = runFreshnessScript(script, workDir, {
      TRIGGER_SHA: commitA,
      EVENT_NAME: 'push',
      EVENT_REF: 'refs/heads/main',
    });

    expect(result.status).toBe(0);
    expect(result.githubOutput).toContain('is-fresh=false');
    expect(result.githubOutput).not.toContain('is-fresh=true');
    expect(result.stdout).toContain(
      `Skipping stale production deployment: artifact commit (${commitA}) does not match current main HEAD (${commitB})`
    );
  });

  it('fails closed without setting is-fresh=true when trigger SHA is missing/invalid or remote branch lookup fails', () => {
    const workflowYaml = readFileSync(DEPLOY_WORKFLOW_PATH, 'utf8');
    const script = extractFreshnessScript(workflowYaml);
    const { workDir, commitB } = setupGitRepoFixture();

    const badShaResult = runFreshnessScript(script, workDir, {
      TRIGGER_SHA: 'not-a-valid-sha',
    });
    expect(badShaResult.status).not.toBe(0);
    expect(badShaResult.githubOutput).not.toContain('is-fresh=true');

    const missingBranchResult = runFreshnessScript(script, workDir, {
      TRIGGER_SHA: commitB,
      DEFAULT_BRANCH: 'does-not-exist',
    });
    expect(missingBranchResult.status).not.toBe(0);
    expect(missingBranchResult.githubOutput).not.toContain('is-fresh=true');
  });
});
