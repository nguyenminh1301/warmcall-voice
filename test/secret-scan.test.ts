import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { isEnvFile, scanNameLines, scanPatchLines } from '../src/ops/secret-scan.js';

function lines(text: string): AsyncIterable<string> {
  return Readable.from(text.split('\n')) as AsyncIterable<string>;
}

const sha = 'a'.repeat(40);
const hex32 = '0123456789abcdef0123456789abcdef';
const patch = (added: string, file = 'src/x.ts') =>
  `commit ${sha}\nAuthor: a\n\ndiff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n${added}`;

describe('scanPatchLines', () => {
  const cases: [string, string][] = [
    ['Twilio account or API key SID', `+const sid = 'AC${hex32}';`],
    ['Twilio account or API key SID', `+const key = 'SK${hex32}';`],
    ['Twilio auth token assignment', `+TWILIO_AUTH_TOKEN=${hex32}`],
    ['Google API key', `+key: AIza${'A'.repeat(35)}`],
    ['OpenRouter key', `+OPENROUTER_API_KEY=sk-or-v1-${'b'.repeat(30)}`],
    ['Secret key starting with sk-', `+OPENAI=sk-${'c'.repeat(30)}`],
    ['Private key block', '+-----BEGIN RSA PRIVATE KEY-----'],
  ];
  it.each(cases)('flags %s with the commit and file but not the secret', async (name, added) => {
    const hits = await scanPatchLines(lines(patch(added)));
    expect(hits).toEqual([{ commit: sha, file: 'src/x.ts', pattern: name }]);
    expect(JSON.stringify(hits)).not.toContain(hex32);
  });

  it('skips its own fixture file', async () => {
    const fixture = patch('+-----BEGIN RSA PRIVATE KEY-----', 'test/secret-scan.test.ts');
    expect(await scanPatchLines(lines(fixture))).toEqual([]);
  });

  it('ignores placeholders, removed lines and context lines', async () => {
    const text = patch(`-const sid = 'AC${hex32}';\n const t = 'AC${hex32}';\n+TWILIO_AUTH_TOKEN=\n+const s = 'ACtest';`);
    expect(await scanPatchLines(lines(text))).toEqual([]);
  });

  it('reports a pattern once per file and commit', async () => {
    const hits = await scanPatchLines(lines(patch(`+AC${hex32}\n+AC${'1'.repeat(32)}`)));
    expect(hits).toHaveLength(1);
  });
});

describe('scanNameLines', () => {
  it('reports env files except the example template', async () => {
    const hits = await scanNameLines(lines(`${sha}\n.env\n.env.example\nweb/.env.local\nsrc/env.ts`));
    expect(hits.map((hit) => hit.file)).toEqual(['.env', 'web/.env.local']);
  });

  it('recognises env file names', () => {
    expect(isEnvFile('.env.production')).toBe(true);
    expect(isEnvFile('.env.example')).toBe(false);
    expect(isEnvFile('docs/environment.md')).toBe(false);
  });
});
