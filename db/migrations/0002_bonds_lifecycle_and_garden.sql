-- Napkin Note — Migration 0002: 3 Tipos de Laços (Casual, Amizade, Romance 1:1),
-- Limite de 3 Candidatos a Laço de Romance e Gamificação "Regar a Plantinha".
-- Padrão expand-and-contract (retrocompatível com 0001_initial_schema.sql).

BEGIN;

-- 1. Expandir tipos e ciclo de renovação da tabela bonds
ALTER TABLE bonds DROP CONSTRAINT IF EXISTS bonds_bond_type_check;
ALTER TABLE bonds
    ADD CONSTRAINT bonds_bond_type_check
    CHECK (bond_type IN ('CASUAL', 'FRIENDSHIP', 'ROMANCE'));

ALTER TABLE bonds
    ADD COLUMN IF NOT EXISTS romance_stage TEXT CHECK (romance_stage IS NULL OR romance_stage IN ('DATING', 'ENGAGED', 'MARRIED')),
    ADD COLUMN IF NOT EXISTS lifecycle_step TEXT NOT NULL DEFAULT 'FRIENDSHIP_30D'
        CHECK (lifecycle_step IN (
            'CASUAL_INITIAL_7D',
            'CASUAL_RENEWAL_7D',
            'CASUAL_RENEWAL_15D_1',
            'CASUAL_RENEWAL_15D_2',
            'CASUAL_RENEWAL_15D_3',
            'FRIENDSHIP_30D',
            'ROMANCE_30D'
        )),
    ADD COLUMN IF NOT EXISTS casual_15d_renewals SMALLINT NOT NULL DEFAULT 0 CHECK (casual_15d_renewals BETWEEN 0 AND 3),
    ADD COLUMN IF NOT EXISTS renewal_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_celebrated_at TIMESTAMPTZ;

-- 2. Garantia transacional no banco de EXCLUSIVIDADE 1:1 de Laço de Romance por conta
-- Impede condição de corrida criando 2 Laços de Romance simultâneos para o mesmo usuário.
CREATE TABLE active_romance_exclusivity (
    account_id          UUID PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    bond_id             UUID NOT NULL REFERENCES bonds(bond_id) ON DELETE CASCADE,
    partner_account_id  UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    established_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (account_id <> partner_account_id)
);

-- 3. Candidatos a Laço de Romance (Flerte ativo apenas em Laços Casuais; limite 3 por conta validado em transação)
CREATE TABLE romance_flirt_candidates (
    flirt_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bond_id             UUID NOT NULL UNIQUE REFERENCES bonds(bond_id) ON DELETE CASCADE,
    account_a_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    account_b_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    account_a_flirting  BOOLEAN NOT NULL DEFAULT FALSE,
    account_b_flirting  BOOLEAN NOT NULL DEFAULT FALSE,
    status              TEXT NOT NULL CHECK (status IN ('ACTIVE', 'PROMOTED_TO_ROMANCE', 'ENDED')),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (account_a_id < account_b_id)
);
CREATE INDEX idx_flirt_account_a ON romance_flirt_candidates(account_a_id) WHERE status = 'ACTIVE';
CREATE INDEX idx_flirt_account_b ON romance_flirt_candidates(account_b_id) WHERE status = 'ACTIVE';

-- 4. Gamificação saudável: "Plantinha do Relacionamento" (privada por laço + pontos pessoais de cultivo)
CREATE TABLE bond_garden_states (
    bond_id             UUID PRIMARY KEY REFERENCES bonds(bond_id) ON DELETE CASCADE,
    cultivation_points  INTEGER NOT NULL DEFAULT 0 CHECK (cultivation_points >= 0),
    vitality_score      SMALLINT NOT NULL DEFAULT 60 CHECK (vitality_score BETWEEN 0 AND 100),
    plant_stage         TEXT NOT NULL DEFAULT 'SEMENTE' CHECK (plant_stage IN ('SEMENTE', 'BROTO', 'FLOR', 'FRUTO')),
    last_interaction_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_sender_id      UUID REFERENCES accounts(account_id),
    daily_waterings_date DATE,
    daily_waterings_count SMALLINT NOT NULL DEFAULT 0,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE account_care_progress (
    account_id          UUID PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    total_care_points   INTEGER NOT NULL DEFAULT 0 CHECK (total_care_points >= 0),
    positive_reactions_received INTEGER NOT NULL DEFAULT 0 CHECK (positive_reactions_received >= 0),
    bonds_strengthened  INTEGER NOT NULL DEFAULT 0 CHECK (bonds_strengthened >= 0),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reações positivas privadas do destinatário em recadinhos de Laço (sem curtidas públicas)
CREATE TABLE bond_message_reactions (
    reaction_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bond_id             UUID NOT NULL REFERENCES bonds(bond_id) ON DELETE CASCADE,
    message_id          UUID NOT NULL,
    reactor_account_id  UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    reaction_code       TEXT NOT NULL CHECK (reaction_code IN ('WARMED_MY_HEART', 'GRATEFUL', 'ENCOURAGING', 'CELEBRATING')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (message_id, reactor_account_id)
);

COMMIT;
