/** The badge next to "Nexura Quality" on a ticket: the most urgent customer clock. */
import { formatDuration, nextClock } from '@nexura/core';
import { currentAnalysis } from './escape';

const lozenge = (label: string, type: string) => ({ label: 'Nexura Quality', status: { type: 'lozenge', value: { label, type } } });

export async function contextStatus(payload: { extension?: { issue?: { key?: string } } }) {
  const key = payload?.extension?.issue?.key;
  const cur = key ? await currentAnalysis(key) : null;
  if (!cur) return lozenge('none', 'default');
  if (!cur.analysis.escape) return lozenge('needs info', 'new');
  const c = nextClock(cur.analysis.clocks);
  if (!c) return lozenge('done', 'success');
  if (c.state === 'overdue') return lozenge('overdue', 'removed');
  return lozenge(`${c.discipline} in ${formatDuration(c.remainingMs)}`, c.state === 'due_soon' ? 'moved' : 'inprogress');
}
