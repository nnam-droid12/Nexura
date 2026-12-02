/** Jira workflow validators (Forge lambda validators). */
import { validate8DTransition } from './service/eightd';

/** Nexura 8D closure gate: a quality escape may not move to a done status until containment is confirmed and the 8D is complete. */
export async function gate8d(args: { issue?: { key?: string }; transition?: { to?: { id?: string } } }) {
  try {
    return await validate8DTransition(args);
  } catch (e) {
    // Never block a transition because Nexura itself failed.
    console.warn(`[nexura] 8D gate error: ${e instanceof Error ? e.message : String(e)}`);
    return { result: true };
  }
}
