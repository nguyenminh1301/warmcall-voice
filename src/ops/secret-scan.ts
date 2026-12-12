import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export interface SecretPattern {
  name: string;
  regex: RegExp;
}

/** Key shapes that must never appear in Git history. */
export const SECRET_PATTERNS: readonly SecretPattern[] = [
  { name: 'Twilio account or API key SID', regex: /\b(?:AC|SK)[0-9a-f]{32}\b/ },
  { name: 'Twilio auth token assignment', regex: /TWILIO_AUTH_TOKEN\s*[=:]\s*["']?[0-9a-f]{32}\b/i },
  { name: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'OpenRouter key', regex: /\bsk-or-[A-Za-z0-9_-]{20,}/ },
  { name: 'Secret key starting with sk-', regex: /\bsk-(?!or-)[A-Za-z0-9_-]{20,}/ },
  { name: 'Private key block', regex: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
];

/** A finding. It names where and what, never the matched text. */
export interface SecretHit {
  commit: string;
  file: string;
  pattern: string;
}

/** True for `.env` and `.env.<anything>` except the example template. */
export function isEnvFile(path: string): boolean {
  const name = path.split('/').pop() ?? path;
  return (name === '.env' || name.startsWith('.env.')) && name !== '.env.example';
}

/**
 * Scans `git log -p` output line by line. Only added lines are checked, and
 * each pattern is reported once per file and commit.
 */
/**
 * The scanner's own tests contain fake key shapes on purpose (headers and
 * placeholder strings, no real key material); scanning them would always fail.
 */
const FIXTURE_FILES = new Set(['test/secret-scan.test.ts']);

export async function scanPatchLines(lines: AsyncIterable<string>): Promise<SecretHit[]> {
  const hits: SecretHit[] = [];
  const seen = new Set<string>();
  let commit = '';
  let file = '';
  for await (const line of lines) {
    if (line.startsWith('commit ')) {
      commit = line.slice(7, 47);
      file = '';
    } else if (line.startsWith('diff --git ')) {
      file = line.slice(line.lastIndexOf(' b/') + 3);
    } else if (line.startsWith('+') && !line.startsWith('+++') && !FIXTURE_FILES.has(file)) {
      for (const pattern of SECRET_PATTERNS) {
        if (!pattern.regex.test(line)) continue;
        const key = `${commit}|${file}|${pattern.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({ commit, file, pattern: pattern.name });
      }
    }
  }
  return hits;
}

/** Finds env files in `git log --name-only --pretty=format:%H` output. */
export async function scanNameLines(lines: AsyncIterable<string>): Promise<SecretHit[]> {
  const hits: SecretHit[] = [];
  const seen = new Set<string>();
  let commit = '';
  for await (const line of lines) {
    if (/^[0-9a-f]{40}$/.test(line)) {
      commit = line;
    } else if (line !== '' && isEnvFile(line)) {
      const key = `${commit}|${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ commit, file: line, pattern: 'Environment file committed' });
    }
  }
  return hits;
}

function gitLines(args: string[], cwd: string): AsyncIterable<string> {
  const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise<number>((resolve) => child.on('close', (code) => resolve(code ?? 1)));
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  return (async function* () {
    for await (const line of reader) yield line;
    const code = await exited;
    if (code !== 0) throw new Error(`git ${args[0] ?? ''} failed with exit code ${String(code)}`);
  })();
}

/** Scans every commit on every ref of the repository at `cwd`. */
export async function scanRepositoryHistory(cwd: string): Promise<SecretHit[]> {
  const patch = await scanPatchLines(gitLines(['log', '-p', '--all', '--no-color', '--no-ext-diff'], cwd));
  const names = await scanNameLines(
    gitLines(['log', '--all', '--name-only', '--pretty=format:%H', '--no-renames'], cwd),
  );
  return [...patch, ...names];
}
