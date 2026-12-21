-- Napkin Note — Migration 0001: Schema relacional inicial (PostgreSQL 16+)
-- Princípios de privacidade e integridade:
--   1. Nunca armazenar corpo de recados temporários do Círculo nesta base.
--   2. Nunca armazenar coordenadas GPS, endereços MAC BLE, RSSI ou preferência devocional.
--   3. Separar verificação de contato, identidade e idade 18+ sem reter documento/selfie/nascimento completo.
--   4. Bloqueios residem nesta base (fonte de verdade); falha de cache jamais libera bloqueio.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Contas e identidade interna persistente
CREATE TABLE accounts (
    account_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    region_code         TEXT NOT NULL CHECK (region_code IN ('BR', 'US')),
    status              TEXT NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED', 'BANNED', 'DELETION_PENDING', 'DELETED')),
    contact_hash        TEXT NOT NULL UNIQUE, -- Hash com pepper do e-mail/telefone verificado (nunca texto puro em logs)
    contact_verified_at TIMESTAMPTZ,
    identity_level      TEXT NOT NULL DEFAULT 'NONE' CHECK (identity_level IN ('NONE', 'BASIC_CREDENTIAL', 'VERIFIED_EXTERNAL')),
    age_status          TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (age_status IN ('UNVERIFIED', 'VERIFIED_18_PLUS', 'UNDER_REVIEW', 'INELIGIBLE')),
    age_verified_at     TIMESTAMPTZ,
    age_verification_method TEXT, -- Apenas código do método/evidência mínima, sem documento ou data de nascimento
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at          TIMESTAMPTZ
);

-- 2. Perfis públicos (sem campos de crença, fé, orientação ou biometria)
CREATE TABLE profiles (
    account_id          UUID PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    nickname            TEXT NOT NULL CHECK (char_length(nickname) BETWEEN 2 AND 30),
    avatar_id           TEXT NOT NULL CHECK (avatar_id IN ('nappi', 'notty', 'cacau', 'mel')),
    interests           TEXT[] NOT NULL DEFAULT '{}',
    open_to_dating      BOOLEAN NOT NULL DEFAULT FALSE, -- Só tem efeito se feature flag DATING_MODE_ENABLED=true no servidor
    detail_bio          TEXT CHECK (detail_bio IS NULL OR char_length(detail_bio) <= 140),
    locale              TEXT NOT NULL DEFAULT 'pt-BR' CHECK (locale IN ('pt-BR', 'en-US')),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Fotos de detalhe (quarentena -> aprovação, recodificada, sem EXIF, sem rosto)
CREATE TABLE detail_media (
    media_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    status              TEXT NOT NULL CHECK (status IN ('QUARANTINED', 'APPROVED', 'REJECTED', 'REMOVED')),
    quarantine_key      TEXT,
    approved_key        TEXT,
    alt_text            TEXT NOT NULL CHECK (char_length(alt_text) BETWEEN 5 AND 160),
    exif_stripped       BOOLEAN NOT NULL DEFAULT FALSE,
    rejection_reason    TEXT,
    reviewed_by_actor   UUID,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at         TIMESTAMPTZ,
    removed_at          TIMESTAMPTZ
);
CREATE INDEX idx_detail_media_account_status ON detail_media(account_id, status);

-- 4. Consentimentos versionados (Termos, Privacidade, Diretrizes, Moderação)
CREATE TABLE consents (
    consent_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    document_type       TEXT NOT NULL CHECK (document_type IN ('TERMS', 'PRIVACY', 'COMMUNITY_GUIDELINES', 'MODERATION_NOTICE')),
    document_version    TEXT NOT NULL,
    locale              TEXT NOT NULL CHECK (locale IN ('pt-BR', 'en-US')),
    accepted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at          TIMESTAMPTZ
);
CREATE INDEX idx_consents_account_doc ON consents(account_id, document_type, accepted_at DESC);

-- 5. Sessões do Círculo (sem coordenadas, sem histórico de células; apenas vínculo operacional efêmero)
CREATE TABLE circle_sessions (
    session_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    status              TEXT NOT NULL CHECK (status IN ('ACTIVE', 'PAUSED', 'ENDED', 'EXPIRED')),
    ble_public_key_b64  TEXT NOT NULL,
    started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL,
    ended_at            TIMESTAMPTZ
);
CREATE INDEX idx_circle_sessions_account_status ON circle_sessions(account_id, status);

-- 6. Estado de primeiro contato por dupla (garante 1 primeiro recado até resposta e recusa entre sessões)
CREATE TABLE pair_contact_states (
    pair_key            TEXT PRIMARY KEY, -- menor UUID || ':' || maior UUID
    account_a_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    account_b_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    initiator_account_id UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    status              TEXT NOT NULL CHECK (status IN ('FIRST_NOTE_PENDING_REPLY', 'RECIPROCAL', 'DECLINED')),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (account_a_id < account_b_id)
);

-- 7. Autorizações de envio BLE de uso único (NUNCA armazena corpo de recado)
CREATE TABLE send_authorizations (
    authorization_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id          UUID NOT NULL UNIQUE,
    sender_account_id   UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    recipient_account_id UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    sender_session_id   UUID NOT NULL REFERENCES circle_sessions(session_id) ON DELETE CASCADE,
    recipient_session_id UUID NOT NULL REFERENCES circle_sessions(session_id) ON DELETE CASCADE,
    note_kind           TEXT NOT NULL CHECK (note_kind IN ('FIRST_NOTE', 'REPLY')),
    body_sha256         TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('ISSUED', 'CONSUMED', 'EXPIRED', 'REVOKED')),
    issued_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL,
    consumed_at         TIMESTAMPTZ
);
CREATE INDEX idx_send_auth_sessions ON send_authorizations(sender_session_id, recipient_session_id, status);

-- 8. Recibos de entrega confirmados pelo aparelho (sem recibo de leitura)
CREATE TABLE delivery_receipts (
    receipt_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    authorization_id    UUID NOT NULL UNIQUE REFERENCES send_authorizations(authorization_id) ON DELETE CASCADE,
    message_id          UUID NOT NULL UNIQUE,
    recipient_session_id UUID NOT NULL REFERENCES circle_sessions(session_id) ON DELETE CASCADE,
    delivered_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Convites e Laços duradouros (sem importar histórico temporário do Círculo)
CREATE TABLE bond_invites (
    invite_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pair_key            TEXT NOT NULL,
    inviter_account_id  UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    invitee_account_id  UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    circle_session_id   UUID NOT NULL REFERENCES circle_sessions(session_id) ON DELETE CASCADE,
    status              TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'INVALIDATED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at        TIMESTAMPTZ
);

CREATE TABLE bonds (
    bond_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pair_key            TEXT NOT NULL UNIQUE,
    account_a_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    account_b_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    bond_type           TEXT NOT NULL DEFAULT 'FRIENDSHIP' CHECK (bond_type IN ('FRIENDSHIP', 'DATING')),
    status              TEXT NOT NULL CHECK (status IN ('ACTIVE', 'UNBONDED', 'BLOCKED_TERMINATED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at            TIMESTAMPTZ,
    CHECK (account_a_id < account_b_id)
);

-- 10. Bloqueios bidirecionais (fonte de verdade, silencioso)
CREATE TABLE blocks (
    block_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    blocker_account_id  UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    blocked_account_id  UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removed_at          TIMESTAMPTZ,
    CHECK (blocker_account_id <> blocked_account_id)
);
CREATE UNIQUE INDEX uq_active_block_pair ON blocks(blocker_account_id, blocked_account_id) WHERE removed_at IS NULL;

-- 11. Denúncias e recursos de moderação (acesso restrito e auditado)
CREATE TABLE safety_reports (
    report_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    protocol_code       TEXT NOT NULL UNIQUE,
    reporter_account_id UUID NOT NULL REFERENCES accounts(account_id),
    reported_account_id UUID NOT NULL REFERENCES accounts(account_id),
    severity            TEXT NOT NULL CHECK (severity IN ('IMMINENT_THREAT', 'CHILD_SAFETY', 'NCII', 'HIGH', 'STANDARD')),
    reason_code         TEXT NOT NULL,
    locale              TEXT NOT NULL CHECK (locale IN ('pt-BR', 'en-US')),
    jurisdiction        TEXT NOT NULL,
    selected_evidence_encrypted BYTEA, -- Evidência mínima cifrada por envelope KMS
    legal_hold          BOOLEAN NOT NULL DEFAULT FALSE,
    status              TEXT NOT NULL CHECK (status IN ('OPEN', 'IN_REVIEW', 'RESOLVED', 'ESCALATED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at         TIMESTAMPTZ
);

CREATE TABLE moderation_appeals (
    appeal_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    protocol_code       TEXT NOT NULL UNIQUE,
    account_id          UUID NOT NULL REFERENCES accounts(account_id),
    circle_session_id   UUID REFERENCES circle_sessions(session_id),
    reason_code         TEXT NOT NULL,
    content_excerpt_encrypted BYTEA, -- Apenas se o usuário explicitamente solicitou revisão humana
    status              TEXT NOT NULL CHECK (status IN ('OPEN', 'UPHELD', 'OVERTURNED_NOT_DELIVERED', 'EXPIRED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at          TIMESTAMPTZ
);

-- 12. Solicitações de titulares (LGPD / CCPA / regimes estaduais EUA)
CREATE TABLE data_subject_requests (
    dsar_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          UUID NOT NULL REFERENCES accounts(account_id),
    request_type        TEXT NOT NULL CHECK (request_type IN ('ACCESS', 'PORTABILITY', 'CORRECTION', 'DELETION', 'OBJECTION', 'CONSENT_REVOCATION')),
    jurisdiction        TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('RECEIVED', 'VERIFYING', 'IN_PROGRESS', 'COMPLETED', 'PARTIALLY_RETAINED_LEGAL')),
    due_at              TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at        TIMESTAMPTZ
);

-- 13. Trilha de auditoria append-only (sem corpo de recado, sem segredos)
CREATE TABLE audit_events (
    event_id            BIGSERIAL PRIMARY KEY,
    occurred_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_type          TEXT NOT NULL CHECK (actor_type IN ('USER', 'ADMIN', 'SYSTEM')),
    actor_id            TEXT NOT NULL,
    action              TEXT NOT NULL,
    resource_type       TEXT NOT NULL,
    resource_id         TEXT NOT NULL,
    justification       TEXT,
    metadata_sanitized  JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_hash           TEXT,
    entry_hash          TEXT NOT NULL
);

COMMIT;
