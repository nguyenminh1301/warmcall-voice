// Scans the full Git history for committed secrets. Run before the repository goes public.
// Usage: npm run check-secrets
// Prints the commit, file and kind of each hit, never the secret itself. Exit code 1 on hits.
import { scanRepositoryHistory } from '../src/ops/secret-scan.js';

const hits = await scanRepositoryHistory(process.cwd());
if (hits.length === 0) {
  console.log('check-secrets: no secrets found in the Git history.');
} else {
  console.error(`check-secrets: ${String(hits.length)} possible secret(s) in the Git history:`);
  for (const hit of hits) {
    console.error(`  ${hit.commit.slice(0, 12)}  ${hit.file}  ${hit.pattern}`);
  }
  process.exit(1);
}
