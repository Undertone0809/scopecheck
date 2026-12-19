import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { makeResolver } from '@forge/resolver';
import { makeTools } from './tools.js';
import { uncertain } from './scopecheck.js';

const storage = {
  get: key => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
  // Keep simultaneous read-modify-write captures from silently dropping revisions.
  async withLock(id, append) {
    const key = 'lock:issue:' + id;
    try {
      await kvs.set(key, true, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { unit: 'SECONDS', value: 60 } });
    } catch {
      return uncertain('capture_unavailable');
    }
    try {
      return await append();
    } finally {
      // A failed release leaves a temporary lock. Do not report a committed write as failed.
      await kvs.delete(key).catch(() => {});
    }
  },
};

const tools = makeTools(issueKey =>
  api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=description`), storage);

export const capture = async (payload, context) => JSON.stringify(await tools.capture(payload, context));
export const compare = async payload => JSON.stringify(await tools.compare(payload));
export const history = async payload => JSON.stringify(await tools.history(payload));

export const handler = makeResolver({
  load: ({ context }) => tools.panel(context.extension?.issue?.key),
  save: ({ context, payload }) => tools.capturePanel(
    context.extension?.issue?.key, context.accountId, payload?.reviewToken,
  ),
});
