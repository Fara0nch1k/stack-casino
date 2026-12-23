import { io, type Socket } from 'socket.io-client';
import { getTelegramInitData, getToken } from './api';

let socket: Socket | null = null;

export function connectSocket(): Socket {
  if (socket) {
    socket.disconnect();
  }
  socket = io({
    autoConnect: true,
    auth: {
      token: getToken() ?? undefined,
      initData: getTelegramInitData() || undefined,
    },
    transports: ['websocket', 'polling'],
  });
  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
