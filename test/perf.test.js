import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeWorkspace, tn, write } from './helpers.js';

test('scoped push timing (diagnostic, local remotes)', async (t) => {
  const ws = await makeWorkspace(t);
  const mission = ws.repos[0];
  const times = [];

  for (let index = 0; index < 3; index += 1) {
    await write(path.join(mission.path, 'src', `perf-${index}.js`), 'export const x = 1;\n');
    const start = performance.now();
    await tn(['push', '-m', `perf: run ${index}`], mission.path);
    times.push(performance.now() - start);
  }

  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  t.diagnostic(
    `scoped push: ${times.map((value) => `${value.toFixed(0)}ms`).join(', ')} (median ${median.toFixed(0)}ms)`,
  );
  // Sanity ceiling only; the PRD target (500 ms) is reported, not enforced, because
  // process spawn cost varies widely across operating systems.
  assert.ok(median < 5000);
});
