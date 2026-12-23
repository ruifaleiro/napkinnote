import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TamperEvidentAuditLog } from '../../domain/audit.ts';
import { DomainError } from '../../domain/types.ts';

export type NoteCategory = 'FRIENDSHIP' | 'FAMILY' | 'FLIRT' | 'ROMANCE';

export type RuleScope =
  | 'NOTE_SEND'
  | 'BOND_FLIRT'
  | 'BOND_RENEWAL'
  | 'BOND_EVOLUTION'
  | 'GARDEN_SCORING';

export interface BusinessRulesConfig {
  version: string;
  description: string;
  bonds: {
    casualScheduleDays: number[];
    min15dRenewalsForFriendship: number;
    min15dRenewalsForRomance: number;
    friendshipRenewalDays: number;
    romanceRenewalDays: number;
    romanceExclusiveOneToOne: boolean;
    maxFlirtCandidates: number;
  };
  noteCategories: {
    enabledCategories: NoteCategory[];
    allowedInFriendshipBond: NoteCategory[];
    allowedInCasualWithoutMutualFlirt: NoteCategory[];
    allowedInCasualWithMutualFlirt: NoteCategory[];
    allowedInRomanceBond: NoteCategory[];
    allowedTowardsExclusiveRomancePartnerByThirdParty: NoteCategory[];
    enforceSemanticCategoryCheck: boolean;
  };
  garden: {
    initialVitality: number;
    maxScoredWateringsPerDay: number;
    pointsBaseNote: number;
    pointsPositiveContentBonus: number;
    pointsReciprocityBonus: number;
    pointsPositiveReaction: number;
    pointsFriendshipRenewal: number;
    pointsRomanceCelebration: number;
    vitalityGainPerNote: number;
    vitalityGainPerReaction: number;
    inactivityGraceDays: number;
    inactivityDecayPerDay: number;
    needsWateringThreshold: number;
    stageThresholds: {
      SEMENTE: number;
      BROTO: number;
      FLOR: number;
      FRUTO: number;
    };
  };
  cadence: {
    enabled: boolean;
    sameBondCooldownSeconds: number;
    maxUnansweredConsecutiveNotesPerBond: number;
    redirectToBondsAfterSend: boolean;
    inviteCodeTtlSeconds: number;
  };
}

export interface RuleEvaluationOutcome {
  allowed: boolean;
  code?: string;
  message?: string;
}

export interface DynamicBusinessRule<TContext = Record<string, unknown>> {
  id: string;
  name: string;
  scope: RuleScope;
  priority: number; // Menor executa primeiro
  enabled: boolean;
  /**
   * Regras marcadas como safetyInvariant=true (ex.: proteção 18+, bloqueios, anti-abuso)
   * não podem ser removidas ou desativadas via alteração de regras de negócio.
   */
  safetyInvariant?: boolean;
  description: string;
  evaluate: (context: TContext, config: BusinessRulesConfig) => RuleEvaluationOutcome;
}

export function loadDefaultBusinessRulesConfig(): BusinessRulesConfig {
  const here = dirname(fileURLToPath(import.meta.url));
  const jsonPath = resolve(here, '../../../../../config/business-rules.json');
  return JSON.parse(readFileSync(jsonPath, 'utf8')) as BusinessRulesConfig;
}

function deepCloneConfig(cfg: BusinessRulesConfig): BusinessRulesConfig {
  return JSON.parse(JSON.stringify(cfg)) as BusinessRulesConfig;
}

/**
 * Registro dinâmico e auditado de Regras de Negócio da Napkin Note.
 * Permite adicionar, alterar, desativar, remover e reverter regras de forma prática
 * em qualquer momento, preservando histórico e invariantes de segurança.
 */
export class BusinessRulesRegistry {
  private config: BusinessRulesConfig;
  private readonly configHistory: BusinessRulesConfig[] = [];
  private readonly rules = new Map<string, DynamicBusinessRule<any>>();
  private readonly audit: TamperEvidentAuditLog | null;
  private readonly getNowMs: () => number;

  constructor(options?: {
    initialConfig?: BusinessRulesConfig;
    audit?: TamperEvidentAuditLog;
    getNowMs?: () => number;
  }) {
    this.config = deepCloneConfig(options?.initialConfig ?? loadDefaultBusinessRulesConfig());
    this.audit = options?.audit ?? null;
    this.getNowMs = options?.getNowMs ?? (() => Date.now());
  }

  getConfig(): BusinessRulesConfig {
    return deepCloneConfig(this.config);
  }

  /**
   * Altera parâmetros de negócio de forma parcial e atômica, guardando snapshot para rollback.
   */
  updateConfig(
    patch: {
      version?: string;
      bonds?: Partial<BusinessRulesConfig['bonds']>;
      noteCategories?: Partial<BusinessRulesConfig['noteCategories']>;
      garden?: Partial<BusinessRulesConfig['garden']>;
      cadence?: Partial<BusinessRulesConfig['cadence']>;
    },
    actorId = 'system',
  ): BusinessRulesConfig {
    this.configHistory.push(deepCloneConfig(this.config));

    const next: BusinessRulesConfig = {
      ...this.config,
      version: patch.version ?? `${this.config.version}-rev${this.configHistory.length}`,
      bonds: { ...this.config.bonds, ...(patch.bonds ?? {}) },
      noteCategories: { ...this.config.noteCategories, ...(patch.noteCategories ?? {}) },
      garden: {
        ...this.config.garden,
        ...(patch.garden ?? {}),
        stageThresholds: {
          ...this.config.garden.stageThresholds,
          ...(patch.garden?.stageThresholds ?? {}),
        },
      },
      cadence: { ...this.config.cadence, ...(patch.cadence ?? {}) },
    };

    if (next.bonds.maxFlirtCandidates < 1 || next.bonds.maxFlirtCandidates > 10) {
      throw new DomainError(400, 'INVALID_RULE_CONFIG', 'maxFlirtCandidates deve estar entre 1 e 10.');
    }
    if (next.bonds.casualScheduleDays.length < 1) {
      throw new DomainError(400, 'INVALID_RULE_CONFIG', 'casualScheduleDays precisa de ao menos 1 ciclo.');
    }

    this.config = next;
    this.audit?.append({
      occurredAtMs: this.getNowMs(),
      actorType: 'ADMIN',
      actorId,
      action: 'BUSINESS_RULES_CONFIG_UPDATED',
      resourceType: 'business_rules_config',
      resourceId: next.version,
      metadata: {
        maxFlirtCandidates: next.bonds.maxFlirtCandidates,
        friendshipRenewalDays: next.bonds.friendshipRenewalDays,
        romanceRenewalDays: next.bonds.romanceRenewalDays,
      },
    });
    return this.getConfig();
  }

  /**
   * Reverte instantaneamente para a versão anterior da configuração de regras.
   */
  rollbackConfig(actorId = 'system'): BusinessRulesConfig {
    const previous = this.configHistory.pop();
    if (!previous) {
      throw new DomainError(409, 'NO_PREVIOUS_RULES_VERSION', 'Não há versão anterior de regras para reverter.');
    }
    this.config = previous;
    this.audit?.append({
      occurredAtMs: this.getNowMs(),
      actorType: 'ADMIN',
      actorId,
      action: 'BUSINESS_RULES_CONFIG_ROLLED_BACK',
      resourceType: 'business_rules_config',
      resourceId: previous.version,
    });
    return this.getConfig();
  }

  /**
   * Adiciona ou substitui uma regra de negócio plugável em um escopo.
   */
  registerRule<TContext>(rule: DynamicBusinessRule<TContext>, actorId = 'system'): void {
    const existed = this.rules.has(rule.id);
    this.rules.set(rule.id, rule);
    this.audit?.append({
      occurredAtMs: this.getNowMs(),
      actorType: 'ADMIN',
      actorId,
      action: existed ? 'BUSINESS_RULE_REPLACED' : 'BUSINESS_RULE_ADDED',
      resourceType: 'business_rule',
      resourceId: rule.id,
      metadata: { scope: rule.scope, enabled: rule.enabled, priority: rule.priority },
    });
  }

  /**
   * Ativa ou desativa uma regra existente sem precisar excluí-la.
   */
  setRuleEnabled(ruleId: string, enabled: boolean, actorId = 'system'): void {
    const rule = this.rules.get(ruleId);
    if (!rule) throw new DomainError(404, 'RULE_NOT_FOUND', `Regra "${ruleId}" não encontrada.`);
    if (!enabled && rule.safetyInvariant) {
      throw new DomainError(
        403,
        'SAFETY_INVARIANT_PROTECTED',
        `A regra "${ruleId}" é um invariante de segurança e não pode ser desativada.`,
      );
    }
    rule.enabled = enabled;
    this.audit?.append({
      occurredAtMs: this.getNowMs(),
      actorType: 'ADMIN',
      actorId,
      action: enabled ? 'BUSINESS_RULE_ENABLED' : 'BUSINESS_RULE_DISABLED',
      resourceType: 'business_rule',
      resourceId: ruleId,
    });
  }

  /**
   * Retira uma regra de negócio do catálogo (bloqueando remoção de invariantes de segurança).
   */
  removeRule(ruleId: string, actorId = 'system'): void {
    const rule = this.rules.get(ruleId);
    if (!rule) throw new DomainError(404, 'RULE_NOT_FOUND', `Regra "${ruleId}" não encontrada.`);
    if (rule.safetyInvariant) {
      throw new DomainError(
        403,
        'SAFETY_INVARIANT_PROTECTED',
        `A regra "${ruleId}" é um invariante de segurança e não pode ser removida.`,
      );
    }
    this.rules.delete(ruleId);
    this.audit?.append({
      occurredAtMs: this.getNowMs(),
      actorType: 'ADMIN',
      actorId,
      action: 'BUSINESS_RULE_REMOVED',
      resourceType: 'business_rule',
      resourceId: ruleId,
    });
  }

  listRules(scope?: RuleScope): Array<Omit<DynamicBusinessRule, 'evaluate'>> {
    return [...this.rules.values()]
      .filter((r) => !scope || r.scope === scope)
      .sort((a, b) => a.priority - b.priority)
      .map(({ evaluate: _eval, ...meta }) => ({ ...meta }));
  }

  /**
   * Executa todas as regras ativas do escopo em ordem de prioridade.
   */
  evaluateScope<TContext>(scope: RuleScope, context: TContext): RuleEvaluationOutcome {
    const active = [...this.rules.values()]
      .filter((r) => r.scope === scope && r.enabled)
      .sort((a, b) => a.priority - b.priority);

    for (const rule of active) {
      const result = rule.evaluate(context, this.config);
      if (!result.allowed) {
        return result;
      }
    }
    return { allowed: true };
  }
}
