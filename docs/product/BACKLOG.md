# Backlog Priorizado — Napkin Note

> Organizado estritamente conforme a Ordem de Execução do `Napkin_Note_Prompt.md` (Seção 8).

## Etapa 1 — Fundação, Arquitetura e Primeira Fatia Executável (ATUAL)
- [x] Inventário de anexos, licenças e registro de lacunas (`DECISOES.md`)
- [x] Comparativo de 2 arquiteturas, diagramas e residência de dados (`ARQUITETURA.md`)
- [x] Modelo de ameaças STRIDE + mapeamento OWASP MASVS/ASVS (`MODELO_DE_AMEACAS.md`)
- [x] Mapeamento integral das 32 telas do protótipo + fluxos ausentes (`MAPEAMENTO_32_TELAS.md`)
- [x] Monorepositório, `.env.example`, design tokens oficiais e ativos SVG copiados
- [x] Contrato OpenAPI 3.1 (`napkin-note-v1.yaml`) e migration SQL inicial (`0001_initial_schema.sql`)
- [x] Protocolo BLE criptografado e fragmentado (Ed25519 + X25519 + HKDF-SHA256 + AES-256-GCM) com testes
- [x] Backend modular com primeira fatia funcional: duas contas de teste, entrada consentida, célula aproximada, presença com TTL/pausa, revisão PT-BR/EN-US (fail-closed), autorização de uso único, transporte BLE instrumentado, recibo idempotente, bloqueio bidirecional silencioso e recusa persistente
- [x] Esqueleto Flutter (tema/tokens/i18n PT-BR & EN-US) + contratos Platform Channel Swift (CoreBluetooth) e Kotlin (Android BLE)
- [x] Pipeline CI (GitHub Actions) com testes, validação de contratos e verificação de segredos
- [x] `docker-compose.yml` para PostgreSQL + Redis locais e `STATUS.md`

## Etapa 2 — Prova Técnica Física BLE (Bloqueada por hardware físico no ambiente atual)
- [ ] Compilar e instalar app de prova Flutter + Swift/Kotlin em pares físicos: iOS↔iOS, Android↔Android, iOS→Android e Android→iOS
- [ ] Executar matriz de testes físicos (`docs/ble-poc/PLANO_PROVA_BLE.md`): MTU real, fragmentação, tela aberta vs bloqueada, áreas limítrofes, multidões, bateria, tolerância de presença obsoleta
- [ ] Publicar tabela verificada de latências, falhas, recibos e comprovação de que nenhuma API de nuvem substituiu o canal BLE
- [ ] Documentar aparelhos/versões incompatíveis (se houver) e submeter alternativas para decisão do proprietário

## Etapa 3 — Jornadas Completas, Painel Administrativo, Proteção e Infraestrutura
- [ ] Implementar todas as 4 abas Flutter + fluxos adicionais (auth OIDC, verificação 18+, foto de detalhe com quarentena/EXIF strip, recados, laços via internet, perfil, inspiração cristã local, acessibilidade WCAG 2.2 AA)
- [ ] Adaptadores reais PostgreSQL e Redis + workers assíncronos (fila durável, mídia, retenção)
- [ ] Painel administrativo isolado (`apps/admin`) com MFA, RBAC segregado, filas por gravidade (urgência, menores, NCII, padrão), recursos e DSARs
- [ ] Infraestrutura como código (Terraform/OpenTofu) isolada por `dev`/`staging`/`prod`, Multi-AZ, regiões BR e EUA sem replicação transfronteiriça
- [ ] Observabilidade minimizada, alertas, runbooks e teste de backup/restauração/failover sem ressuscitar excluídos

## Etapa 4 — Demonstração Verificada dos Cenários Críticos (Seção 8.4)
- [ ] Evidenciar com entrada, esperado, observado e referência de teste todos os 4 blocos de cenários críticos (falhas de rede/BLE/moderação, segurança/alteração/bloqueio durante envio, foto/idade/acesso privado/reciprocidade, denúncia/recurso/retenção legal/restauração/rollback)
- [ ] Publicar relatório de falsos positivos e negativos do filtro de moderação em PT-BR e EN-US com dataset sintético

## Etapa 5 — Documentação Final, Custos e Operação
- [ ] README completo de instalação limpa, builds e assinatura, matriz de testes e mapa de riscos
- [ ] Orçamento detalhado em USD e BRL (piloto, 10k MAU e 100k MAU) com fontes oficiais e data/câmbio
- [ ] Lista consolidada de ações dependentes do proprietário

## Etapa 6 — Conformidade Brasil e EUA e Relatórios de Prontidão
- [ ] Pesquisa oficial atualizada e preenchimento integral de `compliance/matriz.csv` (Brasil: LGPD, ANPD 15/2024 e 19/2024, Marco Civil, STF, ECA Digital Lei 15.211/2025; EUA: federal + 50 estados + DC + COPPA + CCPA/CPRA + ECPA/SCA + 18 USC §2258A + TAKE IT DOWN Act + lojas Apple/Google)
- [ ] Minutas localizadas PT-BR/EN-US (Termos, Privacidade, Diretrizes, Segurança Infantil, Aviso de Moderação, Permissões, DPA)
- [ ] Relatório de prontidão separado por Brasil e por mercado americano (mantendo lançamento bloqueado até validação jurídica, revisão independente de segurança/privacidade e autorização explícita)
