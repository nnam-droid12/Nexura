import React, { useState } from 'react';
import ForgeReconciler, { Button, ButtonGroup, CodeBlock, Heading, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const [issueKey, setIssueKey] = useState('');

  const run = async (which) => {
    setBusy(true);
    try {
      setOut(await invoke('run', { which, issueKey: issueKey || undefined }));
    } catch (e) {
      setOut({ error: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading as="h2">Nexura probe</Heading>
      <Text>Throwaway Phase-1 spike runner. Results also go to `forge logs`.</Text>
      <Textfield placeholder="Issue key for graph traversal, e.g. KAN-1" onChange={(e) => setIssueKey(e.target.value)} />
      <ButtonGroup>
        <Button isDisabled={busy} onClick={() => run('twg')}>Teamwork Graph</Button>
        <Button isDisabled={busy} onClick={() => run('llm')}>LLM extraction</Button>
        <Button isDisabled={busy} onClick={() => run('sql')}>Forge SQL</Button>
      </ButtonGroup>
      {busy && <Text>Running…</Text>}
      {out && <CodeBlock language="json" text={JSON.stringify(out, null, 2)} />}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
