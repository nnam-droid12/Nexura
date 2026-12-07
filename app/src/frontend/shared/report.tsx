/** The living 8D report in Confluence: publish it once, Nexura keeps it current. */
import React, { useEffect, useState } from 'react';
import { Button, Heading, Inline, Link, SectionMessage, Stack, Text } from '@forge/react';
import { call } from './ui';

interface Ref { url: string; title: string; at: string; spaceKey: string }

export function ReportCard({ issueKey }: { issueKey: string }) {
  const [ref, setRef] = useState<Ref | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void call<{ ref: Ref | null }>('report.get', { issueKey }).then((r) => setRef(r.ref)).catch(() => setRef(null)); }, [issueKey]);
  const publish = async () => {
    setBusy(true); setErr(null);
    try { setRef((await call<{ ref: Ref }>('report.publish', { issueKey })).ref); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  if (ref === undefined) return null;
  return (
    <Stack space="space.075">
      <Heading as="h4">8D report in Confluence</Heading>
      {ref ? (
        <Text><Link href={ref.url} openNewTab>{ref.title}</Link> · kept up to date by Nexura (last {ref.at.slice(0, 16).replace('T', ' ')} UTC)</Text>
      ) : (
        <Text>Publish the 8D as a Confluence page. Nexura rewrites it whenever the escape changes, so the customer-ready report is never out of date.</Text>
      )}
      <Inline><Button isDisabled={busy} onClick={() => void publish()}>{ref ? 'Update the page now' : 'Publish the 8D report'}</Button></Inline>
      {err && <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage>}
    </Stack>
  );
}
