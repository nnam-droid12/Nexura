/** UI bridge resolvers. */
import Resolver from '@forge/resolver';
import { latestActivityId } from '../db/activity';
import { ensureSchema } from '../service/schema-guard';
import { registerQuality } from './quality';

const resolver = new Resolver();

resolver.define('activity.since', async () => { await ensureSchema(); return { latest: await latestActivityId() }; });
registerQuality(resolver);

export const handler = resolver.getDefinitions();
