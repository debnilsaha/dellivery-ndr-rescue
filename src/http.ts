// Small helpers shared by the HTTP modules: reading input, rate limits, sessions.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';
import { log } from './mask.ts';
import { type Service, UserError } from './service.ts';

/** What every route needs. main() is the pilot's own TMS account, or an error while it is still connecting. */
export interface App {
  svc: Service;
  main: () => Promise<string>;
}

export const text = (v: unknown, name: string, max = 2000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new UserError(400, `"${name}" must be a non-empty string`);
  return v.slice(0, max);
};
export const param = (req: Request, name: string) => String(req.params[name]);
export const optional = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
export const maskPhone = (p: string) => p.replace(/^(\d{2})\d+(\d{2})$/, '$1••••••$2');

/** Work that goes on after the response. A serverless host is asked to stay awake until it is finished. */
export const later = (name: string, job: () => Promise<unknown>) =>
  waitUntil(job().catch((e) => log('warn', `${name}_failed`, { error: e })));

/** At most `max` requests a minute per address, counted per server instance. */
export function perMinute(max: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now(),
      key = String(req.ip),
      recent = (hits.get(key) ?? []).filter((t) => t > now - 60_000);
    if (recent.length >= max) return void res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
    if (hits.size > 5000) hits.clear();
    hits.set(key, [...recent, now]);
    next();
  };
}

const sha = (s: string) => createHash('sha256').update(s).digest();
export const same = (a: string, b: string): boolean => timingSafeEqual(sha(a), sha(b)); // takes equally long for every wrong guess

// The session is a signed cookie: "user.expiry.signature". Nothing to store, nothing to look up.
const SESSION_MS = 12 * 3_600_000;
const sign = (s: string) => createHmac('sha256', config.appSecret).update(s).digest('base64url');
export function openSession(req: Request, res: Response, user: string): void {
  const body = `${Buffer.from(user).toString('base64url')}.${Date.now() + SESSION_MS}`;
  // SameSite=Strict also protects the desk's POST routes from cross-site requests.
  res.cookie('ops', `${body}.${sign(body)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_MS });
}
export function sessionUser(req: Request): string | null {
  const [user, exp, sig] = (/(?:^|; )ops=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '').split('.');
  if (!user || !exp || !sig || Number(exp) < Date.now() || !same(sig, sign(`${user}.${exp}`))) return null;
  return Buffer.from(user, 'base64url').toString();
}
