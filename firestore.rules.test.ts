/**
 * Security rules verification suite specification for ZL Chat ("Dirty Dozen" Payloads).
 * Validates that every adversarial payload violates the Eight Pillars and is rejected by firestore.rules.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: AdversarialCase[] = [
  {
    id: 1,
    name: 'Unauthenticated message list',
    collectionPath: '/rooms/geral/messages',
    operation: 'list',
    auth: null,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user PII read',
    collectionPath: '/users/victim_uid',
    operation: 'get',
    auth: { uid: 'attacker_uid', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow field injection on room create',
    collectionPath: '/rooms/room_shadow',
    operation: 'create',
    auth: { uid: 'attacker_uid', email_verified: true },
    payload: {
      id: 'room_shadow',
      name: 'Shadow',
      description: '',
      type: 'channel',
      isPublic: true,
      ownerId: 'attacker_uid',
      lastMessageText: '',
      lastMessageAuthor: '',
      isAdmin: true,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Sender identity spoofing on message create',
    collectionPath: '/rooms/geral/messages/msg_spoof',
    operation: 'create',
    auth: { uid: 'attacker_uid', email_verified: true },
    payload: {
      id: 'msg_spoof',
      roomId: 'geral',
      senderId: 'victim_uid',
      senderName: 'Victim',
      senderPhoto: '',
      text: 'Spoofed message',
      edited: false,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Private room message list by non-member',
    collectionPath: '/rooms/private_room_1/messages',
    operation: 'list',
    auth: { uid: 'outsider_uid', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Self-joining a private room without owner approval',
    collectionPath: '/rooms/private_room_1/members/outsider_uid',
    operation: 'create',
    auth: { uid: 'outsider_uid', email_verified: true },
    payload: {
      userId: 'outsider_uid',
      roomId: 'private_room_1',
      displayName: 'Outsider',
      photoURL: '',
      role: 'member',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Client-forged timestamp on message create',
    collectionPath: '/rooms/geral/messages/msg_time',
    operation: 'create',
    auth: { uid: 'user_1', email_verified: true },
    payload: {
      id: 'msg_time',
      roomId: 'geral',
      senderId: 'user_1',
      senderName: 'User 1',
      senderPhoto: '',
      text: 'Backdated message',
      edited: false,
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Oversized / invalid document ID poisoning',
    collectionPath: `/rooms/${'a'.repeat(200)}`,
    operation: 'create',
    auth: { uid: 'user_1', email_verified: true },
    payload: { id: 'a'.repeat(200), name: 'Bad ID' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized message text (> 2000 chars)',
    collectionPath: '/rooms/geral/messages/msg_big',
    operation: 'create',
    auth: { uid: 'user_1', email_verified: true },
    payload: {
      id: 'msg_big',
      roomId: 'geral',
      senderId: 'user_1',
      senderName: 'User 1',
      senderPhoto: '',
      text: 'x'.repeat(2001),
      edited: false,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable ownerId overwrite on room update',
    collectionPath: '/rooms/geral',
    operation: 'update',
    auth: { uid: 'user_1', email_verified: true },
    payload: { ownerId: 'user_1' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Editing another user message',
    collectionPath: '/rooms/geral/messages/msg_other',
    operation: 'update',
    auth: { uid: 'attacker_uid', email_verified: true },
    payload: { text: 'Hacked', edited: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unverified email write attempt',
    collectionPath: '/rooms/geral/messages/msg_unverified',
    operation: 'create',
    auth: { uid: 'user_unverified', email_verified: false },
    payload: {
      id: 'msg_unverified',
      roomId: 'geral',
      senderId: 'user_unverified',
      senderName: 'Unverified',
      senderPhoto: '',
      text: 'Hello',
      edited: false,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
];
