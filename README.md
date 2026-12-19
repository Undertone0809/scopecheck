# ScopeCheck · AC Drift Guard

A native Atlassian Forge app for Jira Cloud, Rovo Chat, and Atlassian Remote MCP that gives developers, QA engineers, and coding agents one deterministic answer to **"What changed in the acceptance criteria since kickoff?"**

Capture at kickoff, compare before a PR or QA handoff, and copy a ready-to-use Markdown QA retest checklist. Zero external backend, zero third-party AI calls, zero Jira writes or comment spam, and only two Forge scopes (`read:jira-work` and `storage:app`).

[Demo Video (1m43s, YouTube)](https://youtu.be/gCKpJJKIc5Y) · [Coding Agent Skill (`SKILL.md`, MIT)](SKILL.md) · [Privacy Policy](PRIVACY.md) · [Terms of Service](TERMS.md)

## Three Surfaces, One Deterministic Engine

- **Jira Issue Panel (`jira:issuePanel`, `ScopeCheck · AC Drift Guard`)**: One-click kickoff baseline capture, drift detection (`In Sync`, `minor_addition`, `breaking_change`), per-criterion status (`Added`, `Modified`, `Removed`, `Unchanged`), copyable Markdown QA retest checklist, stale-safe baseline updates, portable `Baseline JSON`, and 6-revision UTC history.
- **Rovo Agent (`rovo:agent`, `ScopeCheck QA Guardian`)**: Native Rovo Chat agent using the exact same Forge actions with strict `GET` vs `UPDATE` action verbs and prompt guardrails (never auto-captures, never edits Jira, never guesses on ambiguous input).
- **Atlassian Remote MCP (`rovo:mcp`, `ScopeCheck`) + MIT `SKILL.md`**: Exposes `capture-ac-baseline`, `compare-ac-baseline`, and `get-ac-history` over Atlassian's OAuth-protected Remote MCP gateway (`https://mcp.atlassian.com/forge/c95f72cb-f8fc-45b8-8073-b6996b8262d9`) for Claude Code, Codex, and Cursor.

## Local Verification

Requires Node 22 or 24 (Forge production runtime is `nodejs24.x`).

```sh
npm ci --ignore-scripts
npm test
npm run demo
npm run typecheck
npm run validate
```

- `npm test` runs `node --test` (23 automated unit and Forge adapter tests covering ADF/plain-text normalization, SHA-256 diffing, portable JSON bypass, KVS per-issue lock isolation, and 403 unauthorized isolation).
- `npm run demo` runs an offline end-to-end simulation covering ADF capture, mid-sprint diff, KVS update, portable JSON replay, and 403 denial.
- `npm run typecheck` checks `src/panel.jsx` against installed `@forge/react` UI Kit types.
- `npm run validate` runs `@forge/manifest` schema validation; `forge lint` (`@forge/cli@16.2.0`) validates the full production manifest including `app.rovo` discovery metadata.

## Self-Hosting / Deploying Your Own Copy

1. Install `@forge/cli` (Node 24, tested on `16.2.0`), sign in with `forge login`, and run `forge register` to bind your own App ARI in `manifest.yml`.
2. Run `forge lint`, `forge deploy -e production`, and `forge install -e production --product jira --site YOUR-SITE.atlassian.net` on a Rovo-enabled development site (`forge site provision`).
3. Open any Jira issue, launch **ScopeCheck · AC Drift Guard** from the issue apps menu, grant app consent, and capture your first baseline.
4. In Rovo Chat, select **ScopeCheck QA Guardian** and click any starter prompt (`Has this issue's scope changed since baseline?`, `Generate a QA retest checklist for this issue.`, or `Show baseline history for this issue.`).
5. To enable external coding agents via Atlassian Remote MCP, a site admin enables tool exposure at `admin.atlassian.com -> Apps -> Sites -> [site] -> Connected apps -> ScopeCheck -> Details -> Tools -> Enable tools`, then connects their MCP client to `https://mcp.atlassian.com/forge/<your-app-uuid>` and completes OAuth for the same site.
6. Copy `SKILL.md` into your agent skill folder (e.g., `.claude/skills/scopecheck/SKILL.md`, `.agents/skills/scopecheck/SKILL.md`, or `.cursor/skills/scopecheck/SKILL.md`).

## Tool Contract

| Action / MCP Tool | Verb | Inputs | Successful Response |
| --- | --- | --- | --- |
| `capture-ac-baseline` | `UPDATE` | `issueKey` | `baseline_created`, UTC `capturedAt`, portable `baseline` |
| `compare-ac-baseline` | `GET` | `issueKey`, optional `baselineJson` | `compared`, `added`, `modified`, `removed`, `unchanged`, `needsRecheck`, `driftSeverity`, `retestChecklistMarkdown` |
| `get-ac-history` | `GET` | `issueKey` | `history`, retained `revisionCount` (up to 6), newest-first UTC timestamps and ID lists |

### Parsing & Fail-Closed Boundaries

- Recognizes explicit labels (`AC-1:`, `AC 2:`, `AC3.`, numbered items), two-column ID/criterion tables, and unlabeled `Given / When / Then` blocks across ADF v1 and plain text.
- Normalizes each criterion body and hashes with SHA-256. Explicit IDs survive reordering without false positives.
- Fails closed to `Uncertain` (disabling baseline updates) on duplicate IDs, empty criteria, nested lists, unsupported ADF nodes, incomplete scenarios, or when all criteria disappear.

### Security & Storage Model

- Every operation reads the Jira issue description through `api.asUser().requestJira` before touching KVS; there is no app-user fallback. Unauthorized users (401/403) receive no history or diff.
- Installation-scoped KVS (`issue:<id>`) stores at most six snapshots containing only issue identity, criterion IDs, SHA-256 digests, UTC timestamps, and Forge actor ID. Raw criterion text is never stored in KVS.
- Capture uses a per-issue fail-if-present KVS lock (60-second TTL) paired with panel stale-review confirmation to prevent silent overwrites between reviewers.

## License

MIT License. See [LICENSE](LICENSE) and [SKILL.md](SKILL.md).
