// Always the first import of a test: config.ts reads the environment as soon as anything loads it.
process.env.LOG_LEVEL = 'silent';
process.env.TMS_RATE_PER_MIN = '0'; // no limit, otherwise the tests would wait for the next minute
