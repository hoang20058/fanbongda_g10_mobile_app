import { config } from '../config.js';
import { BsdProvider } from './bsdProvider.js';
import { ReplayProvider } from './replay/replayProvider.js';
import { FootballProvider } from './types.js';

let provider: FootballProvider | null = null;

export function getProvider(): FootballProvider {
  if (!provider) {
    switch (config.dataMode) {
      case 'bsd': provider = new BsdProvider(); break;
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
  return config.dataMode === 'replay' ? 'Dữ liệu mô phỏng — chế độ phát lại' : 'Bzzoiro Sports Data · dự phòng PitchAPI';
}
