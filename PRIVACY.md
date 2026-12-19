# ScopeCheck Privacy Policy

Last updated: December 19, 2026

ScopeCheck ("the App") is a native Atlassian Forge application maintained by Foundria, LLC for tracking Jira acceptance-criteria drift across Jira Cloud, Rovo Chat, and Atlassian Remote MCP.

## 1. Data Accessed and Stored

- **Read-only Jira access (`read:jira-work`)**: Every request reads only the target Jira issue description using `api.asUser().requestJira`, strictly respecting the invoking Atlassian user's Jira permissions. ScopeCheck never edits Jira issues, posts comments, or reads other fields.
- **Minimal Forge KVS storage (`storage:app`)**: Stored snapshots live exclusively inside Atlassian-hosted Forge KVS scoped to your Jira installation. Each record retains at most six revisions per issue containing only the Jira issue ID, key, resource URL, criterion IDs, SHA-256 hashes of normalized criteria, UTC capture timestamp, and Forge actor ID when available.
- **No raw criterion prose stored**: ScopeCheck never persists acceptance-criteria body text in Forge KVS. Live criterion text is rendered transiently only inside the authorized Jira issue panel.

## 2. Zero External Data Transmission

- ScopeCheck has **no external backend**, **no external databases**, **no third-party telemetry or analytics**, and makes **no calls to external AI services**.
- All computation runs inside Atlassian Forge.

## 3. Data Retention and Deletion

- At most six revisions per issue are retained in Forge KVS; older revisions are evicted automatically.
- Uninstalling ScopeCheck from your Atlassian site stops all access immediately, and Atlassian Forge manages lifecycle deletion of installation-scoped storage.

## 4. Contact

For privacy or support inquiries, please open an issue on this repository or contact `contact@foundria.dev`.
