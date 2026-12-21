# Relatório de Prontidão para Lançamento — Brasil (BR)

> **Data de emissão:** 2026-12-20
> **Decisão atual de lançamento no Brasil:** **BLOQUEADO (NO-GO)**

## 1. Resumo Executivo
Embora o núcleo técnico da Fatia 1, os módulos de Laços, mídia em quarentena (com remoção binária de EXIF), denúncias/recursos, DSAR anti-ressurreição, painel administrativo com MFA/RBAC e infraestrutura Terraform isolada em `sa-east-1` estejam estruturados e parcialmente testados localmente, o lançamento no Brasil permanece **estritamente bloqueado** por requisitos técnicos, operacionais e jurídicos obrigatórios ainda pendentes.

## 2. Bloqueios Obrigatórios (Gates para Liberação)

| Gate | Situação Atual | Critério para Desbloqueio |
| :--- | :--- | :--- |
| **1. Prova Técnica Física BLE (Etapa 2)** | `BLOQUEADO` | Executar matriz completa (iOS↔iOS, Android↔Android, pares mistos) em aparelhos físicos e comprovar entrega real BLE sem fallback em nuvem. |
| **2. App Flutter completo + Acessibilidade real** | `PENDENTE` | Implementar as 32+ telas, validar WCAG 2.2 AA com VoiceOver/TalkBack, texto a 200%, aparelhos pequenos e licenças/SVGs finais de Cacau e Mel. |
| **3. ECA Digital (Lei 15.211/2025 + Decreto 12.880/2026)** | `BLOQUEADO` | Vigente desde 17/03/2026. Contratar e integrar aferição confiável de idade 18+ (autodeclaração é insuficiente) e validar impacto do apelo visual das capivaras com jurídico brasileiro. |
| **4. LGPD + ANPD (Res. 15/2024 e 19/2024) + STF Art. 19** | `BLOQUEADO` | Definir Pessoa Jurídica operadora (CNPJ), nomear Encarregado (DPO), aprovar RIPD/ROPA, revisar minutas jurídicas, assinar CPCs para eventuais subprocessadores fora do Brasil e instituir operação de moderação diligente conforme tese do STF (jun/2026). |
| **5. Revisão Independente de Segurança e Privacidade** | `PENDENTE` | Auditoria independente de criptografia (Ed25519/X25519/AES-GCM), pentest mobile/API/admin e validação de failover/backup em `staging`. |
| **6. Operação de Moderação, Suporte e Autorização** | `PENDENTE` | Nomear equipe real de moderação/suporte (incluindo especialista para urgências/menores), publicar canais de contato e obter autorização explícita do proprietário. |

> **Observação:** O modo namoro permanece bloqueado no servidor (`DATING_MODE_ENABLED=false`) e fora do escopo do piloto inicial.
