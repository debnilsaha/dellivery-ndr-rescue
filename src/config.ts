// All runtime configuration comes from the environment (see .env.example).
import { randomBytes } from 'node:crypto';

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return process.env[name] && Number.isFinite(v) ? v : fallback;
};
const flag = (name: string, fallback = false) =>
  process.env[name] === undefined ? fallback : ['1', 'true', 'yes', 'on'].includes(process.env[name]!.toLowerCase());

type Provider = 'openai' | 'anthropic' | 'compatible' | 'none';
const llmProvider = (process.env.LLM_PROVIDER ||
  (process.env.OPENAI_API_KEY
    ? 'openai'
    : process.env.ANTHROPIC_API_KEY
      ? 'anthropic'
      : process.env.LLM_BASE_URL
        ? 'compatible'
        : 'none')) as Provider;

export const config = {
  port: num('PORT', 3000),
  publicUrl: (
    process.env.PUBLIC_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`) ||
    ''
  ).replace(/\/$/, ''),
  databaseUrl: process.env.DATABASE_URL || '',
  databaseCa: (process.env.DATABASE_CA || '').replace(/\\n/g, '\n'), // PEM, when the server uses its own certificate authority
  dataDir: process.env.DATA_DIR || '.data/pg',
  // Signs sessions and encrypts TMS keys at rest. Random per boot if unset (logs everyone out on restart).
  appSecret: process.env.APP_SECRET || randomBytes(32).toString('hex'),
  appSecretIsSet: Boolean(process.env.APP_SECRET),
  opsUser: process.env.OPS_USER || 'ops',
  opsPassword: process.env.OPS_PASSWORD || '',

  tmsBaseUrl: (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
  tmsApiKey: process.env.TMS_API_KEY || '',
  tmsRatePerMin: num('TMS_RATE_PER_MIN', 28), // documented limit is 30; keep a margin. 0 = no limit
  tmsTimeoutMs: num('TMS_TIMEOUT_MS', 8000),
  tmsMaxAttempts: num('TMS_MAX_ATTEMPTS', 6),
  tmsPatienceMs: num('TMS_PATIENCE_MS', 45_000), // errors may cost a customer's turn this much time, then the outbox takes over
  webhookToken: process.env.WEBHOOK_TOKEN || '',

  evalHooks: flag('EVAL_HOOKS'),
  background: flag('BACKGROUND_JOBS', true),
  // Serverless hosts stop the process between requests, so timers do not run: a scheduler calls /api/jobs/tick instead.
  externalJobs: flag('EXTERNAL_JOBS', Boolean(process.env.VERCEL)),
  pollIntervalMs: num('POLL_INTERVAL_MS', 60_000),
  fullSyncEveryMin: num('FULL_SYNC_EVERY_MIN', 180),
  autoContactMaxAgeMin: num('AUTO_CONTACT_MAX_AGE_MIN', 60),
  reminderAfterMin: num('REMINDER_AFTER_MIN', 60),
  handoffAfterMin: num('HANDOFF_AFTER_MIN', 60),
  demoSeed: num('DEMO_SEED', 0),
  demoPerDay: num('DEMO_PER_DAY', 0),
  demoLogin: flag('DEMO_LOGIN'), // the console opens without a password: for a public demo with sandbox data only
  brandResetMin: num('BRAND_RESET_MIN', 0), // rules changed in the console expire, so that one visitor cannot break the demo for the next

  llmProvider,
  llmModel: process.env.LLM_MODEL || { anthropic: 'claude-opus-5-6', openai: 'gpt-6-luna', compatible: '', none: '' }[llmProvider],
  llmBaseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  llmApiKey: process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || '',
  llmTimeoutMs: num('LLM_TIMEOUT_MS', 12_000),
  llmEffort: process.env.LLM_EFFORT || 'low', // how long an OpenAI model may think
  llmDailyInr: num('LLM_DAILY_INR', 50), // spent within 24 hours: the rules work alone. Protects the key of a public demo
  // USD per million tokens, for the cost metric. Defaults match the default model of each provider.
  llmUsdPerMIn: num('LLM_USD_PER_M_INPUT', llmProvider === 'anthropic' ? 4 : llmProvider === 'openai' ? 0.1 : 0),
  llmUsdPerMOut: num('LLM_USD_PER_M_OUTPUT', llmProvider === 'anthropic' ? 20 : llmProvider === 'openai' ? 0.5 : 0),
  usdInr: num('USD_INR', 90),
  // Assumption: charge every outbound message at a utility-template rate of Rs 0.145 + 18% GST.
  messageCostInr: num('MESSAGE_COST_INR', 0.171),
};
