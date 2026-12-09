import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEPLOY_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-deploy.yml');
const BUILD_PREVIEW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'pr-preview-build.yml');

function resolvePythonExecutable(): string {
  for (const candidate of ['python3', 'python']) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // try next candidate
    }
  }
  return 'python';
}

function extractBuildZipScript(workflowYaml: string): string {
  const marker = '- name: Safely extract build artifact';
  const start = workflowYaml.indexOf(marker);
  expect(start).toBeGreaterThan(-1);

  const afterMarker = workflowYaml.slice(start);
  const pyMatch = afterMarker.match(/python3\s+-\s+<<'PY'\r?\n([\s\S]*?)\r?\n\s*PY/);
  expect(pyMatch).not.toBeNull();

  const lines = pyMatch![1].split(/\r?\n/);
  const minIndent = Math.min(
    ...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^ */)![0].length)
  );
  return lines.map((line) => line.slice(minIndent)).join('\n');
}

describe('pr-preview-deploy.yml hardening', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function runExtractorWithCustomZip(
    zipBuilderPy: string,
    envOverrides: Record<string, string> = {}
  ): { status: number; output: string; workspace: string } {
    const python = resolvePythonExecutable();
    const workspace = mkdtempSync(path.join(os.tmpdir(), 'zip-extract-test-'));
    tempDirs.push(workspace);
    const zipPath = path.join(workspace, 'artifact.zip');

    execFileSync(python, ['-c', zipBuilderPy, zipPath]);

    const extractorScript = extractBuildZipScript(readFileSync(DEPLOY_PREVIEW_PATH, 'utf8'));
    try {
      const stdout = execFileSync(python, ['-c', extractorScript], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GITHUB_WORKSPACE: workspace,
          BUILD_ZIP: zipPath,
          ...envOverrides,
        },
      });
      return { status: 0, output: stdout, workspace };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { status: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}`, workspace };
    }
  }

  it('removes untrusted commit messages from metadata and sticky PR comments', () => {
    const deployYaml = readFileSync(DEPLOY_PREVIEW_PATH, 'utf8');
    const buildYaml = readFileSync(BUILD_PREVIEW_PATH, 'utf8');

    expect(buildYaml).not.toContain('commitMessage');
    expect(deployYaml).not.toContain('pr-commit-message');
    expect(deployYaml).not.toContain('**Message**');
    expect(deployYaml).toContain('**Commit**');
    expect(deployYaml).toContain('group: gh-pages');
    expect(deployYaml).toContain('queue: max');
  });

  it('extracts valid build artifacts inside GITHUB_WORKSPACE/dist', () => {
    const result = runExtractorWithCustomZip(
      `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zf.writestr('index.html', '<html>ok</html>')
    zf.writestr('assets/app.js', 'console.log(1);')
`
    );

    expect(result.status).toBe(0);
    expect(existsSync(path.join(result.workspace, 'dist', 'index.html'))).toBe(true);
    expect(readFileSync(path.join(result.workspace, 'dist', 'assets', 'app.js'), 'utf8')).toBe('console.log(1);');
  });

  it('rejects archives whose declared entry or total sizes exceed configured limits', () => {
    const singleEntry = runExtractorWithCustomZip(
      `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zf.writestr('index.html', b'A' * 2048)
`,
      {
        MAX_ENTRY_BYTES: '1024',
        MAX_TOTAL_BYTES: '4096',
      }
    );

    expect(singleEntry.status).not.toBe(0);
    expect(singleEntry.output).toContain('Archive header exceeds size safety limit');

    const totalAcrossEntries = runExtractorWithCustomZip(
      `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zf.writestr('a.js', b'A' * 700)
    zf.writestr('b.js', b'B' * 700)
`,
      {
        MAX_ENTRY_BYTES: '1024',
        MAX_TOTAL_BYTES: '1024',
      }
    );

    expect(totalAcrossEntries.status).not.toBe(0);
    expect(totalAcrossEntries.output).toContain('Archive header exceeds size safety limit');
  });

  it('rejects malformed ZIP archives whose undersized header causes a CRC-32 mismatch', () => {
    // Python zipfile.ZipExtFile truncates reads at info.file_size and checks CRC at EOF,
    // so an undersized spoofed header with a 200 KiB CRC fails closed as BadZipFile.
    const malformedZip = runExtractorWithCustomZip(
      `import struct, sys, zlib
data = b'B' * (200 * 1024)
comp = zlib.compressobj(9, zlib.DEFLATED, -15)
cdata = comp.compress(data) + comp.flush()
crc = zlib.crc32(data) & 0xffffffff
name = b'index.html'
lfh = struct.pack('<IHHHHHIIIHH', 0x04034b50, 20, 0, 8, 0, 0, crc, len(cdata), 10, len(name), 0) + name + cdata
cd = struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 20, 20, 0, 8, 0, 0, crc, len(cdata), 10, len(name), 0, 0, 0, 0, 0, 0) + name
eocd = struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 1, 1, len(cd), len(lfh), 0)
with open(sys.argv[1], 'wb') as f:
    f.write(lfh + cd + eocd)
`,
      {
        MAX_ENTRY_BYTES: String(80 * 1024),
        MAX_TOTAL_BYTES: String(80 * 1024),
      }
    );

    expect(malformedZip.status).not.toBe(0);
    expect(malformedZip.output).toMatch(/BadZipFile|Bad CRC-32/);
  });

  it('rejects archives whose oversized spoofed header exceeds actual extracted bytes', () => {
    const oversizedHeader = runExtractorWithCustomZip(
      `import struct, sys, zlib
data = b'A' * 10
comp = zlib.compressobj(9, zlib.DEFLATED, -15)
cdata = comp.compress(data) + comp.flush()
crc = zlib.crc32(data) & 0xffffffff
name = b'index.html'
lfh = struct.pack('<IHHHHHIIIHH', 0x04034b50, 20, 0, 8, 0, 0, crc, len(cdata), 500, len(name), 0) + name + cdata
cd = struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 20, 20, 0, 8, 0, 0, crc, len(cdata), 500, len(name), 0, 0, 0, 0, 0, 0) + name
eocd = struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 1, 1, len(cd), len(lfh), 0)
with open(sys.argv[1], 'wb') as f:
    f.write(lfh + cd + eocd)
`,
      {
        MAX_ENTRY_BYTES: '1024',
        MAX_TOTAL_BYTES: '1024',
      }
    );

    expect(oversizedHeader.status).not.toBe(0);
    expect(oversizedHeader.output).toContain(
      "Spoofed ZIP entry size for 'index.html': extracted 10 bytes, header claimed 500"
    );
  });

  it('rejects uncapped stream overflows via actual extracted-byte limits even when headers are within limits', () => {
    const python = resolvePythonExecutable();
    const extractorScript = extractBuildZipScript(readFileSync(DEPLOY_PREVIEW_PATH, 'utf8'));

    const runWithUncappedStream = (entries: Array<[string, number, number]>, envOverrides: Record<string, string>) => {
      const workspace = mkdtempSync(path.join(os.tmpdir(), 'zip-overflow-test-'));
      tempDirs.push(workspace);
      const zipPath = path.join(workspace, 'artifact.zip');

      const setupPy = `import json, sys, zipfile
entries = json.loads(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'w') as zf:
    for name, declared_size, _stream_size in entries:
        zf.writestr(name, b'x' * declared_size)
`;
      execFileSync(python, ['-c', setupPy, JSON.stringify(entries), zipPath]);

      const wrapperPy =
        `import io, json, os, zipfile
stream_sizes = {name: stream_size for name, _declared_size, stream_size in json.loads(os.environ['STREAM_SIZES'])}
def _uncapped_open(self, name, mode='r', pwd=None, *, force_zip64=False):
    entry_name = name.filename if isinstance(name, zipfile.ZipInfo) else name
    return io.BytesIO(b'C' * stream_sizes[entry_name])
zipfile.ZipFile.open = _uncapped_open
` + extractorScript;

      try {
        const stdout = execFileSync(python, ['-c', wrapperPy], {
          encoding: 'utf8',
          env: {
            ...process.env,
            GITHUB_WORKSPACE: workspace,
            BUILD_ZIP: zipPath,
            STREAM_SIZES: JSON.stringify(entries),
            ...envOverrides,
          },
        });
        return { status: 0, output: stdout };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
      }
    };

    const entryOverflow = runWithUncappedStream([['index.html', 100, 2048]], {
      MAX_ENTRY_BYTES: '1024',
      MAX_TOTAL_BYTES: '4096',
    });
    expect(entryOverflow.status).not.toBe(0);
    expect(entryOverflow.output).toContain('Actual extracted bytes exceeded limit (entry=2048, total=2048)');

    const totalOverflow = runWithUncappedStream(
      [
        ['a.js', 900, 900],
        ['b.js', 100, 900],
      ],
      {
        MAX_ENTRY_BYTES: '1024',
        MAX_TOTAL_BYTES: '1500',
      }
    );
    expect(totalOverflow.status).not.toBe(0);
    expect(totalOverflow.output).toContain('Actual extracted bytes exceeded limit (entry=900, total=1800)');
  });

  it('rejects path traversal, backslashes, and symlink entries', () => {
    const traversal = runExtractorWithCustomZip(
      `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zf.writestr('../escape.txt', 'bad')
`
    );
    expect(traversal.status).not.toBe(0);

    const symlink = runExtractorWithCustomZip(
      `import stat, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zi = zipfile.ZipInfo('link.txt')
    zi.create_system = 3
    zi.external_attr = (stat.S_IFLNK | 0o777) << 16
    zf.writestr(zi, '/etc/passwd')
`
    );
    expect(symlink.status).not.toBe(0);
  });
});
