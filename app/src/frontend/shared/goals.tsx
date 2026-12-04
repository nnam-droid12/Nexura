/** Company goals this complaint puts at risk, from the Teamwork Graph (read as the viewing user). */
import React, { useEffect, useState } from 'react';
import { Heading, Inline, Link, Lozenge, Spinner, Stack, Text } from '@forge/react';
import { call } from './ui';
import type { GoalContext } from '../../service/goals';

export function GoalsAtRisk({ issueKey, site }: { issueKey: string; site?: string | null }) {
  const [g, setG] = useState<GoalContext | null | undefined>(undefined);
  useEffect(() => { void call<GoalContext>('escape.goals', { issueKey }).then(setG).catch(() => setG(null)); }, [issueKey]);
  const href = (key: string) => (site ? `${site}/browse/${key}` : `/browse/${key}`);

  if (g === undefined) return <Spinner size="small" label="Reading company goals" />;
  if (!g || (!g.goals.length && !g.people.length)) return null;
  return (
    <Stack space="space.075">
      <Heading as="h4">Company goals at risk</Heading>
      {g.goals.map((x) => (
        <Stack key={x.id} space="space.050">
          <Inline space="space.075" alignBlock="center" shouldWrap>
            <Lozenge appearance="removed">At risk</Lozenge>
            {x.url ? <Link href={x.url} openNewTab>{x.name}</Link> : <Text>{x.name}</Text>}
          </Inline>
          {x.related.length > 0 && (
            <Inline space="space.075" alignBlock="center" shouldWrap>
              <Text size="small">Also on this goal:</Text>
              {x.related.slice(0, 8).map((r) => (
                <Inline key={r.key} space="space.050" alignBlock="center">
                  <Link href={href(r.key)} openNewTab>{r.key}</Link>
                  <Lozenge appearance={r.done ? 'success' : r.isEscape ? 'removed' : 'default'}>{r.isEscape ? `escape, ${r.status}` : r.status}</Lozenge>
                </Inline>
              ))}
            </Inline>
          )}
        </Stack>
      ))}
      {g.people.length > 0 && <Text size="small">On the linked tasks: {g.people.map((p) => p.name).join(', ')}</Text>}
      <Text size="small">From the Atlassian Teamwork Graph, as you can see it.</Text>
    </Stack>
  );
}
