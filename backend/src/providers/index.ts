import { config } from '../config.js';
import { ApiFootballProvider } from './apiFootball.js';
import { PitchApiProvider } from './pitchApi.js';
import { ReplayProvider } from './replay/replayProvider.js';
import { FootballProvider } from './types.js';

let provider: FootballProvider | null = null;

export function getProvider(): FootballProvider {
  if (!provider) {
    switch (config.dataMode) {
      case 'pitchapi': provider = new PitchApiProvider(); break;
      case 'api-football': provider = new ApiFootballProvider(); break;
      default: provider = new ReplayProvider();
    }
  }
  return provider;
}

/** Dùng trong test để thay nguồn dữ liệu. */
export function setProvider(p: FootballProvider) {
  provider = p;
}

export function dataModeLabel() {
  if (config.dataMode === 'pitchapi') return 'PitchAPI · dự phòng Soccer Data';
  return config.dataMode === 'replay' ? 'Dữ liệu mô phỏng — chế độ phát lại' : 'API-Football';
}
