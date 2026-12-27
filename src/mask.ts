// PII masking. Used for every log line and for every LLM prompt.
// The LLM never sees an address: while one is discussed it only gets the words on the list of everyday words.
import type { Ndr } from './types.ts';
import { everyday, WHEN } from './words.ts';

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
  for (const [word, tag] of own)
    if (word.length > 2) s = s.replace(new RegExp(`(?<![\\p{L}\\p{M}\\d])${esc(word)}(?![\\p{L}\\p{M}\\d])`, 'giu'), tag);
  return s
    .replace(/\b(my name is|i am called|this is|mera naam|naam)\s+[\p{L}\p{M}]+(\s[A-Z]\w+)?/giu, '$1 [NAME]')
    .replace(/(मेरा नाम|என் பெயர்)\s+[\p{L}\p{M}]+/gu, '$1 [NAME]')
    .replace(/\b(near|opposite|opp|behind|beside|next to|landmark)\b[^,.;!?]*/giu, onlyEveryday)
    .replace(/[^,.;!?]*?(\bke (paas|samne|peeche)\b|के (पास|सामने|पीछे)|அருகில்|எதிரில்)/giu, onlyEveryday)
    .replace(/\d+[a-z]?[/-]\d+\w*/gi, '[ADDR]');
}

/** Beside "near" there may be a place: "SBI ke paas" becomes "[X] ke paas", but "kal doctor ke paas jana hai" may be read. */
const onlyEveryday = (part: string) =>
  part
    .replace(/\[[A-Z]+\]|[\p{L}\p{M}\p{N}]+(?:['’]\p{L}+)*/gu, (w) =>
      w.startsWith('[') ||
      /^(?:near|opposite|opp|behind|beside|next|to|landmark|ke|paas|samne|peeche|के|पास|सामने|पीछे|அருகில்|எதிரில்)$/iu.test(w)
        ? w
        : (everyday(w) ?? '[X]'),
    )
    .replace(/\[X\](?:[\s/&#-]*\[X\])+/g, '[X]');

/** While an address is discussed: only listed everyday words, times and dates pass. All else becomes [X], whatever it is. */
export function everydayOnly(input: string, name = ''): string {
  const own = name.toLowerCase().split(/\s+/); // "Joy" is an everyday word, but not when it is the customer's name
  const text = maskText(input),
    word = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}]+)*/uy,
    tag = /\[[A-Z]+\]/uy;
  const read = (re: RegExp, at: number) => {
    re.lastIndex = at;
    return re.exec(text)?.[0];
  };
  let out = '';
  for (let at = 0; at < text.length; ) {
    const keep = read(tag, at) ?? WHEN.map((re) => read(re, at)).find(Boolean),
      w = keep ? undefined : read(word, at);
    out += keep ?? (w ? ((own.includes(w.toLowerCase()) ? undefined : everyday(w)) ?? '[X]') : text[at]);
    at += (keep ?? w ?? ' ').length;
  }
  return out.replace(/\[X\](?:[\s,./&#-]*\[X\])+/g, '[X]');
}

export function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}): void {
  if (process.env.LOG_LEVEL === 'silent') return;
  const safe = Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [
      k,
      typeof v === 'number' || typeof v === 'boolean' || v == null
        ? v
        : maskText(v instanceof Error ? v.message : typeof v === 'string' ? v : JSON.stringify(v)),
    ]),
  );
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...safe }));
}
