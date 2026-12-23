// All runtime configuration comes from the environment (see .env.example).
import { randomBytes } from 'node:crypto';

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return process.env[name] && Number.isFinite(v) ? v : fallback;
};
const flag = (name: string, fallback = false) =>
  process.env[name] === undefined ? fallback : ['1', 'true', 'yes', 'on'].includes(process.env[name]!.toLowerCase());

export const config = {
  port: num('PORT', 3000),
  publicUrl: (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''),
  databaseUrl: process.env.DATABASE_URL || '',
  dataDir: process.env.DATA_DIR || '.data/pg',
  // Signs sessions and encrypts TMS keys at rest. Random per boot if unset (logs everyone out on restart).
  appSecret: process.env.APP_SECRET || randomBytes(32).toString('hex'),
  appSecretIsSet: Boolean(process.env.APP_SECRET),
  opsUser: process.env.OPS_USER || 'ops',
  opsPassword: process.env.OPS_PASSWORD || '',

  tmsBaseUrl: (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
  tmsApiKey: process.env.TMS_API_KEY || '',
  tmsRatePerMin: num('TMS_RATE_PER_MIN', 28), // documented limit is 30; keep a margin
  tmsTimeoutMs: num('TMS_TIMEOUT_MS', 8000),
  tmsMaxAttempts: num('TMS_MAX_ATTEMPTS', 6),
  webhookToken: process.env.WEBHOOK_TOKEN || '',

  evalHooks: flag('EVAL_HOOKS'),
  background: flag('BACKGROUND_JOBS', true),
  pollIntervalMs: num('POLL_INTERVAL_MS', 60_000),
  fullSyncEveryMin: num('FULL_SYNC_EVERY_MIN', 180),
  autoContactMaxAgeMin: num('AUTO_CONTACT_MAX_AGE_MIN', 60),
  reminderAfterMin: num('REMINDER_AFTER_MIN', 60),
  handoffAfterMin: num('HANDOFF_AFTER_MIN', 60),
  demoSeed: num('DEMO_SEED', 0),

  llmProvider: process.env.LLM_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.LLM_BASE_URL ? 'openai' : 'none'),
  llmModel: process.env.LLM_MODEL || 'claude-opus-5-6',
  llmBaseUrl: (process.env.LLM_BASE_URL || '').replace(/\/$/, ''),
  llmApiKey: process.env.LLM_API_KEY || '',
  llmTimeoutMs: num('LLM_TIMEOUT_MS', 12_000),
  llmUsdPerMIn: num('LLM_USD_PER_M_INPUT', 4),
  llmUsdPerMOut: num('LLM_USD_PER_M_OUTPUT', 20),
  usdInr: num('USD_INR', 90),
  // Assumption: charge every outbound message at a utility-template rate of Rs 0.145 + 18% GST.
  messageCostInr: num('MESSAGE_COST_INR', 0.171),
};
