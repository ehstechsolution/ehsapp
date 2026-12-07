import { AuthUser, ChatMessage, ChatRoom, DirectoryUser, OnlineUserSummary, RoomMember } from '../types/chat';

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'ZLChat');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Erro na requisição (${res.status}).`);
  }

  return (await res.json()) as T;
}

export const chatApi = {
  getMe() {
    return apiRequest<{ user: AuthUser; onlineUsers: OnlineUserSummary[] }>('/api/auth/me');
  },

  logout() {
    return apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getUsers() {
    return apiRequest<{ users: DirectoryUser[] }>('/api/users');
  },

  getRooms() {
    return apiRequest<{ rooms: ChatRoom[] }>('/api/rooms');
  },

  createChannel(payload: { name: string; description: string; isPublic: boolean }) {
    return apiRequest<{ room: ChatRoom }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({
        type: 'channel',
        name: payload.name,
        description: payload.description,
        isPublic: payload.isPublic,
      }),
    });
  },

  createDirectConversation(targetUserId: string) {
    return apiRequest<{ room: ChatRoom }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({
        type: 'direct',
        targetUserId,
      }),
    });
  },

  getRoomMembers(roomId: string) {
    return apiRequest<{ members: RoomMember[] }>(`/api/rooms/${encodeURIComponent(roomId)}/members`);
  },

  joinRoom(roomId: string) {
    return apiRequest<{ joined: boolean }>(`/api/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
    });
  },

  getMessages(roomId: string, before?: string) {
    const query = before ? `?before=${encodeURIComponent(before)}` : '';
    return apiRequest<{ messages: ChatMessage[]; hasMore: boolean }>(
      `/api/rooms/${encodeURIComponent(roomId)}/messages${query}`
    );
  },

  sendMessage(roomId: string, text: string) {
    return apiRequest<{ message: ChatMessage }>(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  editMessage(roomId: string, messageId: string, text: string) {
    return apiRequest<{ message: ChatMessage }>(
      `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ text }),
      }
    );
  },

  deleteMessage(roomId: string, messageId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'DELETE',
      }
    );
  },
};
