// Phải được import ĐẦU TIÊN trong mỗi file test (trước config.ts).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://fan:fan@localhost:5432/fanthethao_test';
process.env.DISABLE_SCHEDULERS = '1';
process.env.LOG_SILENT = '1';
process.env.REDIS_URL = '';
process.env.DATA_MODE = 'replay';
process.env.LLM_API_KEY = '';
process.env.FIREBASE_SERVICE_ACCOUNT = '';
