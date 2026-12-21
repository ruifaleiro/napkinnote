export type Locale = 'pt-BR' | 'en-US';
export type AvatarId = 'nappi' | 'notty' | 'cacau' | 'mel';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'BANNED' | 'DELETION_PENDING' | 'DELETED';
export type AgeStatus = 'UNVERIFIED' | 'VERIFIED_18_PLUS' | 'UNDER_REVIEW' | 'INELIGIBLE';
export type NoteKind = 'FIRST_NOTE' | 'REPLY';
export type SharedIntent = 'FRIENDSHIP' | 'FRIENDSHIP_AND_DATING';
export type SessionStatus = 'ACTIVE' | 'PAUSED' | 'ENDED' | 'EXPIRED';

export interface AccountRecord {
  accountId: string;
  regionCode: 'BR' | 'US';
  status: AccountStatus;
  contactVerified: boolean;
  identityLevel: 'NONE' | 'BASIC_CREDENTIAL' | 'VERIFIED_EXTERNAL';
  ageStatus: AgeStatus;
  consentVersion: string | null;
  nickname: string;
  avatarId: AvatarId;
  interests: string[];
  openToDating: boolean;
  locale: Locale;
  hasApprovedDetailPhoto: boolean;
}

export interface CircleSessionRecord {
  sessionId: string;
  accountId: string;
  status: SessionStatus;
  blePublicKeyBase64: string;
  startedAtMs: number;
  expiresAtMs: number;
  endedAtMs: number | null;
}

export interface EphemeralPresenceEntry {
  sessionId: string;
  accountId: string;
  approximateCellId: string;
  rotatingBleToken: string;
  previousBleToken: string | null;
  tokenRotatesAtMs: number;
  heartbeatExpiresAtMs: number;
  sessionExpiresAtMs: number;
  foreground: boolean;
}

export type PairContactStatus = 'FIRST_NOTE_PENDING_REPLY' | 'RECIPROCAL' | 'DECLINED';

export interface PairContactState {
  pairKey: string;
  accountAId: string;
  accountBId: string;
  initiatorAccountId: string;
  status: PairContactStatus;
  updatedAtMs: number;
}

export type SendAuthorizationStatus = 'ISSUED' | 'CONSUMED' | 'EXPIRED' | 'REVOKED';

export interface SendAuthorizationRecord {
  authorizationId: string;
  messageId: string;
  senderAccountId: string;
  recipientAccountId: string;
  senderSessionId: string;
  recipientSessionId: string;
  noteKind: NoteKind;
  bodySha256: string;
  status: SendAuthorizationStatus;
  issuedAtMs: number;
  expiresAtMs: number;
  consumedAtMs: number | null;
}

export interface DeliveryReceiptRecord {
  receiptId: string;
  authorizationId: string;
  messageId: string;
  recipientSessionId: string;
  deliveredAtMs: number;
}

export interface BondInviteRecord {
  inviteId: string;
  pairKey: string;
  inviterAccountId: string;
  inviteeAccountId: string;
  circleSessionId: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'INVALIDATED';
  createdAtMs: number;
}

export interface AppConfig {
  region: string;
  circleSessionTtlMs: number;
  presenceHeartbeatTtlMs: number;
  presenceStaleToleranceMs: number;
  tokenRotationIntervalMs: number;
  sendTokenTtlMs: number;
  noteMaxGraphemes: number;
  datingModeEnabled: boolean;
  requireAgeVerification18Plus: boolean;
  requiredConsentVersion: string;
  minCellOccupancyForPrivacy: number;
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  region: 'BR-SP',
  circleSessionTtlMs: 30 * 60 * 1000,
  presenceHeartbeatTtlMs: 90 * 1000,
  presenceStaleToleranceMs: 30 * 1000,
  tokenRotationIntervalMs: 5 * 60 * 1000,
  sendTokenTtlMs: 60 * 1000,
  noteMaxGraphemes: 180,
  datingModeEnabled: false,
  requireAgeVerification18Plus: true,
  requiredConsentVersion: '2026-12-v1',
  minCellOccupancyForPrivacy: 1,
};

export function makePairKey(accountId1: string, accountId2: string): string {
  return accountId1 < accountId2 ? `${accountId1}:${accountId2}` : `${accountId2}:${accountId1}`;
}

export class DomainError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
