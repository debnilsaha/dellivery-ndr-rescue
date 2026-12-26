import assert from 'node:assert/strict';
import test from 'node:test';
import { maskForLlm, maskText } from '../src/mask.ts';
import { MockTms } from './mock-tms.ts';

const ndr = new MockTms().addNdr({ awb: 'DLV123456' });
test('masks phones, pincodes, emails, links, keys and order numbers', () => {
  const s = maskText(
    'call +91 91670 21521 or 9167021521, pin 400021, a.b@x.co, https://pay.x/1, tms_abc123, AWB DLV2047100000 and ९१६७०२१५२१',
  );
  for (const leak of ['9167', '91670', '400021', 'a.b@x', 'pay.x', 'tms_abc', '2047100000'])
    assert.ok(!s.includes(leak), `${leak} leaked: ${s}`);
});
test('masks the name and address of this customer before an LLM sees them', () => {
  const s = maskForLlm('Kavya here, my name is Rohan Gupta, I live at 108 Civil Lines near Ganesh temple, 45/2', ndr);
  for (const leak of ['Kavya', 'Rohan', 'Civil', 'Lines', 'Ganesh', '45/2']) assert.ok(!s.includes(leak), `${leak} leaked: ${s}`);
});
test('keeps the words that carry the meaning', () => {
  assert.equal(maskForLlm('maybe thursday if possible', ndr), 'maybe thursday if possible');
});
