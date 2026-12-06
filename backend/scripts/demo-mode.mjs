const requested = process.argv[2];
const archive = requested === 'archive';
const mode = archive ? 'api-football' : requested;
if (!['replay', 'api-football', 'pitchapi'].includes(mode)) {
  console.error('Chọn chế độ: npm run demo:real, npm run demo:legacy, npm run demo:archive hoặc npm run demo:mock');
  process.exit(1);
}

// Ghi đè trong tiến trình này; không sửa file cấu hình hay shell đang mở.
process.env.DATA_MODE = mode;
process.env.DOTENV_CONFIG_OVERRIDE = 'false';
process.env.FAN_ARCHIVE_DEMO = archive ? '1' : '0';
if (archive) {
  process.env.FAN_ARCHIVE_TIME = process.argv[3] ?? '22:00';
  process.env.FAN_ARCHIVE_SPEED = process.argv[4] ?? '30';
}

if (mode === 'replay') {
  // Giữ demo cập nhật nhanh dù cấu hình dữ liệu thật dùng chu kỳ dài hơn.
  process.env.POLL_LIVE_SECONDS = '3';
  process.env.POLL_SCHEDULE_SECONDS = '30';
  process.env.NEWS_POLL_SECONDS = '30';
}

if (archive) {
  console.log(`[demo] Đồng hồ mùa cũ: ${process.env.FAN_ARCHIVE_TIME} ICT, ×${process.env.FAN_ARCHIVE_SPEED}`);
} else if (mode === 'replay') {
  console.log('[demo] Dữ liệu mô phỏng dành cho kiểm thử');
} else if (mode === 'pitchapi') {
  console.log('[demo] PitchAPI · dự phòng Soccer Data');
} else {
  console.log('[demo] API-Football (nguồn cũ)');
}

await import('../src/index.ts');
