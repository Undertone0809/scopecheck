import assert from 'node:assert/strict';
import { makeTools } from './src/tools.js';

const input = { issueKey: 'DEMO-42' };
const identity = { id: '10042', key: input.issueKey, self: 'https://demo.invalid/rest/api/3/issue/10042' };
let description = {
  type: 'doc', version: 1,
  content: ['AC-1: Export the results as CSV', 'AC 2: Show gross totals in the export',
    'AC3. Sort transactions by date'].map(text => ({
    type: 'paragraph', content: [{ type: 'text', text }],
  })),
};
const storage = new Map();
let denied = false;
let clock = Date.UTC(2026, 11, 18);
const tools = makeTools(async () => denied ? new Response(null, { status: 403 })
  : Response.json({ ...identity, fields: { description } }), storage, () => new Date(clock += 60000).toISOString());

const captured = await tools.capture(input, { accountId: 'demo' });
const baselineJson = JSON.stringify(captured.baseline);
description = 'AC-2: Show net totals after refunds\n3. Sort transactions by date\nAC-4: Filter the export by month';
const comparison = await tools.compare(input);
assert.deepEqual(comparison.needsRecheck, ['AC-4', 'AC-2']);
await tools.capture(input, { accountId: 'demo' });
const updated = await tools.compare(input);
const history = await tools.history(input);
const portable = await tools.compare({ ...input, baselineJson });
assert.deepEqual(portable, comparison);
assert.equal(updated.driftSeverity, 'none');
denied = true;
const refused = await tools.compare(input);
assert.equal(refused.reason, 'jira_read_not_authorized');
console.log(JSON.stringify({ captured, comparison, updated, history, portableMatchesOriginal: true, denied: refused }, null, 2));
