// The list of everyday words (config/everyday-words.txt). It separates talk from address text, for two readers:
// the address parser (address.ts), and the LLM, which sees nothing but these words while an address is discussed (mask.ts).
import { readFileSync } from 'node:fs';
import { MONTHS } from './dates.ts';

const lines = (url: URL) =>
  readFileSync(url, 'utf8')
    .normalize('NFC')
    .split('\n')
    .map((l) => l.trim());
const whole = new Set<string>(),
  starts: string[] = [],
  tanglish: string[] = [];
let target: 'whole' | 'starts' = 'whole',
  section = '';
for (const line of lines(new URL('../config/everyday-words.txt', import.meta.url))) {
  if (line === '[word beginnings]') target = 'starts';
  else if (line.startsWith('#')) section = line;
  else if (line && !line.startsWith('['))
    for (const w of line.split(/\s+/)) {
      if (target === 'whole') whole.add(w);
      else starts.push(w);
      if (/Tanglish/.test(section) && w.length > 3) tanglish.push(w);
    }
}

/** What we recognise of a word: the word itself, or its listed beginning ("naalaikku" -> "naalai"). Undefined: not an everyday word. */
export function everyday(word: string): string | undefined {
  const w = word.toLowerCase().replace(/[’‘]/g, "'");
  if (whole.has(w)) return w;
  let best: string | undefined;
  for (const s of starts) if (w.startsWith(s) && s.length > (best?.length ?? (s.length < 3 ? w.length - 1 : 0))) best = s;
  return best;
}

/** Tamil in Latin letters: begins like a listed Tamil word and is no English or Hinglish word. */
export const isTanglish = (word: string) => !whole.has(word) && tanglish.some((s) => word.startsWith(s));

/** Every spelling of a city or state -> its first spelling. */
export const PLACES = new Map(
  lines(new URL('../config/places.txt', import.meta.url))
    .filter((l) => l && !l.startsWith('#'))
    .flatMap((l) => {
      const names = l.split(/,\s*/);
      return names.map((n) => [n.toLowerCase(), names[0]!] as const);
    }),
);

const MONTH = `(?:${MONTHS.join('|')})[.॰]?`;
const CLOCK = '\\d{1,2}(?:[:.]\\d{2})?';
/** Numbers that are a time or a date, so never a house number. */
export const WHEN = [
  '(?:1[0-2]|[1-9])\\s*(?:(?:-|–|to|se|से|and|aur|और)\\s*\\d{1,2}\\s*)?(?:ke (?:beech|bich|aas ?-?paas|baad|pehle|kareeb|karib)|के (?:बीच|आस ?-?पास|बाद|पहले|करीब|क़रीब)|tak|तक)', // "5 se 8 ke beech"
  '\\d{1,2}\\s*(?:-|–|to|se|से|and|aur|और)\\s*\\d{1,2}\\s*(?:ke beech|ke bich|ke andar|tak|के बीच|तक)', // "5 se 8 ke beech"
  `\\d{1,2}:\\d{2}(?:\\s*(?:-|–|to|se|से)\\s*\\d{1,2}(?::\\d{2})?)?(?:\\s*(?:am|pm))?`,
  `(?:${CLOCK}\\s*(?:-|–|to|se|से|and|or|mudhal|முதல்)?\\s*)?${CLOCK}\\s*(?:am|pm|a\\.m\\.?|p\\.m\\.?|baje|bje|o'?clock|बजे|mani(?:kk?u)?|மணி[\\p{L}\\p{M}]*)`,
  `\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH}(?:\\s+20\\d\\d)?`,
  `${MONTH}\\s*\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*20\\d\\d)?`,
  '\\d{1,2}\\s*(?:tarikh|tareekh|तारीख|तारीख़|(?:ஆம் |ம் )?தேதி[\\p{L}\\p{M}]*|days?|din|दिन|நாள்[\\p{L}\\p{M}]*)',
].map((s) => new RegExp(`(?:${s})(?![\\p{L}\\p{M}\\p{N}])`, 'iuy'));
