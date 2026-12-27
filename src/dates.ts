// Dates are always Indian Standard Time; the server may run anywhere.
import type { Lang, Slot } from './types.ts';

const DAY = 86_400_000;
export const istNow = (now = Date.now()) => new Date(now + 5.5 * 3_600_000); // read with getUTC*()
export const istDate = (offset = 0, now = Date.now()) => new Date(istNow(now).getTime() + offset * DAY).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();
export const dayOffset = (date: string, now = Date.now()) => Math.round((Date.parse(date) - Date.parse(istDate(0, now))) / DAY);

/** Short and long month names in the scripts we read and write ("24 dec", "24 दिस॰", "டிச. 24"). */
export const MONTHS = [
  'jan(?:uary)?|जन(?:वरी)?|ஜன(?:வரி)?',
  'feb(?:ruary)?|फ[़]?र(?:वरी)?|பிப்(?:ரவரி)?',
  'mar(?:ch)?|मार्च|மார்(?:ச்)?',
  'apr(?:il)?|अप्रैल|ஏப்(?:ரல்)?',
  'may|मई|மே',
  'june?|जून|ஜூன்',
  'july?|जुलाई|ஜூலை',
  'aug(?:ust)?|अगस्त|ஆக(?:ஸ்ட்)?',
  'sept?(?:ember)?|सितंबर|செப்(?:டம்பர்)?',
  'oct(?:ober)?|अक्टूबर|அக்(?:டோபர்)?',
  'nov(?:ember)?|नवंबर|நவ(?:ம்பர்)?',
  'dec(?:ember)?|दिस(?:ंबर|म्बर)?|டிச(?:ம்பர்)?',
];

/** Days until the weekday they named. Today's own weekday means next week, unless they also say "today". */
export function daysUntil(dow: number, text: string, now = Date.now()): number {
  const off = (dow - weekday(istDate(0, now)) + 7) % 7;
  return off || (/today|tonight|aaj|आज|இன்று|இன்றே|இன்னை|இன்னிக்|inniki|innaiku|innikku/iu.test(text) ? 0 : 7);
}

/** Last hour (IST) at which a same-day slot can still be promised. Assumption: confirm with courier ops. */
const SAME_DAY_CUTOFF: Record<Slot, number> = { morning: 11, afternoon: 15, evening: 20 };

export type DateProblem = 'sunday' | 'range' | 'past_slot' | null;

export function checkDate(date: string, slot: Slot | undefined, now = Date.now()): DateProblem {
  const off = dayOffset(date, now);
  if (off >= 0 && weekday(date) === 0) return 'sunday';
  if (off < 0 || off > 3) return 'range';
  const hour = istNow(now).getUTCHours();
  if (off === 0 && (slot ? hour >= SAME_DAY_CUTOFF[slot] : hour >= SAME_DAY_CUTOFF.evening)) return 'past_slot';
  return null;
}

/** Nearest bookable date to the one asked for: later first (Sunday -> Monday), otherwise earlier. */
export function nearestDate(date: string, slot: Slot | undefined, now = Date.now()): string {
  const want = Math.max(0, Math.min(3, dayOffset(date, now)));
  for (const off of [want, want + 1, want - 1, want + 2, want - 2, want + 3, want - 3]) {
    if (off >= 0 && off <= 3 && !checkDate(istDate(off, now), slot, now)) return istDate(off, now);
  }
  return istDate(1, now);
}

const locale: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN-u-nu-latn', ta: 'ta-IN-u-nu-latn' };
const relative: Record<Lang, string[]> = {
  en: ['today', 'tomorrow', 'the day after tomorrow'],
  hinglish: ['aaj', 'kal', 'parso'],
  hi: ['आज', 'कल', 'परसों'],
  ta: ['இன்று', 'நாளை', 'நாளை மறுநாள்'],
};
export function showDate(date: string, lang: Lang, now = Date.now()): string {
  const abs = new Intl.DateTimeFormat(locale[lang], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(date + 'T00:00:00Z'),
  );
  const rel = relative[lang][dayOffset(date, now)];
  return rel ? `${rel} (${abs})` : abs;
}
