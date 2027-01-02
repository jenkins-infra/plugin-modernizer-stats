import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLEANUP_WORKFLOW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-cleanup.yml');

function resolveBashExecutable(): string {
  const candidates = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return 'bash';
}

function extractBranchCheckScript(workflowYaml: string): string {
  const marker = '- name: Check if gh-pages branch exists';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const runMatch = afterMarker.match(/run:\s*\|\r?\n([\s\S]*?)\r?\n\s*- name: Remove preview/);
  expect(runMatch).not.toBeNull();

  const lines = runMatch![1].split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
}

describe('pr-preview-cleanup.yml gh-pages bootstrap check', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupRepoFixture(withGhPages: boolean): { workDir: string } {
    const baseDir = mkdtempSync(path.join(os.tmpdir(), 'cleanup-branch-check-'));
    tempDirs.push(baseDir);

    const originDir = path.join(baseDir, 'origin.git');
    const workDir = path.join(baseDir, 'work');

    execFileSync('git', ['init', '--bare', '--initial-branch=main', originDir]);
    execFileSync('git', ['clone', originDir, workDir]);
    execFileSync('git', ['config', 'user.email', 'ci@example.com'], { cwd: workDir });
    execFileSync('git', ['config', 'user.name', 'CI Test'], { cwd: workDir });

    writeFileSync(path.join(workDir, 'README.md'), 'init\n');
    execFileSync('git', ['add', 'README.md'], { cwd: workDir });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: workDir });
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: workDir });

    if (withGhPages) {
      execFileSync('git', ['checkout', '--orphan', 'gh-pages'], { cwd: workDir });
      execFileSync('git', ['commit', '--allow-empty', '-m', 'Init gh-pages'], { cwd: workDir });
      execFileSync('git', ['push', '-u', 'origin', 'gh-pages'], { cwd: workDir });
      execFileSync('git', ['checkout', 'main'], { cwd: workDir });
    }

    return { workDir };
  }

  function runBranchCheckScript(
    script: string,
    cwd: string
  ): { status: number; stdout: string; stderr: string; githubOutput: string } {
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
        },
      });
      return {
        status: 0,
        stdout,
        stderr: '',
        githubOutput: readFileSync(outputFile, 'utf8'),
      };
    } catch (err) {
      const error = err as { status?: number; stdout?: string; stderr?: string };
      return {
        status: error.status ?? 1,
        stdout: error.stdout ?? '',
        stderr: error.stderr ?? '',
        githubOutput: readFileSync(outputFile, 'utf8'),
      };
    }
  }

  it('gates Remove preview behind git ls-remote gh-pages existence check while preserving existing controls', () => {
    const yamlContent = readFileSync(CLEANUP_WORKFLOW_PATH, 'utf8');

    expect(yamlContent).toMatch(/group:\s*gh-pages[\s\S]*?cancel-in-progress:\s*false[\s\S]*?queue:\s*max/);
    expect(yamlContent).toMatch(/permissions:\s*\r?\n\s*contents:\s*write\s*\r?\n\s*pull-requests:\s*write/);
    expect(yamlContent).toContain('github.event.pull_request.base.repo.full_name == github.repository');
    expect(yamlContent).toContain("if (pr.state !== 'closed')");
    expect(yamlContent).toContain('rossjrw/pr-preview-action@873417d2df72380da1f3978378fb58560bcde976 # v1.8.2');

    const checkIdx = yamlContent.indexOf('- name: Check if gh-pages branch exists');
    const removeIdx = yamlContent.indexOf('- name: Remove preview');
    expect(checkIdx).toBeGreaterThan(-1);
    expect(removeIdx).toBeGreaterThan(checkIdx);

    expect(yamlContent).toMatch(
      /- name: Remove preview\r?\n\s*if:\s*steps\.verify\.outputs\.should-cleanup == 'true' && steps\.gh-pages-check\.outputs\.exists == 'true'/
    );
  });

  it('reports a notice and sets exists=false when remote gh-pages branch does not exist', () => {
    const script = extractBranchCheckScript(readFileSync(CLEANUP_WORKFLOW_PATH, 'utf8'));
    const { workDir } = setupRepoFixture(false);

    const result = runBranchCheckScript(script, workDir);

    expect(result.status).toBe(0);
    expect(result.githubOutput.trim()).toBe('exists=false');
    expect(result.stdout).toContain("::notice::Remote 'gh-pages' branch does not exist yet");
  });

  it('sets exists=true when remote gh-pages branch exists', () => {
    const script = extractBranchCheckScript(readFileSync(CLEANUP_WORKFLOW_PATH, 'utf8'));
    const { workDir } = setupRepoFixture(true);

    const result = runBranchCheckScript(script, workDir);

    expect(result.status).toBe(0);
    expect(result.githubOutput.trim()).toBe('exists=true');
    expect(result.stdout).not.toContain('::notice::');
  });

  it('fails closed when querying remote gh-pages branch errors', () => {
    const script = extractBranchCheckScript(readFileSync(CLEANUP_WORKFLOW_PATH, 'utf8'));
    const { workDir } = setupRepoFixture(false);
    execFileSync('git', ['remote', 'set-url', 'origin', path.join(workDir, 'missing-origin.git')], { cwd: workDir });

    const result = runBranchCheckScript(script, workDir);

    expect(result.status).not.toBe(0);
    expect(result.githubOutput).toBe('');
    expect(result.stdout).toContain("::error::Failed to query remote 'gh-pages' branch");
  });
});
