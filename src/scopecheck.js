import { createHash } from 'node:crypto';

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/i;
const AC_ID = /^(?:AC|GWT)-[1-9]\d*$/;
const LABEL = /^AC[- ]?([1-9]\d*)(?:\s*[:：–—]\s*|\s+-\s+|\.(?!\d)\s*|\s+|$)(.*)$/i;
const NUMBER = /^([1-9]\d*)[.)](?:\s+|$)(.*)$/;
const BULLET = /^[-*+•]\s+/;
const VERSION = 1;

export function uncertain(reason, details = {}) {
  return { status: 'uncertain', reason, ...details };
}

export function validIdentity(issue) {
  return typeof issue?.id === 'string' && /^\d+$/.test(issue.id)
    && typeof issue.key === 'string' && ISSUE_KEY.test(issue.key)
    && typeof issue.self === 'string' && /^https:\/\/[^/\s]+\/[^\s]+$/.test(issue.self);
}

function unsupported() {
  throw new Error('Unsupported ADF structure');
}

function inline(node) {
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'text' && typeof node.text === 'string') return node.text;
  unsupported();
}

// Enter in Jira creates a new paragraph. Keep adjacent scenario steps together
// without joining unrelated prose to ordinary acceptance criteria.
function blocks(content) {
  return content.map(adfText).join('\n\n')
    .replace(/\n\n(?=(?:[-*+•] )?(?:when|then|and|but)\b)/gi, '\n')
    .replace(/(\bAC[- ]?\d+[:：.]?)\n\n(?=(?:- )?given\b)/gi, '$1\n');
}

// Preserve block boundaries. Only join table cells when the first is a bare ID.
function adfText(node) {
  const { type, content } = node;
  if (type === 'paragraph' || type === 'heading') return (content ?? []).map(inline).join('');
  if (!Array.isArray(content) || !content.length) unsupported();
  switch (type) {
    case 'doc':
    case 'panel':
    case 'blockquote':
    case 'expand':
    case 'nestedExpand':
      return blocks(content);
    case 'orderedList':
    case 'bulletList': {
      const start = node.attrs?.order ?? 1;
      if (!Number.isSafeInteger(start) || start < 1) unsupported();
      return content.map((item, i) => {
        if (item.type !== 'listItem' || !item.content?.length) unsupported();
        if (item.content.some(child => child.type !== 'paragraph')) unsupported();
        const body = item.content.map(adfText).join('\n').trim();
        return type === 'orderedList' ? (start + i) + '. ' + body : '- ' + body;
      }).join('\n');
    }
    case 'table':
      return content.map(row => {
        if (row.type !== 'tableRow' || !row.content?.length) unsupported();
        const cells = row.content.map(cell => {
          if (!['tableHeader', 'tableCell'].includes(cell.type) || !cell.content?.length) unsupported();
          return cell.content.map(adfText).join('\n').trim();
        });
        if (/^(?:AC[- ]?)?[1-9]\d*[:：.]?$/i.test(cells[0])) {
          if (cells.length !== 2 || !cells[1]) unsupported();
          return 'AC-' + cells[0].match(/\d+/)[0] + ': ' + cells[1];
        }
        return cells.join('\n\n');
      }).join('\n\n');
    default:
      unsupported();
  }
}

function parse(description) {
  let text = description === null ? '' : description;
  if (description?.type === 'doc' && description.version === 1) {
    try {
      text = adfText(description);
    } catch {
      return uncertain('unsupported_description');
    }
  }
  if (typeof text !== 'string') return uncertain('unsupported_description');

  const criteria = new Map();
  let body;
  let scenario = 0;
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    const clean = line.replace(BULLET, '').trim();
    const number = clean.match(NUMBER);
    const label = (number?.[2] ?? clean).match(LABEL);
    const marker = label ?? number;
    const given = /^given\b/i.test(clean);
    if (given && body?.length === 1 && !body[0]) {
      body.push(clean);
    } else if (marker || given) {
      const id = marker ? 'AC-' + marker[1] : 'GWT-' + (++scenario);
      if (criteria.has(id)) return uncertain('duplicate_criterion', { id });
      body = [marker ? marker[2] : clean];
      criteria.set(id, body);
    } else if (/^AC[- ]?\d/i.test(clean) || /^0\d*[.)]\s/.test(clean)) {
      return uncertain('invalid_criterion');
    } else if (!line || (BULLET.test(line) && !/^(when|then|and|but)\b/i.test(clean))) {
      body = undefined;
    } else {
      body?.push(clean);
    }
  }
  if (!criteria.size) return uncertain('no_numbered_criteria');

  const items = [];
  for (const [id, lines] of criteria) {
    const text = lines.join('\n').trim();
    if (!text) return uncertain('empty_criterion', { id });
    if (/^given\b/i.test(text) && !/^given\s+.+?\bwhen\s+.+?\bthen\s+\S/is.test(text)) {
      return uncertain('incomplete_scenario', { id });
    }
    items.push({ id, text, fingerprint: createHash('sha256').update(text).digest('hex') });
  }
  return { items };
}

// The resolver is the only transport that should expose the live text.
export function inspectIssue(issue) {
  if (!validIdentity(issue)) return uncertain('invalid_issue_identity');
  const { id, key, self } = issue;
  const current = parse(issue.fields?.description);
  if (current.status === 'uncertain') return current;
  const items = current.items.map(({ id, fingerprint }) => ({ id, fingerprint }));
  return {
    baseline: { version: VERSION, issue: { id, key, self }, items },
    criteria: current.items.map(({ id, text }) => ({ id, text })),
  };
}

export function captureBaseline(issue) {
  const current = inspectIssue(issue);
  return current.baseline ? { status: 'baseline_created', baseline: current.baseline } : current;
}

export function baselineError(issue, baseline) {
  if (baseline?.version !== VERSION || !validIdentity(baseline.issue)
      || !Array.isArray(baseline.items) || !baseline.items.length) return 'invalid_baseline';
  const seen = new Set();
  for (const item of baseline.items) {
    if (typeof item?.id !== 'string' || !AC_ID.test(item.id) || seen.has(item.id)
        || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(item.fingerprint)) {
      return 'invalid_baseline';
    }
    seen.add(item.id);
  }
  if (!validIdentity(issue)) return 'invalid_issue_identity';
  if (['id', 'key', 'self'].some(field => issue[field] !== baseline.issue[field])) {
    return 'baseline_issue_mismatch';
  }
}

export function compareBaseline(issue, baseline) {
  const error = baselineError(issue, baseline);
  if (error) return uncertain(error);
  const current = inspectIssue(issue);
  return current.baseline ? diff(current.baseline, baseline) : current;
}

// Both snapshots must already have been validated and bound to the same issue.
export function diff(current, baseline) {
  const previous = new Map(baseline.items.map(item => [item.id, item.fingerprint]));
  const added = [];
  const modified = [];
  const unchanged = [];
  for (const { id, fingerprint } of current.items) {
    if (!previous.has(id)) added.push(id);
    else if (previous.get(id) !== fingerprint) modified.push(id);
    else unchanged.push(id);
    previous.delete(id);
  }
  const removed = [...previous.keys()];
  const driftSeverity = modified.length || removed.length ? 'breaking_change'
    : added.length ? 'minor_addition' : 'none';
  const lines = [
    ...added.map(id => '- [ ] Test ' + id + ' against the new criterion.'),
    ...modified.map(id => '- [ ] Retest ' + id + ' against the revised criterion.'),
    ...removed.map(id => '- [ ] Confirm removal of ' + id + ' with the owner before retiring tests.'),
  ];
  if (!lines.length) lines.push('No criterion text changed. Existing test coverage still needs review.');
  return {
    status: 'compared', added, modified, removed, unchanged, needsRecheck: [...added, ...modified],
    driftSeverity,
    retestChecklistMarkdown: ['### QA retest · ' + current.issue.key, ...lines].join('\n'),
  };
}
