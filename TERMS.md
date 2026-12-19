# ScopeCheck Terms of Service

Last updated: December 19, 2026

By installing or using ScopeCheck ("the App"), you agree to the following terms:

1. **Purpose and Scope**: ScopeCheck compares normalized Jira acceptance criteria against saved SHA-256 baseline fingerprints to assist developers, QA engineers, and coding agents in spotting mid-sprint scope changes. ScopeCheck does not execute automated tests or replace human QA sign-off.
2. **Permissions and Access**: The App operates solely within Atlassian Forge using the `read:jira-work` and `storage:app` permissions and executes Jira reads as the invoking user (`api.asUser()`). Any authorized reader of an issue may capture or update that issue's shared rolling baseline.
3. **Portable Snapshots**: Exported `Baseline JSON` files are unsigned, user-provided artifacts. You are responsible for handling exported snapshots in accordance with your organization's internal data policies.
4. **Open-Source License & Warranty**: ScopeCheck and its companion `SKILL.md` are provided "AS IS" under the MIT License without warranty of any kind, express or implied. Foundria, LLC is not liable for indirect, incidental, or consequential damages arising from use of the App.
5. **Contact**: Support requests may be filed via this repository's Issues tracker or sent to `contact@foundria.dev`.
