import assert from 'node:assert/strict';
import test from 'node:test';
import { captureBaseline, compareBaseline } from '../src/scopecheck.js';
import { makeTools } from '../src/tools.js';

function issue(description, identity = {}) {
  return {
    id: '10042',
    key: 'DEMO-42',
    self: 'https://demo.invalid/rest/api/3/issue/10042',
    ...identity,
    fields: { description },
  };
}

const doc = (...content) => ({ type: 'doc', version: 1, content });
const inline = (text) => ({ type: 'text', text });
const paragraph = (...content) => ({ type: 'paragraph', content });

test('captures equivalent ADF and plain text without embedding criterion text', () => {
  const adf = doc({
    type: 'bulletList',
    content: [
      { type: 'listItem', content: [paragraph(inline('AC-'), inline('1: Export CSV'))] },
      { type: 'listItem', content: [paragraph(inline('AC-2：Filter by date'),
        { type: 'hardBreak' }, inline('Use UTC'))] },
    ],
  });
  const result = captureBaseline(issue(adf));
  assert.deepEqual(result, captureBaseline(issue('- AC-1: Export CSV\r\n- AC-2: Filter by date\r\n  Use UTC')));
  assert.equal(result.status, 'baseline_created');
  assert.deepEqual(result.baseline.issue, {
    id: '10042', key: 'DEMO-42', self: 'https://demo.invalid/rest/api/3/issue/10042',
  });
  assert.deepEqual(result.baseline.items.map(({ id }) => id), ['AC-1', 'AC-2']);
  assert.match(result.baseline.items[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(result).includes('Export CSV'), false);
});

test('round-trips the saved baseline and re-reads Jira for all four change types', async () => {
  const revisions = [
    issue('AC-1: Export CSV\nAC-2: Show totals\nAC-3: Sort by date'),
    issue('AC-2: Show net totals\nAC-3: Sort by date\nAC-4: Filter by month'),
  ];
  let reads = 0;
  const tools = makeTools(async (key) => {
    assert.equal(key, 'DEMO-42');
    return Response.json(revisions[reads++]);
  });
  const { baseline } = await tools.capture({ issueKey: ' demo-42 ' });
  const result = await tools.compare({ issueKey: 'DEMO-42', baselineJson: JSON.stringify(baseline) });
  assert.equal(reads, 2);
  assert.deepEqual(result, {
    status: 'compared', added: ['AC-4'], modified: ['AC-2'], removed: ['AC-1'],
    unchanged: ['AC-3'], needsRecheck: ['AC-4', 'AC-2'],
    driftSeverity: 'breaking_change',
    retestChecklistMarkdown: [
      '### QA retest · DEMO-42',
      '- [ ] Test AC-4 against the new criterion.',
      '- [ ] Retest AC-2 against the revised criterion.',
      '- [ ] Confirm removal of AC-1 with the owner before retiring tests.',
    ].join('\n'),
  });
});

test('ignores prose outside marked blocks and ordering changes', () => {
  const { baseline } = captureBaseline(issue('AC-1: CSV\nAC-2: UTC'));
  const current = issue('Notes mention AC-8.\n\nAC-2: UTC\nAC-1: CSV\n- Unnumbered list item\n\nOther notes.');
  assert.deepEqual(compareBaseline(current, baseline), {
    status: 'compared', added: [], modified: [], removed: [],
    unchanged: ['AC-2', 'AC-1'], needsRecheck: [],
    driftSeverity: 'none',
    retestChecklistMarkdown: '### QA retest · DEMO-42\nNo criterion text changed. Existing test coverage still needs review.',
  });
});

test('returns uncertainty for unnumbered descriptions on both tools', () => {
  const { baseline } = captureBaseline(issue('AC-1: CSV'));
  for (const description of [null, '', 'Export CSV as described in AC-1.']) {
    const expected = { status: 'uncertain', reason: 'no_numbered_criteria' };
    assert.deepEqual(captureBaseline(issue(description)), expected);
    assert.deepEqual(compareBaseline(issue(description), baseline), expected);
  }
});

test('returns uncertainty for duplicate and empty labels', () => {
  const { baseline } = captureBaseline(issue('AC-1: CSV'));
  const duplicate = issue(doc(paragraph(inline('AC-1: CSV')), paragraph(inline('ac-1: PDF'))));
  const expected = { status: 'uncertain', reason: 'duplicate_criterion', id: 'AC-1' };
  assert.deepEqual(captureBaseline(duplicate), expected);
  assert.deepEqual(compareBaseline(duplicate, baseline), expected);
  assert.deepEqual(captureBaseline(issue('AC-1:')), {
    status: 'uncertain', reason: 'empty_criterion', id: 'AC-1',
  });
});

test('rejects a baseline from another issue or another Jira site', () => {
  const { baseline } = captureBaseline(issue('AC-1: CSV'));
  const expected = { status: 'uncertain', reason: 'baseline_issue_mismatch' };
  assert.deepEqual(compareBaseline(issue('AC-1: CSV', { id: '10043', key: 'DEMO-43' }), baseline), expected);
  assert.deepEqual(compareBaseline(issue('AC-1: CSV', {
    self: 'https://other.invalid/rest/api/3/issue/10042',
  }), baseline), expected);
});

test('returns uncertainty for malformed baseline, missing fields and unsupported ADF', async () => {
  const { baseline } = captureBaseline(issue('AC-1: CSV'));
  const invalidBaseline = { status: 'uncertain', reason: 'invalid_baseline' };
  assert.deepEqual(compareBaseline(issue('AC-1: CSV'), { ...baseline, items: [] }), invalidBaseline);
  assert.deepEqual(compareBaseline(issue('AC-1: CSV'), {
    ...baseline, items: [baseline.items[0], baseline.items[0]],
  }), invalidBaseline);
  const tools = makeTools(() => assert.fail('An invalid payload must not request Jira'));
  assert.deepEqual(await tools.compare({ issueKey: 'DEMO-42', baselineJson: '{' }), invalidBaseline);
  assert.equal((await tools.capture({ issueKey: '../DEMO-42' })).reason, 'invalid_issue_key');
  for (const description of [undefined, doc({ type: 'table' }), { type: 'doc', version: 1 }]) {
    assert.equal(captureBaseline(issue(description)).reason, 'unsupported_description');
  }
  assert.equal(captureBaseline({ fields: { description: 'AC-1: CSV' } }).reason, 'invalid_issue_identity');
});

test('reports unauthorized reads, missing issues and transport failures without a diff', async () => {
  const { baseline } = captureBaseline(issue('AC-1: CSV'));
  const input = { issueKey: 'DEMO-42', baselineJson: JSON.stringify(baseline) };
  for (const httpStatus of [401, 403, 404, 500]) {
    const tools = makeTools(async () => new Response('private error body', { status: httpStatus }));
    const expected = {
      status: 'uncertain',
      reason: [401, 403].includes(httpStatus) ? 'jira_read_not_authorized' : 'jira_read_failed',
      httpStatus,
    };
    assert.deepEqual(await tools.capture(input), expected);
    assert.deepEqual(await tools.compare(input), expected);
  }
  const thrown = makeTools(async () => { throw new Error('private error message'); });
  const badJson = makeTools(async () => new Response('not JSON'));
  for (const tools of [thrown, badJson]) {
    assert.deepEqual(await tools.compare(input), { status: 'uncertain', reason: 'jira_read_failed' });
  }
});

const p = text => paragraph(inline(text));
const block = (type, ...content) => ({ type, content });
const key = { issueKey: 'DEMO-42' };

test('normalizes label formats and keeps ordered ADF list offsets and explicit IDs', () => {
  const base = captureBaseline(issue('AC-1: One\nAC 2: Two\nAC3. Three\n4. Four\n5) AC-9: Nine'));
  assert.equal(base.status, 'baseline_created');
  assert.deepEqual(base.baseline.items.map(i => i.id), ['AC-1', 'AC-2', 'AC-3', 'AC-4', 'AC-9']);
  const adf = doc(block('panel', p('AC1. One'), block('expand', p('2. Two'))), {
    type: 'orderedList', attrs: { order: 3 },
    content: ['Three', 'Four', 'AC 9: Nine'].map(text => block('listItem', p(text))),
  });
  assert.deepEqual(captureBaseline(issue(adf)), base);
  assert.equal(captureBaseline(issue('AC-2: x\n2. y')).reason, 'duplicate_criterion');
  assert.equal(captureBaseline(issue('AC-2: x\nAC-0: bad')).reason, 'invalid_criterion');
});

test('parses bounded table labels and fails closed on ambiguous or unsupported nodes', () => {
  const cell = text => block('tableCell', p(text));
  const table = (...cells) => doc(block('table',
    block('tableRow', block('tableHeader', p('ID')), block('tableHeader', p('Criterion'))),
    block('tableRow', ...cells)));
  assert.deepEqual(captureBaseline(issue(table(cell('AC 2'), cell('Export')))),
    captureBaseline(issue('AC-2: Export')));
  for (const input of [table(cell('1'), cell('Export'), cell('Extra')),
    table(cell('1'), cell('')), table(cell('1'), block('tableCell', block('media'))),
    doc(block('bulletList', block('listItem', p('AC-1: X'), block('bulletList'))))]) {
    assert.equal(captureBaseline(issue(input)).reason, 'unsupported_description');
  }
});

test('Given/When/Then scenarios preserve changes across paragraphs and bullets', () => {
  const steps = ['GIVEN an order', 'WHEN paid', 'THEN ship'];
  const plain = captureBaseline(issue(steps.join('\n')));
  assert.equal(plain.baseline.items[0].id, 'GWT-1');
  assert.deepEqual(captureBaseline(issue(doc(...steps.map(p)))), plain);
  assert.deepEqual(captureBaseline(issue(doc(block('bulletList',
    ...steps.map(s => block('listItem', p(s))))))), plain);
  const numbered = captureBaseline(issue('AC-3:\n' + steps.join('\n')));
  assert.equal(numbered.baseline.items[0].id, 'AC-3');
  const changed = doc(p('AC 3: GIVEN an order'), p('WHEN paid'), p('THEN refund'));
  assert.deepEqual(compareBaseline(issue(changed), numbered.baseline).modified, ['AC-3']);
  for (const description of ['Given x\nThen y', 'AC-3: Given x\nWhen y']) {
    assert.equal(captureBaseline(issue(description)).reason, 'incomplete_scenario');
  }
});

test('a change to any binding field rejects an otherwise valid baseline', () => {
  const { baseline } = captureBaseline(issue('1. x'));
  for (const identity of [{ key: 'DEMO-9' }, { id: '200' }, { self: 'https://other.invalid/x' }]) {
    assert.equal(compareBaseline(issue('1. x', identity), baseline).reason, 'baseline_issue_mismatch');
  }
});

test('addition is minor, deletions alone are breaking and require owner review', () => {
  const { baseline } = captureBaseline(issue('AC1. private'));
  const plus = compareBaseline(issue('1. private\n2. secret'), baseline);
  assert.equal(plus.driftSeverity, 'minor_addition');
  assert.deepEqual(plus.needsRecheck, ['AC-2']);
  assert.doesNotMatch(JSON.stringify(plus), /private|secret/);
  const minus = compareBaseline(issue('1. private'), captureBaseline(issue('1. private\n2. secret')).baseline);
  assert.equal(minus.driftSeverity, 'breaking_change');
  assert.deepEqual(minus.needsRecheck, []);
  assert.match(minus.retestChecklistMarkdown, /Confirm removal of AC-2/);
});

function fixture() {
  const db = new Map();
  const events = [];
  let revision = 0;
  const fake = {
    issue: issue('1. private'),
    storage: {
      get(k) { events.push('get'); return structuredClone(db.get(k)); },
      set(k, v) { events.push('set'); db.set(k, structuredClone(v)); },
    },
    db, events,
  };
  fake.tools = makeTools(async () => {
    events.push('asUser');
    return fake.status ? new Response(null, { status: fake.status }) : Response.json(fake.issue);
  }, fake.storage, () => new Date(++revision * 1000).toISOString());
  return fake;
}

test('Jira authorization gates every path before any storage access, including locks', async () => {
  const f = fixture();
  await f.tools.capture(key);
  f.storage.withLock = () => f.events.push('lock');
  for (const code of [401, 403, 404, 500]) {
    f.status = code;
    f.events.length = 0;
    for (const operation of [f.tools.capture, f.tools.compare, f.tools.history,
      () => f.tools.panel(key.issueKey), () => f.tools.capturePanel(key.issueKey, 'user', 'invalid')]) {
      const result = await operation(key);
      assert.deepEqual(result, { status: 'uncertain', httpStatus: code,
        reason: code < 404 ? 'jira_read_not_authorized' : 'jira_read_failed' });
    }
    assert.deepEqual(f.events, Array(5).fill('asUser'));
  }
});

test('stored comparisons read the latest, empty inputs fall back, portable JSON bypasses KVS', async () => {
  const f = fixture();
  assert.equal((await f.tools.compare(key)).reason, 'no_baseline');
  const first = await f.tools.capture(key);
  f.issue = issue('1. revised');
  for (const baselineJson of [undefined, '', '  ']) {
    assert.deepEqual((await f.tools.compare({ ...key, baselineJson })).modified, ['AC-1']);
  }
  await f.tools.capture(key);
  assert.equal((await f.tools.compare(key)).driftSeverity, 'none');
  f.events.length = 0;
  const old = await f.tools.compare({ ...key, baselineJson: JSON.stringify(first.baseline) });
  assert.equal(old.driftSeverity, 'breaking_change');
  assert.deepEqual(f.events, ['asUser']);
  for (const baselineJson of ['null', 'false', '{}', null, 3]) {
    assert.equal((await f.tools.compare({ ...key, baselineJson })).reason, 'invalid_baseline');
  }
  assert.ok(!f.events.includes('get'));
});

test('retains latest plus five, keeps actor private, stores no text and projects metadata newest first', async () => {
  const f = fixture();
  for (let i = 1; i <= 8; i++) {
    f.issue = issue(i + '. private text');
    await f.tools.capture({ ...key, accountId: 'spoofed' }, { accountId: 'trusted' });
  }
  const saved = f.db.get('issue:10042');
  assert.equal(saved.length, 6);
  assert.equal(saved[0].capturedByAccountId, 'trusted');
  assert.doesNotMatch(JSON.stringify(saved), /private|spoofed/);
  const audit = await f.tools.history(key);
  assert.equal(audit.revisionCount, 6);
  assert.deepEqual(audit.history.map(x => x.criterionIds[0]), ['AC-8', 'AC-7', 'AC-6', 'AC-5', 'AC-4', 'AC-3']);
  assert.deepEqual(audit.history[0], { capturedAt: '1970-01-01T00:00:08.000Z', criterionCount: 1, criterionIds: ['AC-8'] });
  assert.doesNotMatch(JSON.stringify(audit), /trusted|fingerprint|private/);
});

test('history and capture reject mismatched storage and preserve old records on failure', async () => {
  const f = fixture();
  await f.tools.capture(key);
  f.issue.self = 'https://elsewhere.invalid/issue/10042';
  for (const operation of [f.tools.capture, f.tools.compare, f.tools.history]) {
    assert.equal((await operation(key)).reason, 'baseline_issue_mismatch');
  }
  f.issue = issue('1. revised');
  f.storage.set = () => { throw new Error('private'); };
  assert.deepEqual(await f.tools.capture(key), { status: 'uncertain', reason: 'storage_failed' });
  assert.equal(f.db.get('issue:10042').length, 1);
  f.db.set('issue:10042', {});
  assert.equal((await f.tools.history(key)).reason, 'invalid_history');
});

test('only panel shows live text and a stale issue or competing capture blocks update', async () => {
  const f = fixture();
  const first = await f.tools.panel(key.issueKey);
  assert.equal(first.status, 'no_baseline');
  assert.equal(first.criteria[0].text, 'private');
  const save = token => f.tools.capturePanel(key.issueKey, 'viewer', token);
  const saved = await save(first.reviewToken);
  assert.equal(saved.driftSeverity, 'none');
  assert.equal((await save(first.reviewToken)).reason, 'stale_review');
  const [record] = f.db.get('issue:10042');
  f.db.set('issue:10042', [Object.fromEntries(Object.entries(record).reverse())]);
  assert.equal((await f.tools.panel(key.issueKey)).reviewToken, saved.reviewToken);
  f.issue = issue('2. changed');
  assert.equal((await save(saved.reviewToken)).reason, 'stale_review');
  const refreshed = await f.tools.panel(key.issueKey);
  assert.doesNotMatch(JSON.stringify(refreshed), /private/);
  assert.deepEqual(refreshed.removed, ['AC-1']);
  assert.equal((await save(refreshed.reviewToken)).history.length, 2);
});

test('malformed numbering, unavailable descriptions and oversized history never replace a valid snapshot', async () => {
  const f = fixture();
  await f.tools.capture(key);
  const saved = f.db.get('issue:10042');
  for (const [description, reason] of [
    ['AC-1.2: ambiguous', 'invalid_criterion'],
    [undefined, 'unsupported_description'],
    [Array.from({ length: 2600 }, (_, i) => (i + 1) + '. test').join('\n'), 'history_too_large'],
  ]) {
    f.issue = issue(description);
    assert.equal((await f.tools.capture(key)).reason, reason);
    assert.deepEqual(f.db.get('issue:10042'), saved);
  }
});

test('an unexpected Jira key fails before history access and a read outage does not mask portable results', async () => {
  const f = fixture();
  f.issue.key = 'OTHER-1';
  assert.equal((await f.tools.history(key)).reason, 'invalid_issue_identity');
  assert.deepEqual(f.events, ['asUser']);
  f.issue = issue('1. private');
  f.storage.get = () => { throw new Error('offline'); };
  assert.equal((await f.tools.compare(key)).reason, 'storage_failed');
  const baselineJson = JSON.stringify(captureBaseline(f.issue).baseline);
  assert.equal((await f.tools.compare({ ...key, baselineJson })).driftSeverity, 'none');
});
