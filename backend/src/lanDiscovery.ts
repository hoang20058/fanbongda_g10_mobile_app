import { createSocket } from 'node:dgram';
import { log } from './util/log.js';

const DISCOVERY_PORT = 30303;
export const BACKEND_ID = 'fanthethao-v1';
const REQUEST = /^FANTHETHAO_DISCOVER_V1 ([0-9a-f]{32})$/;

/** Trả lời yêu cầu tìm backend trong LAN, chỉ công bố cổng HTTP. */
export function startLanDiscovery(httpPort: number): () => void {
  const socket = createSocket('udp4');
  const stop = () => {
    try {
      socket.close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_SOCKET_DGRAM_NOT_RUNNING') throw error;
    }
  };
  socket.on('error', (error) => {
    log.warn('lan', `Không mở được tìm kiếm LAN qua UDP ${DISCOVERY_PORT}: ${error.message}`);
    stop();
  });
  socket.on('message', (message, remote) => {
    const match = REQUEST.exec(message.toString('utf8'));
    if (!match) return;
    socket.send(`FANTHETHAO_BACKEND_V1 ${match[1]} ${httpPort}`, remote.port, remote.address, () => {});
  });
  socket.bind(DISCOVERY_PORT, '0.0.0.0', () => {
    log.info('lan', `Tự tìm backend qua UDP ${DISCOVERY_PORT}`);
  });
  return stop;
}
