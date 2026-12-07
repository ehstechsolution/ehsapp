export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}

export interface DirectoryUser {
  uid: string;
  displayName: string;
  photoURL: string;
  online: boolean;
}

export interface ChatRoom {
  id: string;
  name: string;
  description: string;
  type: 'channel' | 'direct';
  isPublic: boolean;
  ownerId: string;
  lastMessageText: string;
  lastMessageAuthor: string;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
  peerPhoto?: string;
  peerId?: string;
}

export interface RoomMember {
  userId: string;
  roomId: string;
  displayName: string;
  photoURL: string;
  role: 'owner' | 'member';
  joinedAt: string;
  online?: boolean;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderPhoto: string;
  text: string;
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OnlineUserSummary {
  uid: string;
  displayName: string;
  photoURL: string;
}

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
