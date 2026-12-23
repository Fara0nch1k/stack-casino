import { io, type Socket } from 'socket.io-client';
import { getTelegramInitData, getToken } from './api';
import { connectSupabaseSocket, disconnectSupabaseSocket, isSupabaseMode, supabaseSocketShim } from './supabaseBackend';

type SocketLike = Pick<Socket, 'on' | 'off' | 'emit'>;

let socket: Socket | null = null;

export function connectSocket(): SocketLike {
  if (isSupabaseMode) {
    return connectSupabaseSocket() as unknown as SocketLike;
  }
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

export function getSocket(): SocketLike | null {
  if (isSupabaseMode) return supabaseSocketShim as unknown as SocketLike;
  return socket;
}

export function disconnectSocket(): void {
  if (isSupabaseMode) {
    disconnectSupabaseSocket();
    return;
  }
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
