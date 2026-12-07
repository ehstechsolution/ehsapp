import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatMessage, ChatRoom, OnlineUserSummary, WsConnectionStatus } from '../types/chat';

export type WsIncomingEvent =
  | { type: 'connected'; onlineUsers: OnlineUserSummary[] }
  | { type: 'presence:global'; onlineUsers: OnlineUserSummary[] }
  | { type: 'presence:room'; roomId: string; onlineUsers: OnlineUserSummary[] }
  | { type: 'typing:update'; roomId: string; userId: string; displayName: string; isTyping: boolean }
  | { type: 'message:created'; message: ChatMessage }
  | { type: 'message:updated'; message: ChatMessage }
  | { type: 'message:deleted'; roomId: string; messageId: string }
  | { type: 'room:created'; room: ChatRoom }
  | { type: 'room:updated'; roomId: string; lastMessageText: string; lastMessageAuthor: string; lastMessageAt: string }
  | { type: 'pong' }
  | { type: 'error'; message: string };

interface UseWebSocketOptions {
  enabled: boolean;
  activeRoomId: string | null;
  onEvent: (event: WsIncomingEvent) => void;
}

export function useWebSocket({ enabled, activeRoomId, onEvent }: UseWebSocketOptions) {
  const [status, setStatus] = useState<WsConnectionStatus>('disconnected');
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  const activeRoomRef = useRef(activeRoomId);

  onEventRef.current = onEvent;
  activeRoomRef.current = activeRoomId;

  const sendFrame = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus('disconnected');
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    function connect() {
      if (disposed) return;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setStatus('connected');
        if (activeRoomRef.current) {
          ws.send(JSON.stringify({ type: 'room:subscribe', roomId: activeRoomRef.current }));
        }
        heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as WsIncomingEvent;
          onEventRef.current(parsed);
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        wsRef.current = null;
        if (disposed) {
          setStatus('disconnected');
          return;
        }
        attempt += 1;
        setStatus('reconnecting');
        const delay = Math.min(1000 * Math.pow(1.6, attempt), 10000);
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // Error leads to onclose reconnect flow
      };
    }

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [enabled]);

  useEffect(() => {
    if (status === 'connected' && activeRoomId) {
      sendFrame({ type: 'room:subscribe', roomId: activeRoomId });
    }
  }, [activeRoomId, status, sendFrame]);

  const emitTyping = useCallback(
    (roomId: string, isTyping: boolean) => {
      sendFrame({
        type: isTyping ? 'typing:start' : 'typing:stop',
        roomId,
      });
    },
    [sendFrame]
  );

  return { status, emitTyping };
}
