# ZL Chat Security Specification (Phase 0)

## 1. Data Invariants
1. Private PII (`/users/{userId}`) is strictly readable and writable only by `request.auth.uid == userId`; directory queries read only `/userProfiles/{userId}` (`isPublic == true`), which contains no email, phone, or address fields.
2. Every room (`/rooms/{roomId}`) has an immutable `ownerId` equal to `request.auth.uid` on creation.
3. Access to private/direct room metadata, member lists, and messages (`/rooms/{roomId}/messages/{messageId}`) requires membership in `/rooms/{roomId}/members/{request.auth.uid}` unless `room.isPublic == true`.
4. Every message must reference an existing parent room via `roomId`, have an immutable `senderId == request.auth.uid`, enforce `text.size() >= 1 && text.size() <= 2000`, and use server-validated `request.time` timestamps.
5. No client-supplied extra/ghost keys are permitted (`keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated read on `/rooms/geral/messages`**: Anonymous caller attempts `list` on messages -> `PERMISSION_DENIED`.
2. **PII scrape on `/users/victim_uid`**: Authenticated attacker attempts `get` or `list` on another user's `/users/{userId}` -> `PERMISSION_DENIED`.
3. **Shadow/Ghost Field Injection on `/rooms/{roomId}`**: Authenticated user creates a room with `{ ..., isAdmin: true }` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Message Create**: Authenticated user creates a message in `/rooms/geral/messages/m1` with `senderId: "other_uid"` -> `PERMISSION_DENIED`.
5. **Private Room Snooping**: Authenticated non-member attempts `get` or `list` on `/rooms/private_1/messages` -> `PERMISSION_DENIED`.
6. **Unauthorized Force-Join**: Authenticated non-owner attempts to create `/rooms/private_1/members/attacker_uid` -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Authenticated user creates a message with `createdAt` set to a past client timestamp instead of `request.time` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Authenticated user attempts to create `/rooms/` with a 500-character ID or invalid characters (`room/../admin`) -> `PERMISSION_DENIED`.
9. **Payload Exhaustion (Denial of Wallet)**: Authenticated user sends a message with `text.size() == 5000` -> `PERMISSION_DENIED`.
10. **Immutable Field Tampering**: Room member attempts to update `/rooms/geral` changing `ownerId` or `type` -> `PERMISSION_DENIED`.
11. **Editing Another User's Message**: Authenticated user attempts `update` on a message where `existing().senderId != request.auth.uid` -> `PERMISSION_DENIED`.
12. **Unverified Email Write**: Authenticated token with `email_verified == false` attempts to write a message -> `PERMISSION_DENIED`.
