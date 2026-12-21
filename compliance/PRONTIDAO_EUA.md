# Relatório de Prontidão para Lançamento — Estados Unidos (Por Mercado / Estado)

> **Data de emissão:** 2026-12-20
> **Decisão atual de lançamento nos Estados Unidos:** **BLOQUEADO (NO-GO) EM TODOS OS 50 ESTADOS E DC**

## 1. Princípio de Liberação Territorial
Conforme o Prompt Mestre (§7), a conformidade na Califórnia **não** cobre o país. Cada estado norte-americano e o Distrito de Columbia possuem gate independente e permanecem bloqueados enquanto houver incerteza material, ausência de revisão jurídica local ou pendência operacional.

## 2. Gates Federais Obrigatórios (Aplicáveis a Todos os Mercados EUA)

| Gate Federal | Status | Exigência Concreta |
| :--- | :--- | :--- |
| **COPPA Amended Rule (vigente 22/04/2026)** | `BLOQUEADO` | Parecer jurídico sobre risco de audiência mista / apelo dos mascotes, age-gating confiável, zero base biométrica e política escrita de retenção publicada. |
| **TAKE IT DOWN Act (vigente 19/05/2026)** | `BLOQUEADO` | Canal web público de notificação NCII, hash-matching de cópias conhecidas e operação garantida de remoção em ≤ 48 horas (multas FTC até US\$ 53.088/violação). |
| **18 USC §2258A (NCMEC / CyberTipline)** | `BLOQUEADO` | Registro formal como Electronic Service Provider (ESP) na NCMEC, equipe `SPECIALIST_CHILD_SAFETY` treinada e fluxo humano/jurídico aprovado (sem automação cega). |
| **ECPA / SCA & FTC Act §5** | `BLOQUEADO` | Validação jurídica do consentimento prévio de moderação e auditoria de todas as promessas de privacidade/segurança no app e nas lojas. |
| **Prova Física BLE + Segurança Independente + Lojas** | `BLOQUEADO` | Mesmos gates técnicos do Brasil + preparação para Apple Guideline 1.2 e Google Play Child Safety Standards. |

## 3. Situação por Bloco de Mercados Estaduais

| Bloco de Estados / Territórios | Status | Requisitos Específicos Pendentes |
| :--- | :--- | :--- |
| **Bloco 1 — Estados *All-Party Consent* + Biometria/Saúde Estrita** (`CA`, `IL`, `WA`, `TX`, `FL`, `PA`, `MA`, `MD`, `MT`, `NH`, `DE`, `CT`, `OR`, `NV`) | `BLOQUEADO` | Parecer específico sobre wiretapping (ex. CA CIPA §631) para moderação prévia de texto, confirmação contratual de zero biometria (IL BIPA / TX CUBI) e zero inferência de saúde (WA MHMDA / NV), mais requisitos CCPA/CPRA/estaduais (incluindo GPC se aplicável). |
| **Bloco 2 — Demais Estados com Lei Abrangente de Privacidade Vigente em 2026** (`VA`, `CO`, `UT`, `IA`, `NE`, `NJ`, `TN`, `MN`, `IN`, `KY`, `RI`) | `BLOQUEADO` | Checagem individual de limiares, tratamento de localização aproximada, prazos de DSAR/recurso e leis locais de redes sociais/menores vigentes. |
| **Bloco 3 — Estados com Leis Futuras ou Setoriais/Data Breach** (`LA`, `OK`, `AL`, `VT`, `NY`, `AK`, `AR`, `AZ`, `GA`, `HI`, `ID`, `KS`, `ME`, `MI`, `MO`, `MS`, `NC`, `ND`, `NM`, `OH`, `SC`, `SD`, `WI`, `WV`, `WY`, `DC`) | `BLOQUEADO` | Estatutos estaduais individuais (incluindo NY SHIELD e leis estaduais de proteção a menores/namoro, sujeitas a liminares/decisões judiciais em curso) marcados como `NAO_VERIFICADO_TEXTO_ESTADUAL_INDIVIDUAL` em `compliance/matriz.csv` — liberação estritamente vedada até parecer local. |

## 4. Recomendação de Onda de Lançamento (Após Desbloqueio Técnico e Jurídico)
1. **Onda 0:** Piloto fechado controlado no Brasil (1 cidade/evento parceiro, somente amizade, 18+ verificado).
2. **Onda 1 EUA:** Somente após consolidação do piloto BR, registro NCMEC, canal TAKE IT DOWN Act e parecer jurídico estadual selecionando 1–3 estados iniciais com escopo geográfico controlado.
