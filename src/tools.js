import { createHash } from 'node:crypto';
import {
  ISSUE_KEY, baselineError, compareBaseline, diff, inspectIssue, uncertain, validIdentity,
} from './scopecheck.js';

const LIMIT = 6;
function readFailure(httpStatus) {
  if (httpStatus === 401 || httpStatus === 403) {
    return uncertain('jira_read_not_authorized', { httpStatus });
  }
  return uncertain('jira_read_failed', Number.isInteger(httpStatus) ? { httpStatus } : {});
}

function historyOf(revisions) {
  return revisions.map(({ baseline, capturedAt }) => ({
    capturedAt, criterionCount: baseline.items.length,
    criterionIds: baseline.items.map(({ id }) => id),
  }));
}

function reviewToken(current, latest) {
  const signature = ({ issue, items }) =>
    [issue.id, issue.key, issue.self, items.map(({ id, fingerprint }) => [id, fingerprint])];
  const data = [signature(current.baseline), latest && signature(latest.baseline),
    latest?.capturedAt, latest?.capturedByAccountId];
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function panelView(current, revisions) {
  const latest = revisions[0];
  const comparison = latest ? diff(current.baseline, latest.baseline) : { status: 'no_baseline' };
  return {
    ...comparison, criteria: current.criteria, history: historyOf(revisions),
    baseline: latest?.baseline, reviewToken: reviewToken(current, latest),
  };
}

export function makeTools(requestIssue, storage, now = () => new Date().toISOString()) {
  // This is the only gateway to storage, including history and panel refreshes.
  async function authorized(issueKey, operation) {
    if (typeof issueKey !== 'string' || !ISSUE_KEY.test(issueKey.trim())) {
      return uncertain('invalid_issue_key');
    }
    const key = issueKey.trim().toUpperCase();
    let issue;
    try {
      const response = await requestIssue(key);
      if (!response.ok) return readFailure(response.status);
      issue = await response.json();
    } catch (error) {
      return readFailure(error?.status);
    }
    if (!validIdentity(issue) || issue.key !== key) return uncertain('invalid_issue_identity');
    try {
      return await operation(issue);
    } catch {
      return uncertain('storage_failed');
    }
  }

  async function withHistory(issue, operation) {
    const records = await storage.get('issue:' + issue.id);
    if (records === undefined) return operation([]);
    if (!Array.isArray(records) || records.length > LIMIT) return uncertain('invalid_history');
    for (const entry of records) {
      const error = baselineError(issue, entry?.baseline);
      if (error) return uncertain(error);
      if (typeof entry.capturedAt !== 'string' || !Number.isFinite(Date.parse(entry.capturedAt))) {
        return uncertain('invalid_history');
      }
    }
    return operation(records);
  }

  function save(issue, accountId, panelRequest) {
    const current = inspectIssue(issue);
    if (!current.baseline) return current;
    const result = { status: 'baseline_created', baseline: current.baseline };
    if (!storage && !panelRequest) return result; // Standalone portable capture.
    const append = () => withHistory(issue, async records => {
      if (panelRequest && panelRequest.reviewToken !== reviewToken(current, records[0])) {
        return uncertain('stale_review');
      }
      const entry = {
        baseline: current.baseline, capturedAt: now(),
        capturedByAccountId: typeof accountId === 'string' ? accountId : null,
      };
      const next = [entry, ...records.slice(0, LIMIT - 1)];
      if (Buffer.byteLength(JSON.stringify(next)) > 240 * 1024) return uncertain('history_too_large');
      await storage.set('issue:' + issue.id, next);
      return panelRequest ? panelView(current, next) : { ...result, capturedAt: entry.capturedAt };
    });
    return storage.withLock ? storage.withLock(issue.id, append) : append();
  }

  return {
    capture: (payload, context) => authorized(payload?.issueKey,
      issue => save(issue, context?.accountId ?? context?.principal?.accountId)),
    async compare(payload) {
      const { issueKey, baselineJson } = payload ?? {};
      if (baselineJson !== undefined && typeof baselineJson !== 'string') return uncertain('invalid_baseline');
      if (baselineJson?.trim()) {
        let baseline;
        try {
          baseline = JSON.parse(baselineJson);
        } catch {
          return uncertain('invalid_baseline');
        }
        return authorized(issueKey, issue => compareBaseline(issue, baseline));
      }
      return authorized(issueKey, issue => {
        const current = inspectIssue(issue);
        if (!current.baseline) return current;
        if (!storage) return uncertain('no_baseline');
        return withHistory(issue, ([latest]) => latest
          ? diff(current.baseline, latest.baseline) : uncertain('no_baseline'));
      });
    },
    history: payload => authorized(payload?.issueKey, issue => withHistory(issue, records => ({
      status: 'history', revisionCount: records.length, history: historyOf(records),
    }))),
    panel: issueKey => authorized(issueKey, issue => {
      const current = inspectIssue(issue);
      if (!current.baseline) return current;
      return withHistory(issue, records => panelView(current, records));
    }),
    capturePanel: (issueKey, accountId, reviewToken) =>
      authorized(issueKey, issue => save(issue, accountId, { reviewToken })),
  };
}
