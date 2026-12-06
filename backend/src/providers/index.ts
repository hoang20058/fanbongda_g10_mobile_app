import { config } from '../config.js';
import { ApiFootballProvider } from './apiFootball.js';
import { ReplayProvider } from './replay/replayProvider.js';
import { FootballProvider } from './types.js';

let provider: FootballProvider | null = null;

export function getProvider(): FootballProvider {
  if (!provider) provider = config.dataMode === 'api-football' ? new ApiFootballProvider() : new ReplayProvider();
  return provider;
}

/** Dùng trong test để thay nguồn dữ liệu. */
export function setProvider(p: FootballProvider) {
  provider = p;
}

export function dataModeLabel() {
  return config.dataMode === 'replay' ? 'Dữ liệu mô phỏng — chế độ phát lại' : 'API-Football';
}
