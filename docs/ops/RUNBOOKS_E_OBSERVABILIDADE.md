# Observabilidade Minimizada e Runbooks Operacionais — Napkin Note

## 1. Telemetria Minimizada (Princípios de Privacidade)
- **Métricas coletadas (agregadas, sem PII e sem corpo de recado):**
  - Taxa de erro HTTP (`5xx`/`4xx`), latência p50/p95/p99 da API (separada de moderação e BLE).
  - Saturação de CPU/memória, conexões PostgreSQL, profundidade da fila SQS e mensagens na DLQ.
  - Atraso da fila de moderação humana por severidade (`IMMINENT_THREAT` ≤ 15m, `CHILD_SAFETY` ≤ 30m, `NCII` ≤ 4h).
  - Falhas de presença/heartbeat, taxa de confirmação BLE vs `UNCONFIRMED`, taxa de retenção de moderação e desvios de custo diário.
- **Estritamente proibido na telemetria:** corpo de recados, coordenadas GPS, endereços MAC BLE, RSSI, histórico de células, abertura de reflexões cristãs ou inferência de crença/orientação.

## 2. Alertas Acionáveis e Escala de Plantão
| Alerta | Condição | Severidade | Ação Imediata |
| :--- | :--- | :--- | :--- |
| `ModerationUnavailable` | Taxa de erro do moderador > 2% por 2 min | **SEV-1** | Fail-closed já ativo (retém envios); se persistir > 10 min, acionar interruptor `circle-entries suspended=true`. |
| `CriticalSafetyQueueSLA` | Denúncia `IMMINENT_THREAT` ou `CHILD_SAFETY` aberta > 10 min | **SEV-1** | Acionar plantão especialista (`SPECIALIST_CHILD_SAFETY`); seguir Runbook 6. |
| `BlockInconsistencyDetected` | Erro de leitura na tabela `blocks` ou divergência de cache | **SEV-1** | Falhar fechado (negar descoberta/envio), suspender novas entradas no Círculo até correção. |
| `ApiLatencyOrErrorBurn` | Disponibilidade < 99,9% (burn rate 14x) ou p95 > 400ms por 5 min | **SEV-2** | Investigar gargalo DB/ECS; executar rollback se correlacionado a deploy recente. |
| `BudgetThreshold80` | Custo mensal > 80% do orçamento aprovado | **SEV-3** | Revisar autoscaling, tráfego anômalo e limites de WAF. |

## 3. Runbooks Operacionais

### Runbook 1 — Queda de Zona (AZ) ou Queda Regional
1. **Perda de 1 zona:** RDS Multi-AZ promove réplica síncrona automaticamente (< 60–120s); ECS redistribui tasks nas zonas saudáveis; Redis Multi-AZ promove réplica. Validar `GET /v1/health` e taxa de erro.
2. **Queda regional completa:** **Não** redirecionar automaticamente contas do Brasil para a região EUA (violaria residência de dados). Ativar página de manutenção regional mantendo dados preservados na região original e executar recuperação dentro do RTO de 2h após estabilização ou em região autorizada no mesmo país.

### Runbook 2 — Indisponibilidade do Moderador
1. Confirmar que política **fail-closed** está retendo todos os novos envios (`MODERATION_UNAVAILABLE_QUARANTINE`).
2. Nunca ativar bypass de moderação.
3. Se indisponibilidade de fornecedor secundário de IA durar > 5 min, manter fallback apenas para quarentena ou suspender novas entradas no Círculo via `/admin/infra/circle-entries` até restabelecimento.

### Runbook 3 — Bloqueio Inconsistente
1. Bloqueios usam PostgreSQL como fonte de verdade (nunca somente Redis).
2. Caso ocorra falha de sincronização ou suspeita de exibição indevida de perfil bloqueado: suspender novas entradas no Círculo imediatamente, invalidar epochs de fotos assinadas (`invalidateAccessForAccount`), auditar `audit_events` e somente reabrir após teste de regressão positivo.

### Runbook 4 — Falha de Push (APNs / FCM)
1. Verificar DLQ de notificações e validade de certificados APNs / credenciais FCM no Secrets Manager.
2. Garantir que reenvios atrasados **não** vazem texto privado nem notifiquem recados de sessões já expiradas.

### Runbook 5 — Vazamento ou Incidente de Segurança
1. Conter imediatamente (revogar sessões/tokens afetados, rotacionar chaves KMS/Secrets Manager, isolar workloads comprometidos).
2. Preservar evidências forenses e trilha `audit_events`.
3. Acionar DPO/Encarregado e jurídico para avaliação de comunicação obrigatória:
   - **Brasil (Resolução CD/ANPD 15/2024):** comunicar ANPD e titulares em até **3 dias úteis** se houver risco ou dano relevante; registrar **todo** incidente no livro interno por no mínimo **5 anos**.
   - **EUA:** avaliar prazos estaduais de notificação de violação conforme residência dos titulares afetados.

### Runbook 6 — Restauração de Backup sem Ressuscitar Excluídos (Validado em Teste)
1. Restaurar snapshot/PITR do PostgreSQL em instância isolada (nunca sobrescrever produção sem validação).
2. Aplicar filtro obrigatório do registro imutável de **tombstones** (`deletedAccountTombstones`, `expiredSessionTombstones`, `unbondedTombstones`) para purgar qualquer conta excluída, sessão expirada ou laço desfeito ocorrido entre o ponto do backup e o incidente.
3. Validar integridade da trilha de auditoria (`verifyChainIntegrity`) e rodar fumaça de bloqueios antes de redirecionar tráfego.
