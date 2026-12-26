// Every reply button must lead somewhere: tapped in any state, language, weekday and hour, the rules alone understand it.
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { decide } from '../src/agent.ts';
import { checkDate, istDate } from '../src/dates.ts';
import { isUnderstood, understand } from '../src/nlu.ts';
import { describe, quickReplies } from '../src/suggest.ts';
import type { AgentState, BrandConfig, Lang, Ndr } from '../src/types.ts';

const ndr = (reason_code: string) =>
  ({
    awb: 'DLV1',
    brand: 'boAt',
    reason_code,
    payment_mode: 'COD',
    cod_amount: 499,
    customer: { name: 'Kavya Sharma', phone: '9000000000', preferred_language: 'en' },
    address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400021' },
    items: [{ sku: 'S', name: 'Earbuds', qty: 1 }],
  }) as unknown as Ndr;
const brand: BrandConfig = {
  brand: 'boAt',
  tone: 'friendly',
  languages: ['en', 'hi', 'hinglish', 'ta'],
  allowed_actions: ['reattempt', 'address_update', 'prepaid', 'rto', 'voice_call'],
};
const state = (s: Partial<AgentState>): AgentState => ({ stage: 'open', draft: {}, unknowns: 0, bookings: 0, booked: null, ...s });
const LANGS: Lang[] = ['en', 'hinglish', 'hi', 'ta'];
const checkPincode = async () => ({ valid: true, serviceable: true });

test('every button is understood by the rules and moves the conversation on', async () => {
  let tapped = 0;
  for (let day = 0; day < 7; day++)
    for (const hour of [9, 13, 17, 22])
      for (const lang of LANGS) {
        const now = Date.parse(`2026-12-${21 + day}T00:00:00+05:30`) + hour * 3_600_000,
          next = [1, 2].map((o) => istDate(o, now)).find((x) => !checkDate(x, 'evening', now))!;
        const cases: [string, AgentState][] = [
          ['CUSTOMER_NOT_REACHABLE', state({})],
          ['FUTURE_DELIVERY_REQUESTED', state({})],
          ['COD_NOT_READY', state({})],
          ['CUSTOMER_REFUSED', state({})],
          ['CUSTOMER_NOT_REACHABLE', state({ stage: 'want' })],
          ['CUSTOMER_NOT_REACHABLE', state({ stage: 'slot' })],
          ['CUSTOMER_NOT_REACHABLE', state({ stage: 'slot', draft: { date: next } })],
          ['CUSTOMER_NOT_REACHABLE', state({ stage: 'slot', draft: { slot: 'evening' } })],
          ['CUSTOMER_NOT_REACHABLE', state({ stage: 'confirm', draft: { date: next, slot: 'evening' } })],
          ['CUSTOMER_REFUSED', state({ stage: 'confirm', draft: { rto: 'refused' } })],
          ['ADDRESS_ISSUE', state({ awaiting: 'address', asked: { address: 1 } })],
          [
            'ADDRESS_ISSUE',
            state({ stage: 'address', awaiting: 'landmark', draft: { address: { line1: '12, MG Road', pincode: '400021' } } }),
          ],
          ['ADDRESS_ISSUE', state({ stage: 'address', awaiting: 'pincode', draft: { address: { line1: '12, MG Road' } } })],
          ['CUSTOMER_NOT_REACHABLE', state({ stage: 'done', booked: { date: next, slot: 'evening' }, bookings: 1 })],
        ];
        for (const [reason, st] of cases)
          for (const text of quickReplies(st, ndr(reason), brand, lang, now)) {
            const where = `${reason} ${st.stage}/${st.awaiting ?? '-'} [${lang}] "${text}" at ${new Date(now).toISOString()}`;
            const u = understand(text, lang, 'boAt', now, st.awaiting, reason === 'ADDRESS_ISSUE');
            assert.ok(isUnderstood(u, text), where);
            assert.equal(u.lang, lang, where);
            assert.notDeepEqual(describe(u, now), ['not understood'], where);
            const turn = await decide({ ndr: ndr(reason), brand, state: st, u, lang, now, checkPincode });
            assert.ok(!turn.events.some((e) => e.type === 'not_understood') && turn.act !== 'handoff', where);
            const { date, slot } = turn.state.draft;
            if (u.date || u.slot)
              assert.ok(date && slot && turn.state.stage === 'confirm' && !checkDate(date, slot, now), `${where} -> ${turn.replies}`);
            if (u.date) assert.equal(date, u.date, `${where}: offered a day that cannot be booked`);
            tapped++;
          }
      }
  assert.ok(tapped > 2000, String(tapped));
});

test('buttons follow the brand rules, and nobody gets any once a person has the chat', () => {
  const now = Date.parse('2026-12-21T05:00:00Z');
  const only = (a: BrandConfig['allowed_actions']) => ({ ...brand, allowed_actions: a });
  assert.deepEqual(quickReplies(state({}), ndr('COD_NOT_READY'), only(['reattempt']), 'en', now), [
    'Today evening',
    'Tomorrow morning',
    'Tomorrow evening',
  ]);
  assert.deepEqual(quickReplies(state({}), ndr('CUSTOMER_REFUSED'), only(['reattempt']), 'en', now), ['I want it']);
  assert.deepEqual(quickReplies(state({ handed: true }), ndr('CUSTOMER_REFUSED'), brand, 'en', now), []);
});
