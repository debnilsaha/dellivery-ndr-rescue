// Makes a Supabase database call /api/jobs/tick every two minutes (Supabase: pg_cron + pg_net). Safe to run again.
//   DATABASE_URL=... APP_SECRET=... node deploy/schedule.ts https://your-app.vercel.app
import { config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { jobsToken } from '../src/secrets.ts';

const url = process.argv[2]?.replace(/\/$/, '');
if (!url || !config.databaseUrl || !config.appSecretIsSet) throw new Error('needs a URL, DATABASE_URL and APP_SECRET');

const db = await openDb();
await db.q('CREATE EXTENSION IF NOT EXISTS pg_cron');
await db.q('CREATE EXTENSION IF NOT EXISTS pg_net');
const headers = JSON.stringify({ authorization: `Bearer ${jobsToken()}`, 'content-type': 'application/json' });
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const call = `SELECT net.http_post(url := ${lit(url + '/api/jobs/tick')}, headers := ${lit(headers)}::jsonb, body := '{}'::jsonb, timeout_milliseconds := 20000)`;
await db.q('SELECT cron.schedule($1, $2, $3)', ['ndr-tick', '*/2 * * * *', call]);
await db.q('SELECT cron.schedule($1, $2, $3)', [
  'ndr-cron-log-cleanup',
  '0 3 * * *',
  `DELETE FROM cron.job_run_details WHERE end_time < now() - interval '2 days'`,
]);
console.log(await db.q('SELECT jobname, schedule, active FROM cron.job'));
await db.close();
