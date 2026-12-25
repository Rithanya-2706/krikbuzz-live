const env = process.env;
const production = env.NODE_ENV === 'production';
if (production && !env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');

module.exports = {
  port: Number(env.PORT || 3000),
  databaseUrl: env.DATABASE_URL || 'postgres://kb:kb@localhost:5432/kb',
  redisUrl: env.REDIS_URL || '',
  jwtSecret: env.JWT_SECRET || 'dev-only-secret',
  adminEmail: (env.ADMIN_EMAIL || '').toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || '',
  ballMs: Math.min(Number(env.BALL_MS || 2500), 3000),
  idlePauseMs: Number(env.IDLE_PAUSE_MS ?? 600000), // 0 = never pause
  llm: {
    key: env.LLM_API_KEY || '',
    baseUrl: env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    // tried in order, so one model's rate limit falls through to the next
    models: (env.LLM_MODELS || 'openai/gpt-oss-20b,openai/gpt-oss-120b,qwen/qwen3.8-27b').split(','),
  },
};
