# STATUS.md — Continuidade Operacional da Napkin Note

> Última atualização: 2026-12-20
> Etapa atual: **Etapa 1 concluída** (pronto para avançar para Etapa 2 / frentes independentes da Etapa 3)
> Lançamento em produção (Brasil e EUA): **BLOQUEADO** (aguardando prova física BLE, jornadas completas, segurança/privacidade independentes, conformidade jurídica e autorização do proprietário)

---

## 1. Matriz de Status dos Entregáveis

Legenda oficial (Prompt Mestre §1): `implementado e testado` | `implementado sem teste` | `simulado` | `pendente` | `bloqueado`

| Componente / Entregável | Status | Evidência / Observação |
| :--- | :--- | :--- |
| Inventário de anexos, lacunas e decisões (`DECISOES.md`) | `implementado e testado` | Todos os 6 arquivos do kit lidos integralmente; validado por `npm run check:contracts`. |
| Ativos oficiais (`Napkin_Note_06.svg`, `Nappi.svg`, `Notty.svg`) | `implementado e testado` | Copiados para `assets/brand/` e `apps/mobile/assets/brand/`. Lacuna registrada: SVGs próprios de Cacau e Mel ainda pendentes. |
| Design tokens oficiais (`packages/design-tokens/tokens.json`) | `implementado e testado` | Paleta `#623589`, `#38253F`, `#FFFAF4`, Nunito/Caveat, alvo mínimo 48×48 validados automaticamente. |
| Arquitetura, fluxos de dados e SLOs (`ARQUITETURA.md`) | `implementado e testado` | 2 alternativas comparadas, diagramas Mermaid e tabela de residência de dados. |
| Modelo de ameaças + OWASP MASVS/ASVS (`MODELO_DE_AMEACAS.md`) | `implementado e testado` | 11 ameaças mapeadas para controles e testes automatizados. |
| Mapeamento das 32 telas + fluxos ausentes (`MAPEAMENTO_32_TELAS.md`) | `implementado e testado` | 32 telas mapeadas com remoção explícita de dados/botões simulados. |
| Contrato OpenAPI v1 (`napkin-note-v1.yaml`) | `implementado e testado` | Validado por `npm run check:contracts` e coberto nos testes HTTP reais. |
| Migration SQL inicial (`db/migrations/0001_initial_schema.sql`) | `implementado sem teste` | Sintaxe/estrutura verificadas; execução contra PostgreSQL real aguarda Docker daemon ativo. |
| Protocolo BLE criptografado e fragmentação GATT (`packages/ble-protocol`) | `implementado e testado` | Ed25519 + X25519 + HKDF-SHA256 + AES-256-GCM + fragmentação MTU 23B testados em `ble-protocol.test.ts`. |
| Transporte BLE instrumentado (`SimulatedBleAirAdapter`) | `simulado` | **Claramente separado dos adaptadores reais.** Testa perda de frame, corrupção, replay, bloqueio offline e zero fallback em nuvem. Não substitui prova física. |
| Backend modular Fatia 1 (`services/api`) + Moderação PT-BR/EN-US + Auditoria sanitizada | `implementado e testado` | Entrada consentida, 18+, célula aproximada, presença TTL/primeiro plano, moderação fail-closed, 1º recado/recusa, bloqueio bidirecional e servidor HTTP testados em `api.slice1.test.ts`. |
| Armazenamento e presença locais (`InMemoryStorageAdapter`, `InMemoryPresenceAdapter`) | `simulado` | Usados para execução local reproduzível sem Docker; isolados via `StoragePort` e `PresenceStorePort`. |
| Adaptadores reais PostgreSQL e Redis (`adapters/postgres`, `adapters/redis`) | `implementado sem teste` | Contratos SQL e chaves Redis definidos; aguardam drivers + daemon Docker/Postgres/Redis para teste de integração. |
| Base mobile Flutter + Tema + l10n PT-BR/EN-US + Canais nativos Swift/Kotlin | `implementado sem teste` | Flutter SDK, Xcode e Android SDK não estão instalados neste host Windows. |
| Pipeline CI (`.github/workflows/ci.yml`) + verificadores (`check-secrets`, `check-contracts`) | `implementado e testado` | Scripts executados e validados localmente. |
| **Etapa 2:** Prova Técnica Física BLE (iOS↔iOS, Android↔Android, pares mistos) | `bloqueado` | Bloqueado por ausência de Flutter/Xcode/Android SDK e 2+ aparelhos físicos neste ambiente. Plano detalhado pronto em `docs/ble-poc/PLANO_PROVA_BLE.md`. |
| **Etapa 3:** Jornadas completas, mídia em quarentena, painel admin, Terraform, observabilidade | `pendente` | Próximo incremento independente que pode prosseguir em paralelo enquanto a prova física BLE é preparada. |
| **Etapa 4–6:** Matriz de testes completos, custos USD/BRL, `compliance/matriz.csv` BR/EUA e relatórios de prontidão | `pendente` | Sequência planejada no `BACKLOG.md`. |

---

## 2. Ambiente Técnico Detectado nesta Sessão

- **Disponível e verificado:** Node.js `v22.21.0`, npm `10.9.4`, Python `3.13.7`, Git `2.55.0`.
- **Ausente ou inativo no host atual:** `flutter`, `dart`, `terraform`/`tofu`, `adb`, `psql`, Docker daemon (CLI presente, serviço não iniciado) e dispositivos móveis físicos iOS/Android.

---

## 3. Próximo Incremento Recomendado

1. **Em paralelo à preparação do hardware físico (Etapa 2):**
   - Evoluir a Etapa 3 no backend e painel: implementar **Laços duradouros** (convite recíproco, aceite mútuo, mensagens via internet sem histórico temporário, desfazer/silenciar), **pipeline de foto de detalhe em quarentena** (remoção de EXIF, validação de formato/dimensão, checagem de rosto/texto), **denúncias e recursos de moderação** com protocolos reais e **solicitações de titulares (DSAR)** + **painel administrativo separado** com MFA/RBAC.
   - Estruturar **Terraform/OpenTofu** (`infra/terraform/`) isolando `dev`/`staging`/`prod` e regiões BR/EUA sem replicação automática transfronteiriça.
   - Iniciar a pesquisa oficial atualizada e construir `compliance/matriz.csv` (Brasil + 50 estados/DC EUA).
2. **Quando houver dispositivos físicos + Flutter/Xcode/Android Studio:** executar a Prova Física BLE (`docs/ble-poc/PLANO_PROVA_BLE.md`) antes de ampliar investimentos em produção.
