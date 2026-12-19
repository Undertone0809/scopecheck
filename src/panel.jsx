import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Label, Lozenge, SectionMessage, Spinner,
  Stack, Text, TextArea,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const guidance = {
  jira_read_not_authorized: 'Check Jira access and app consent, then retry.',
  jira_read_failed: 'Check that this issue is available, then retry.',
  no_numbered_criteria: 'Start each criterion on a new line, for example “AC-1: Export CSV”.',
  unsupported_description: 'Use simple text blocks or a two-column ID and criterion table.',
  duplicate_criterion: 'Give each criterion a unique number, then refresh.',
  empty_criterion: 'Add the missing criterion text, then refresh.',
  incomplete_scenario: 'Include Given, When and Then in one scenario block.',
  stale_review: 'The issue or shared baseline changed. Refresh and review it before saving.',
  capture_unavailable: 'Another capture may be running. Refresh before retrying.',
  storage_failed: 'Refresh to check the last saved revision before retrying.',
  history_too_large: 'This snapshot exceeds the storage limit. Reduce the number of criteria.',
};

/** @returns {["default" | "success" | "removed" | "moved", string, string]} */
function summary(view) {
  if (!view.baseline) return ['default', 'No Baseline', 'Capture the agreed scope before implementation.'];
  if (view.driftSeverity === 'none') return ['success', 'In Sync (' + view.criteria.length + ' ACs)',
    'All criteria match the saved baseline. Test results still need review.'];
  const { added, modified, removed } = view;
  return [
    view.driftSeverity === 'breaking_change' ? 'removed' : 'moved',
    `Drift Detected (+${added.length} / ~${modified.length} / -${removed.length})`,
    view.driftSeverity === 'breaking_change'
      ? 'Breaking change · Review the affected tests before updating the baseline.'
      : 'Minor addition · Add coverage for the new criteria.',
  ];
}

const tones = { Added: 'new', Modified: 'moved', Removed: 'removed', Unchanged: 'success' };
function Criteria({ view }) {
  const rows = [...view.criteria, ...(view.removed ?? []).map(id => ({ id, text: null }))];
  return <DynamicTable label="Acceptance criteria" rowsPerPage={8}
    head={{ cells: ['ID', 'Current criterion', 'Change', 'QA action'].map(content => ({ key: content, content })) }}
    rows={rows.map(({ id, text }) => {
      const change = !view.baseline ? 'Current' : !text ? 'Removed'
        : view.added.includes(id) ? 'Added' : view.modified.includes(id) ? 'Modified' : 'Unchanged';
      const action = !text ? 'Confirm removal' : view.needsRecheck?.includes(id) ? 'Retest Needed' : '—';
      return { key: id, cells: [
        { content: <Text weight="bold">{id}</Text> },
        { content: <Text>{text ?? 'No longer in Jira'}</Text> },
        { content: <Lozenge appearance={tones[change] ?? 'default'}>{change}</Lozenge> },
        { content: <Text>{action}</Text> },
      ] };
    })} />;
}

function CopyField({ id, label, value }) {
  return <Stack space="space.050">
    <Label labelFor={id}>{label} · Select all and copy</Label>
    <TextArea id={id} name={id} isReadOnly isMonospaced value={value}
      minimumRows={Math.min(7, value.split('\n').length + 1)} maxHeight="15rem" />
  </Stack>;
}

function formatUtc(iso) {
  if (typeof iso !== 'string') return '';
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]} UTC` : iso;
}

function History({ entries }) {
  return <Stack space="space.100">
    <Heading size="small">Baseline history · {entries.length} of 6 retained</Heading>
    {entries.map(({ capturedAt, criterionCount, criterionIds }, index) =>
      <Stack key={index} space="space.025">
        <Text weight="medium">{index === 0 ? 'Latest · ' : ''}{formatUtc(capturedAt)} · {criterionCount} ACs</Text>
        <Text color="color.text.subtle">{criterionIds.join(' · ')}</Text>
      </Stack>)}
  </Stack>;
}

function Panel() {
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(true);
  const [detail, setDetail] = useState('');
  async function request(save = false) {
    setBusy(true);
    setDetail('');
    try {
      setView(await invoke(save ? 'save' : 'load', save ? { reviewToken: view.reviewToken } : {}));
    } catch {
      setView({ status: 'uncertain', reason: 'connection_failed' });
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { request(); }, []);

  if (busy) return <Inline space="space.100"><Spinner size="small" /><Text>Checking Jira scope…</Text></Inline>;
  if (view.status === 'uncertain') return <Stack space="space.150">
    <SectionMessage appearance="warning" title={`Uncertain (${view.reason.replaceAll('_', ' ')})`}>
      <Text>{view.id ? view.id + ' · ' : ''}{guidance[view.reason] ?? 'Check the issue and refresh. No comparison is available.'}</Text>
    </SectionMessage>
    <Inline><Button onClick={() => request()}>Refresh</Button></Inline>
  </Stack>;

  const [tone, title, message] = summary(view);
  const toggle = name => setDetail(detail === name ? '' : name);
  return <Stack space="space.200">
    <Box backgroundColor="color.background.neutral" padding="space.150">
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Lozenge isBold appearance={tone} maxWidth="100%">{title}</Lozenge>
          <Button appearance="subtle" onClick={() => request()}>Refresh</Button>
        </Inline>
        <Text>{message}</Text>
        {view.baseline && <Text color="color.text.subtle">Baseline · {formatUtc(view.history[0].capturedAt)}</Text>}
      </Stack>
    </Box>
    <Criteria view={view} />
    {view.driftSeverity && view.driftSeverity !== 'none' &&
      <CopyField id="retest" label="Markdown retest checklist" value={view.retestChecklistMarkdown} />}
    <Inline shouldWrap space="space.100" rowSpace="space.100">
      <Button appearance="primary" onClick={() => view.baseline ? toggle('confirm') : request(true)}>
        {view.baseline ? 'Update Baseline' : 'Capture Baseline'}
      </Button>
      {view.baseline && <Button isSelected={detail === 'history'} onClick={() => toggle('history')}>View History</Button>}
      {view.baseline && <Button isSelected={detail === 'json'} onClick={() => toggle('json')}>Baseline JSON</Button>}
    </Inline>
    {detail === 'confirm' && <SectionMessage appearance="warning" title="Update the shared baseline?">
      <Stack space="space.100">
        <Text>This makes the current criteria the reference for everyone. Copy any pending checklist first.</Text>
        <Inline space="space.100">
          <Button appearance="primary" onClick={() => request(true)}>Confirm update</Button>
          <Button onClick={() => setDetail('')}>Cancel</Button>
        </Inline>
      </Stack>
    </SectionMessage>}
    {detail === 'history' && <History entries={view.history} />}
    {detail === 'json' && <CopyField id="portable" label="Portable baseline JSON" value={JSON.stringify(view.baseline, null, 2)} />}
    <Text color="color.text.subtle">Shared with issue readers · Only fingerprints and metadata are saved. Jira stays read-only.</Text>
  </Stack>;
}

ForgeReconciler.render(<Panel />);
