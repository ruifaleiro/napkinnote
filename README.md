# Napkin Note

> **“Um recadinho pra você!” / “A little note for you!”**
> Uma rede de encontros locais por proximidade Bluetooth Low Energy (BLE) para cultivar amizades saudáveis e abrir espaço para relacionamentos respeitosos. O amor de Cristo inspira escuta, cuidado e acolhimento a pessoas de qualquer crença — sem pressão religiosa, sem exposição de fé e com reflexões cristãs privadas, opcionais e inicialmente desligadas.

> **Aviso de governança:** Nenhum serviço está publicado em produção. Lançamento no Brasil e nos EUA permanece bloqueado até conclusão das etapas de prova física BLE, segurança, privacidade, conformidade jurídica e autorização explícita do proprietário.

---

## Estrutura do Monorepositório

```text
napkin-note/
├── assets/brand/                  # Marca oficial 06 e personagens Nappi e Notty (SVG originais)
├── apps/
│   ├── mobile/                    # Base Flutter (tema WCAG 2.2 AA, l10n PT-BR/EN-US, canais nativos Swift/Kotlin)
│   └── admin/                     # Painel administrativo isolado (Etapa 3)
├── packages/
│   ├── ble-protocol/              # Protocolo BLE cifrado (Ed25519 + X25519 + HKDF-SHA256 + AES-256-GCM) e fragmentação GATT
│   ├── design-tokens/             # Tokens oficiais de cor, tipografia, espaçamento e acessibilidade
│   └── shared-contracts/openapi/  # Contrato REST OpenAPI 3.1 versionado
├── services/api/                  # Backend modular TypeScript (presença, moderação PT-BR/EN-US, segurança, auditoria)
├── db/migrations/                 # Migrations PostgreSQL (0001_initial_schema.sql)
├── infra/terraform/               # Ambientes isolados dev/staging/prod (Etapa 3)
├── compliance/                    # Matriz regulatória BR e EUA (Etapa 6)
├── docs/                          # Arquitetura, modelo de ameaças, mapeamento das 32 telas, backlog e plano BLE
├── scripts/                       # Demonstração E2E da Fatia 1, verificação de segredos e contratos
├── DECISOES.md                    # Decisões técnicas reversíveis e itens para confirmação do proprietário
└── STATUS.md                      # Estado exato e verificável de cada entregável entre sessões
```

---

## Pré-requisitos Locais

- **Node.js `>= 22.12.0`** (verificado localmente com `v22.21.0`) — executa TypeScript diretamente via `--experimental-strip-types`, sem depender de instalação externa para a Fatia 1.
- **Opcional para banco/cache reais locais:** Docker Engine (`docker compose up -d` sobe PostgreSQL 16 + Redis 7).
- **Para Etapa 2 (Prova Física BLE):** Flutter SDK `>= 3.24`, Xcode (iOS) / Android Studio (Android) e ao menos 2 aparelhos físicos.

---

## Como Executar a Primeira Versão (Fatia 1)

Entre no diretório `napkin-note/`:

```powershell
# 1. Executar toda a suíte de testes automatizados (Protocolo BLE + API + HTTP E2E)
npm test

# 2. Executar o benchmark sintético do filtro de moderação (PT-BR e EN-US)
npm run eval:moderation

# 3. Executar a demonstração ponta a ponta com duas contas sintéticas
npm run demo:slice1

# 4. Validar contratos (OpenAPI, SQL, Design Tokens, compliance, IaC) e ausência de segredos
npm run check:contracts
npm run check:secrets

# 5. Subir a API local (adaptadores em memória, porta 3000)
npm run dev:api
```

Para subir PostgreSQL 16 e Redis 7 locais (quando Docker estiver ativo):

```powershell
docker compose up -d
```

---

## Documentação Chave

- [DECISOES.md](DECISOES.md) — Inventário de anexos, licenças, decisões reversíveis e pendências do proprietário.
- [STATUS.md](STATUS.md) — Matriz de status (`implementado e testado`, `implementado sem teste`, `simulado`, `pendente`, `bloqueado`).
- [docs/architecture/ARQUITETURA.md](docs/architecture/ARQUITETURA.md) — Comparativo de arquiteturas, diagramas Mermaid, residência de dados e SLOs.
- [docs/security/MODELO_DE_AMEACAS.md](docs/security/MODELO_DE_AMEACAS.md) — Modelo STRIDE, limites de confiança e mapeamento OWASP MASVS/ASVS.
- [docs/product/MAPEAMENTO_32_TELAS.md](docs/product/MAPEAMENTO_32_TELAS.md) — Mapeamento integral das 32 telas do protótipo + fluxos adicionais.
- [docs/product/BACKLOG.md](docs/product/BACKLOG.md) — Backlog priorizado das Etapas 1 a 6.
- [docs/ble-poc/PLANO_PROVA_BLE.md](docs/ble-poc/PLANO_PROVA_BLE.md) — Protocolo de execução da Prova Física BLE (Etapa 2).
- [docs/infra/PLANO_PROVISIONAMENTO_E_REVERSAO.md](docs/infra/PLANO_PROVISIONAMENTO_E_REVERSAO.md) — Infraestrutura Terraform multi-região (BR/EUA isolados) e plano de reversão.
- [docs/ops/RUNBOOKS_E_OBSERVABILIDADE.md](docs/ops/RUNBOOKS_E_OBSERVABILIDADE.md) — Observabilidade minimizada, alertas e runbooks de incidentes/restauração.
- [docs/ops/ORCAMENTO_USD_BRL.md](docs/ops/ORCAMENTO_USD_BRL.md) — Orçamento estimado para piloto, 10k e 100k MAU em USD e BRL.
- [docs/qa/MATRIZ_CENARIOS_CRITICOS.md](docs/qa/MATRIZ_CENARIOS_CRITICOS.md) — Evidências verificadas dos cenários críticos (Seção 8.4).
- [compliance/matriz.csv](compliance/matriz.csv) — Matriz regulatória Brasil, EUA (federal + 50 estados + DC) e lojas Apple/Google.
- [compliance/minutas/MINUTAS_PT_BR_EN_US.md](compliance/minutas/MINUTAS_PT_BR_EN_US.md) — Minutas localizadas de transparência, moderação, permissões, segurança infantil e privacidade.
- [compliance/PRONTIDAO_BRASIL.md](compliance/PRONTIDAO_BRASIL.md) e [compliance/PRONTIDAO_EUA.md](compliance/PRONTIDAO_EUA.md) — Relatórios de prontidão separados (ambos **BLOQUEADOS** até gates completos).
