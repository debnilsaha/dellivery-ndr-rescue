// Tokens derived from APP_SECRET, so there is only one secret to set.
import { createHmac } from 'node:crypto';
import { config } from './config.ts';

const derive = (name: string) => createHmac('sha256', config.appSecret).update(name).digest('hex');
export const webhookToken = config.webhookToken || derive('webhook').slice(0, 24);
export const jobsToken = () => derive('jobs');
