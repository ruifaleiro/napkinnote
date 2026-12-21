# Motor de Regras de Negócio Configurável — Guia Prático

A Napkin Note foi projetada para permitir **adicionar, alterar, desativar, retirar e reverter regras de negócio a qualquer momento**, sem reescrever o núcleo do backend e preservando auditoria e invariantes de segurança.

## 1. Onde Ficam as Regras

1. **Parâmetros declarativos:** [`config/business-rules.json`](../../config/business-rules.json) — ciclos de renovação (`[7, 7, 15, 15, 15]`, `30d`), limite de candidatos de flerte (`3`), categorias permitidas por tipo de laço (`FRIENDSHIP`, `FAMILY`, `FLIRT`, `ROMANCE`), limiares dos estágios da plantinha (`SEMENTE`, `BROTO`, `FLOR`, `FRUTO`) e pontuação/decaimento.
2. **Motor plugável:** [`services/api/src/modules/rules/rulesEngine.ts`](../../services/api/src/modules/rules/rulesEngine.ts) — `BusinessRulesRegistry` com 5 escopos de avaliação (`NOTE_SEND`, `BOND_FLIRT`, `BOND_RENEWAL`, `BOND_EVOLUTION`, `GARDEN_SCORING`).

## 2. Como Operar na Prática

### Alterar um parâmetro (com rollback instantâneo)
```ts
api.rulesRegistry.updateConfig({
  bonds: { maxFlirtCandidates: 2, friendshipRenewalDays: 45 },
  garden: { pointsPositiveReaction: 8 },
}, 'owner-admin');

// Se precisar voltar atrás imediatamente:
api.rulesRegistry.rollbackConfig('owner-admin');
```

### Adicionar uma nova regra customizada
```ts
api.rulesRegistry.registerRule({
  id: 'custom-min-points-for-romance',
  name: 'Exigir plantinha no estágio FLOR antes do Romance',
  scope: 'BOND_EVOLUTION',
  priority: 50,
  enabled: true,
  description: 'Garante que o casal cultivou ao menos 60 pontos antes de formalizar Romance.',
  evaluate: (ctx: { targetType: string; cultivationPoints: number }) => {
    if (ctx.targetType === 'ROMANCE' && ctx.cultivationPoints < 60) {
      return { allowed: false, code: 'MIN_GARDEN_POINTS_REQUIRED', message: 'Cultivem a plantinha até o estágio Flor antes de firmar Romance.' };
    }
    return { allowed: true };
  },
}, 'owner-admin');
```

### Desativar ou retirar uma regra
```ts
api.rulesRegistry.setRuleEnabled('custom-min-points-for-romance', false, 'owner-admin');
api.rulesRegistry.removeRule('custom-min-points-for-romance', 'owner-admin');
```

## 3. Proteção de Invariantes de Segurança
Regras marcadas com `safetyInvariant: true` (ex.: proteção etária 18+, bloqueios bidirecionais, proibição de conteúdo abusivo/ilegal) **não podem** ser desativadas nem removidas via motor de regras de negócio (`SAFETY_INVARIANT_PROTECTED`). Toda mudança fica gravada na trilha de auditoria tamper-evident.
