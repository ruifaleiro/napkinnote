# STATUS.md — Continuidade Operacional da Napkin Note

> Última atualização: 2026-12-22
> Marcos concluídos: **Etapa 1 concluída** + **Frentes independentes das Etapas 3, 4, 5 e 6 + ADR-007/008/009 + Rotas HTTP completas (Etapas 3/4) + Cliente HTTP + Telas completas Flutter (32 fluxos) + APK Android atualizado + Projeto iOS pronto (`Runner.xcworkspace` + CI `macos-latest`)**
> Lançamento em produção (Brasil e todos os mercados EUA): **BLOQUEADO** (ver `compliance/PRONTIDAO_BRASIL.md` e `compliance/PRONTIDAO_EUA.md`)

---

## 1. Matriz Consolidada de Status dos Entregáveis

Legenda oficial (Prompt Mestre §1): `implementado e testado` | `implementado sem teste` | `simulado` | `pendente` | `bloqueado`

| Componente / Entregável | Status | Evidência / Observação |
| :--- | :--- | :--- |
| Inventário de anexos, lacunas e decisões (`DECISOES.md`) | `implementado e testado` | Todos os 6 anexos lidos integralmente; lacunas de SVGs Cacau/Mel registradas. |
| Ativos oficiais (`Napkin_Note_06.svg`, `Nappi.svg`, `Notty.svg`, `Cacau.svg`, `Mel.svg`), som oficial `napkin_fifi` (Fi-fí Alegre) e ícone oficial `ic_stat_napkin` (Carinha da Nappi) | `implementado e testado` | Validados em `check:contracts` e `widget_test.dart`; todas as 4 capivarinhas possuem SVGs próprios, som instalado em Android/iOS/Flutter e ícone oficial nas 5 densidades Android (`mdpi`–`xxxhdpi`). |
| Arquitetura, fluxos de dados, modelo de ameaças OWASP e mapeamento das 32 telas | `implementado e testado` | `ARQUITETURA.md`, `MODELO_DE_AMEACAS.md`, `MAPEAMENTO_32_TELAS.md`, `BACKLOG.md`. |
| OpenAPI v1 (`napkin-note-v1.yaml`) | `implementado e testado` | Validado em `check-contracts.ts` e testes HTTP reais. |
| Migration SQL inicial (`db/migrations/0001_initial_schema.sql`) + `docker-compose.yml` | `implementado sem teste` | Estrutura verificada; execução contra PostgreSQL/Redis reais aguarda Docker daemon ativo. |
| Protocolo BLE (Ed25519 + X25519 + HKDF-SHA256 + AES-256-GCM + Fragmentação GATT MTU 23B) | `implementado e testado` | `packages/ble-protocol/test/ble-protocol.test.ts`. |
| Transporte BLE instrumentado (`SimulatedBleAirAdapter`) | `simulado` | Separado explicitamente dos adaptadores reais; **não substitui** prova física da Etapa 2. |
| Backend Círculo + Presença TTL + Moderação PT-BR/EN-US fail-closed + Auditoria tamper-evident + Rotas HTTP completas Etapas 3/4 (`/v1/profile`, `/v1/bonds/*`, `/v1/safety/reports`, `/v1/moderation/appeals`, `/v1/privacy/*`, `/v1/rules`) | `implementado e testado` | Validado em `api.slice1.test.ts`, `api.http-full.test.ts` (17/17 testes) e benchmark `scripts/eval-moderation.ts` (40/40 casos sintéticos). |
| Backend Laços (Casual 7d→7d→15d×3, Amizade 30d sem romance, Romance 30d exclusivo 1:1, flerte 1–3, Plantinha e 3 Barrinhas de Progressão) (`bondsService.ts`) | `implementado e testado` | Validado em `stage3-4-critical-scenarios.test.ts`, `bonds-lifecycle-and-garden.test.ts` e `rules-engine-categories-and-bars.test.ts` + migration `0002_bonds_lifecycle_and_garden.sql` (`implementado sem teste`). |
| Motor Plugável de Regras de Negócio (`config/business-rules.json` + `rulesEngine.ts`) e 4 Categorias de Recadinho com Checagem Semântica IA | `implementado e testado` | Adicionar, alterar, desativar, retirar e reverter regras em runtime com auditoria e proteção de invariantes de segurança (`rules-engine-categories-and-bars.test.ts`). |
| Pipeline Foto de Detalhe em Quarentena (`mediaService.ts`) | `implementado e testado` | Remoção binária real de chunks EXIF/tEXt/APP1/COM + rejeição de rosto + acesso temporário assinado revogado pós-bloqueio. Inspetor facial local é `simulado` (sem base biométrica). |
| Proteção, Denúncias, Recursos sem entrega tardia, DSAR e Restauração Anti-Ressurreição (`safetyAndDsarService.ts`) | `implementado e testado` | Protocolos reais `NN-RPT-*`/`NN-APL-*`, evidência cifrada AES-256-GCM, `PARTIALLY_RETAINED_LEGAL` e tombstones validados em `stage3-4-critical-scenarios.test.ts`. |
| Painel Administrativo Isolado (`apps/admin`) com MFA TOTP RFC 6238 e RBAC segregado | `implementado e testado` | Segregação `MODERATOR` vs `SPECIALIST_CHILD_SAFETY` vs `AUDITOR` vs `INFRA` + interruptor de suspensão de novas entradas validado em HTTP real. |
| App Mobile Flutter — Cobertura dos fluxos das 32 telas + ADR-010/011/012 (Filtros por tipo de Laço, Painel Novos Laços com código 6 chars, Envio Cadenciado + retorno à aba Laços, Gavetinha cifrada com busca, Animações Nappi & Notty, som Fi-fí Alegre, ícone N) | `implementado e testado` | Validado com **Flutter 3.50.3 (stable)**: `flutter analyze --no-fatal-infos` (0 erros/warnings) e `flutter test` (**7/7 testes de widget aprovados**). |
| Build Android de Teste (`app-debug.apk` com `MainActivity.kt`, GATT fragmentado real `NapkinBlePlugin.kt`, `AndroidManifest.xml` Android 12+, `ic_stat_napkin`, `R.raw.napkin_fifi` e 4 SVGs) | `implementado e testado` | Compilado com sucesso via `flutter build apk --debug` (`Android SDK 36`, `NDK 28.2.13676358`, `minSdk 23`). Protocolo GATT Server/Client com cabeçalho 8B + ACK binário implementado e compilado; prova física BLE aguarda 2+ aparelhos reais (Etapa 2). |
| Projeto iOS de Teste (`Runner.xcworkspace`, `Info.plist`, `AppDelegate.swift`, `SceneDelegate.swift`, GATT fragmentado real `NapkinBlePlugin.swift`, `napkin_fifi.caf` + `NapkinNote-ios-unsigned.ipa`) | `implementado e testado` | Compilado com sucesso em `macos-latest` (GitHub Actions run `51174954904`, `flutter build ios --release --no-codesign`, 4m2s) e empacotado em `NapkinNote-ios-unsigned.ipa`. Prova física BLE aguarda 2+ aparelhos reais (Etapa 2). |
| Infraestrutura Terraform (`infra/terraform/`) dev/staging/prod isolando BR (`sa-east-1`) e EUA (`us-east-1`) | `implementado sem teste` | `terraform`/`tofu` ausente neste host; produção bloqueada por default (`enable_br_prod=false`, `enable_us_prod=false`). |
| Runbooks, Observabilidade, Orçamento USD/BRL e Matriz de Cenários Críticos 8.4 | `implementado e testado` | `RUNBOOKS_E_OBSERVABILIDADE.md`, `ORCAMENTO_USD_BRL.md`, `MATRIZ_CENARIOS_CRITICOS.md`. |
| Conformidade BR/EUA (`compliance/matriz.csv`), Minutas PT-BR/EN-US e Relatórios de Prontidão | `implementado e testado` (revisão técnica; **pendente revisão jurídica local**) | Pesquisa atualizada 2026 (ECA Digital 15.211/2025, STF Art. 19 jun/2026, ANPD 15/19, COPPA 2026, TAKE IT DOWN Act 2026, 50 estados + DC, lojas). |
| **Etapa 2:** Prova Técnica Física BLE em 2+ aparelhos (iOS↔iOS, Android↔Android, mistos) | `pendente` (parcialmente validado em **Android ↔ iPhone** pelo proprietário em 2026-12-22) | Troca física inicial Android ↔ iPhone confirmada! Falta completar matriz formal de telemetria/latência/bateria e pares iOS↔iOS e Android↔Android (`docs/ble-poc/PLANO_PROVA_BLE.md`). |
| **Etapa 3 (restante):** Testes reais de acessibilidade/VoiceOver/TalkBack em aparelhos físicos + integração PostgreSQL/Redis reais em `staging` + autenticação OIDC externa | `pendente` | Aguarda hardware físico, Docker/cloud `staging` e aprovação de provedor OIDC/verificação 18+. |

---

## 2. Lista de Tarefas que Dependem do Proprietário

1. **Dispositivos físicos e ambiente mobile (Etapa 2):** Disponibilizar ao menos 1 iPhone (iOS 17+) + 1 Android (13+) e ambiente com Flutter/Xcode/Android Studio para executar `docs/ble-poc/PLANO_PROVA_BLE.md`.
2. **Entidade operadora e governança:** Definir razão social, CNPJ (BR) / EIN (EUA), responsável legal, Encarregado/DPO e canais públicos de suporte/privacidade/NCII.
3. **Validação jurídica local:** Contratar revisão jurídica no Brasil (ECA Digital, LGPD/ANPD, STF Art. 19) e nos EUA por estado pretendido (COPPA, TAKE IT DOWN Act, NCMEC ESP, ECPA/CIPA, leis estaduais de privacidade e biometria).
4. **Aprovação de orçamento e fornecedores:** Confirmar nuvem (AWS vs GCP), orçamento (`docs/ops/ORCAMENTO_USD_BRL.md`), provedor de verificação etária 18+, provedor OIDC, revisão de mídia/IA (com DPA proibindo treinamento) e contas Apple Developer / Google Play.
5. **Ativos visuais (opcional):** Os SVGs de **Cacau** e **Mel** foram criados e integrados (`assets/brand/Cacau.svg` e `Mel.svg`); caso deseje substituí-los por novas ilustrações de designer humano no futuro, basta substituir os dois arquivos mantendo os mesmos nomes.
6. **Equipe de operação e revisão independente:** Nomear equipe de moderação/suporte (incluindo especialista para urgências/menores), aprovar pentest/auditoria independente de segurança e privacidade e emitir autorização explícita antes de provisionar produção ou publicar nas lojas.
