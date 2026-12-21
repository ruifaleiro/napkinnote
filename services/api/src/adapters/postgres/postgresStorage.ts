/**
 * Adaptador real PostgreSQL (StoragePort) — separado explicitamente do adaptador em memória.
 * Status atual: ESQUELETO DE INTEGRAÇÃO (implementado sem teste de banco ativo; requer Postgres + pacote `pg`).
 * Migration correspondente: db/migrations/0001_initial_schema.sql
 */

export const POSTGRES_SQL_CONTRACTS = {
  checkBlockEitherWay: `
    SELECT 1 FROM blocks
    WHERE removed_at IS NULL
      AND ((blocker_account_id = $1 AND blocked_account_id = $2)
        OR (blocker_account_id = $2 AND blocked_account_id = $1))
    LIMIT 1
  `,
  consumeAuthorizationAtomically: `
    UPDATE send_authorizations
    SET status = 'CONSUMED', consumed_at = $2
    WHERE authorization_id = $1
      AND status = 'ISSUED'
      AND expires_at >= $2
    RETURNING authorization_id
  `,
  invalidateInvitesOnExit: `
    UPDATE bond_invites
    SET status = 'INVALIDATED', responded_at = $2
    WHERE circle_session_id = $1
      AND status = 'PENDING'
  `,
} as const;
