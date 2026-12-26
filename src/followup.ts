// What happens when a customer stays silent: one reminder, then one voice call if their chat is open, then the desk.
// A pure function of the conversation, so the scheduler and the open chat page always agree on what comes next.
import { config } from './config.ts';
import { istDate, istNow } from './dates.ts';
import type { Row } from './db.ts';

export interface Step {
  step: 'reminder' | 'call' | 'call_over' | 'desk';
  at: number;
}

const MINUTE = 60_000;
export const PAGE_OPEN_MS = 45_000; // the chat page reports every 15 s while it is open
const pace = (fast: boolean) =>
  fast // "Try it" with a silent customer: seconds instead of hours
    ? { reminder: 20_000, next: 20_000, ring: 25_000 }
    : { reminder: config.reminderAfterMin * MINUTE, next: config.handoffAfterMin * MINUTE, ring: MINUTE };

/** Nobody wants a reminder or a call at night: between 21:00 and 8:00 it waits until 8:00. */
export function awake(at: number): number {
  const hour = istNow(at).getUTCHours();
  return hour >= 8 && hour < 21 ? at : Date.parse(`${istDate(hour >= 21 ? 1 : 0, at)}T08:00:00+05:30`);
}

export function nextStep(c: Row, voiceAllowed: boolean): Step | null {
  const p = pace(c.fast),
    polite = c.fast ? (at: number) => at : awake;
  if (c.call_state === 'ringing') return { step: 'call_over', at: +c.called_at + p.ring };
  if (c.call_state === 'live') return { step: 'call_over', at: +c.seen_at + 2 * PAGE_OPEN_MS }; // they closed the page without hanging up
  if (c.status !== 'active' || c.opted_out || !c.last_out_at || +c.last_in_at > +c.last_out_at) return null;
  if (!c.reminded_at) return { step: 'reminder', at: polite(+c.last_out_at + p.reminder) };
  if (!c.called_at && voiceAllowed) return { step: 'call', at: polite(+c.last_out_at + p.next) };
  return { step: 'desk', at: c.called_at > c.last_out_at ? +c.called_at + p.ring : +c.last_out_at + p.next };
}
