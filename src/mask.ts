// PII masking. Used for every log line and for every LLM prompt.
// Address text is additionally kept away from the LLM altogether (see nlu.ts: mayUseLlm).
import type { Ndr } from './types.ts';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function toAsciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6));
}

/** Pattern-based masking for text whose owner is unknown (logs, errors). */
export function maskText(input: string): string {
  return toAsciiDigits(input)
    .replace(/\btms_[a-z0-9]+/gi, '[KEY]')
    .replace(/\bsk-[\w-]+/g, '[KEY]')
    .replace(/https?:\/\/\S+/g, '[LINK]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)*/g, '[EMAIL]')
    .replace(/(?:\+?91[\s-]?)?[6-9]\d(?:[\s-]?\d){8}(?!\d)/g, '[PHONE]')
    .replace(/(?<!\d)\d{3}\s?\d{3}(?!\d)/g, '[PIN]')
    .replace(/(?<![\d-])\d{5,}(?!\d)/g, '[NUM]');
}

/** Stronger masking for text we know belongs to this customer. */
export function maskForLlm(input: string, ndr: Ndr): string {
  let s = maskText(input);
  const own = [
    ...ndr.customer.name.split(/\s+/).map((w) => [w, '[NAME]'] as const),
    ...`${ndr.address.line1} ${ndr.address.landmark ?? ''}`.split(/[\s,]+/).map((w) => [w, '[ADDR]'] as const),
    [ndr.awb, '[AWB]'] as const,
  ];
  for (const [word, tag] of own) if (word.length > 2) s = s.replace(new RegExp(`(?<![\\p{L}\\p{M}\\d])${esc(word)}(?![\\p{L}\\p{M}\\d])`, 'giu'), tag);
  return s
    .replace(/\b(my name is|i am called|this is|mera naam|naam)\s+[\p{L}\p{M}]+(\s[A-Z]\w+)?/giu, '$1 [NAME]')
    .replace(/(मेरा नाम|என் பெயர்)\s+[\p{L}\p{M}]+/gu, '$1 [NAME]')
    .replace(/\b(near|opposite|opp|behind|beside|next to|landmark)\b[^,.;!?]*/giu, '$1 [ADDR]')
    .replace(/[^,.;!?]*?(\bke (paas|samne|peeche)\b|के (पास|सामने|पीछे)|அருகில்|எதிரில்)/giu, '[ADDR] $1')
    .replace(/\d+[a-z]?[/-]\d+\w*/gi, '[ADDR]');
}

export function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}): void {
  if (process.env.LOG_LEVEL === 'silent') return;
  const safe = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'number' || typeof v === 'boolean' || v == null ? v : maskText(v instanceof Error ? v.message : typeof v === 'string' ? v : JSON.stringify(v))]));
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...safe }));
}
