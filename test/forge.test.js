import test from 'node:test';
import assert from 'node:assert/strict';
import api from '@forge/api';
import { kvs } from '@forge/kvs';
import { capture, compare, history, handler } from '../src/index.js';

const input = { issueKey: 'DEMO-42' };
function forge(t) {
  const db = new Map();
  const calls = [];
  const state = { db, calls, description: '1. Sensitive text', status: 200 };
  t.mock.method(api, 'asUser', () => ({
    requestJira: async path => {
      calls.push(path.value);
      return Response.json({
        key: 'DEMO-42', id: '42', self: 'https://example.invalid/rest/api/3/issue/42',
        fields: { description: state.description },
      }, { status: state.status });
    },
  }));
  t.mock.method(kvs, 'get', async k => { calls.push('get ' + k); return db.get(k); });
  t.mock.method(kvs, 'set', async (k, value, options) => {
    calls.push('set ' + k);
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && db.has(k)) throw new Error('Conflict');
    if (state.writeFailed && k === 'issue:42') throw new Error('Failure');
    db.set(k, value);
  });
  t.mock.method(kvs, 'delete', async k => { calls.push('delete ' + k); db.delete(k); });
  return state;
}

const path = '/rest/api/3/issue/DEMO-42?fields=description';
test('Forge actions use asUser, isolate locks, store trusted attribution and return no spec text', async t => {
  const f = forge(t);
  const saved = await capture({ ...input, accountId: 'wrong' }, { principal: { accountId: 'real' } });
  assert.equal(JSON.parse(saved).status, 'baseline_created');
  assert.equal(f.db.get('issue:42')[0].capturedByAccountId, 'real');
  assert.deepEqual(f.calls, [path, 'set lock:issue:42', 'get issue:42', 'set issue:42', 'delete lock:issue:42']);
  assert.deepEqual(kvs.set.mock.calls[0].arguments[2],
    { keyPolicy: 'FAIL_IF_EXISTS', ttl: { unit: 'SECONDS', value: 60 } });
  f.description = '1. Changed';
  const result = await compare(input);
  const audit = await history(input);
  assert.equal(JSON.parse(result).driftSeverity, 'breaking_change');
  assert.equal(JSON.parse(audit).revisionCount, 1);
  assert.doesNotMatch(saved + result + audit, /Sensitive text|Changed|real/);
  f.calls.length = 0;
  f.status = 403;
  for (const call of [capture, compare, history]) {
    assert.equal(JSON.parse(await call(input)).reason, 'jira_read_not_authorized');
  }
  assert.deepEqual(f.calls, [path, path, path]);
});

test('a competing lock is never released by the loser and a failed save releases its own lock', async t => {
  const f = forge(t);
  f.db.set('lock:issue:42', true);
  assert.equal(JSON.parse(await capture(input)).reason, 'capture_unavailable');
  assert.equal(f.db.get('lock:issue:42'), true);
  f.db.clear();
  f.writeFailed = true;
  assert.equal(JSON.parse(await capture(input)).reason, 'storage_failed');
  assert.equal(f.db.size, 0);
});

test('native resolver derives the issue from the extension and actor from Forge', async t => {
  const f = forge(t);
  const invoke = (functionKey, reviewToken) => handler({
    call: { functionKey, payload: { issueKey: 'BAD-1', accountId: 'fake', reviewToken } },
    context: { extension: { issue: { key: 'DEMO-42' } } },
  }, { principal: { accountId: 'viewer' } });
  const view = await invoke('load');
  assert.equal(view.status, 'no_baseline');
  assert.equal(view.criteria[0].text, 'Sensitive text');
  assert.equal((await invoke('save', view.reviewToken)).driftSeverity, 'none');
  assert.equal(f.db.get('issue:42')[0].capturedByAccountId, 'viewer');
  f.status = 403;
  f.calls.length = 0;
  assert.deepEqual(await invoke('load'), {
    status: 'uncertain', reason: 'jira_read_not_authorized', httpStatus: 403,
  });
  assert.equal((await invoke('save', view.reviewToken)).reason, 'jira_read_not_authorized');
  assert.deepEqual(f.calls, [path, path]);
});
