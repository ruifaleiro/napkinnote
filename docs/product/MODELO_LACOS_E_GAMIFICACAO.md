# Modelo dos 3 Tipos de Laços e Gamificação "Regar a Plantinha"

## 1. Máquina de Estados e Ciclo de Maturação

```mermaid
stateDiagram-v2
  [*] --> CirculoProximidade : Reciprocidade BLE
  CirculoProximidade --> LacoCasual_7d : Aceite mutuo (7 dias)
  LacoCasual_7d --> LacoCasual_14d : Renovacao mutua (+7 dias)
  LacoCasual_14d --> LacoCasual_15d_1 : Renovacao mutua (+15 dias #1)
  LacoCasual_15d_1 --> LacoCasual_15d_2 : Renovacao mutua (+15 dias #2)
  LacoCasual_15d_2 --> LacoCasual_15d_3 : Renovacao mutua (+15 dias #3)

  LacoCasual_15d_1 --> LacoAmizade_30d : Decisao mutua (so amizade)
  LacoCasual_15d_2 --> LacoAmizade_30d : Decisao mutua (so amizade)
  LacoCasual_15d_3 --> LacoAmizade_30d : Decisao mutua (so amizade)

  LacoCasual_15d_3 --> LacoRomance_30d : Flerte mutuo + Aceite mutuo + Exclusividade 1:1

  LacoAmizade_30d --> LacoAmizade_30d : Renovacao a cada 30 dias (sem conteudo romantico)
  LacoRomance_30d --> LacoRomance_30d : Renovacao a cada 30 dias com sugestoes de celebracao
```

## 2. Regras por Tipo de Laço

| Tipo de Laço | Quantidade por Usuário | Ciclo de Renovação | Conteúdo Romântico | Sinalização de Candidatos (1–3) |
| :--- | :--- | :--- | :--- | :--- |
| **Laço Casual (`CASUAL`)** | Múltiplos (temporário) | `7d` → `+7d` → `+15d` (até 3×) | Permitido apenas se flerte mútuo ativo e ambos livres de Laço de Romance | **Sim:** somente entre quem flerta mutuamente, exibindo ícone `1`, `2` ou `3` (zero conteúdo ou nomes) |
| **Laço de Amizade (`FRIENDSHIP`)** | Múltiplos | A cada `30 dias` | **Proibido** (retido pela moderação contextual com orientação gentil) | **Não exibido** |
| **Laço de Romance (`ROMANCE` — namoro, noivado, casamento)** | **Exclusivo: máximo 1** | A cada `30 dias` com sugestões de celebração da Napkin Note | Permitido exclusivamente entre o casal; **bloqueia** toda investida romântica externa de terceiros para ambos | **Não exibido** (outros flertes são encerrados automaticamente) |

## 3. Gamificação Saudável — "Regar a Plantinha do Relacionamento"

- **Princípio inegociável:** Progresso privado do par e pontuação pessoal de cultivo — **sem rankings públicos, sem curtidas públicas, sem disparos em massa e sem qualquer relação com preferências devocionais**.
- **Estágios da Plantinha:**
  - `SEMENTE` (*Seed*): `0–24` pontos de cultivo
  - `BROTO` (*Sprout*): `25–59` pontos de cultivo
  - `FLOR` (*Bloom*): `60–99` pontos de cultivo
  - `FRUTO` (*Fruit*): `100+` pontos de cultivo
- **Como fortalece (regas):**
  - Envio de recadinho aprovado no laço: `+4 pts` (com teto anti-spam de **3 regas pontuáveis por dia por laço**).
  - Bônus de conteúdo positivo (`GRATITUDE`, `ENCOURAGEMENT`, `CELEBRATION`, `CARE`): `+3 pts`.
  - Bônus de reciprocidade (quando o recadinho responde à outra pessoa): `+3 pts`.
  - Reconhecimento privado positivo de quem recebe (`WARMED_MY_HEART`, `GRATEFUL`, `ENCOURAGING`): `+5 pts` (e fortalece a pontuação pessoal de cuidado de quem enviou!).
  - Celebração de renovação de 30 dias (Amizade ou Romance): `+10 pts` e vitalidade restaurada para `100`.
- **Como enfraquece:**
  - Vitalidade varia de `0` a `100` (inicia em `60`).
  - Após `3 dias` sem recadinhos entre os dois, a vitalidade cai `8 pontos/dia` de inatividade; abaixo de `40`, entra em estado gentil `NEEDS_WATERING` ("Sua plantinha sente falta de um recadinho").
  - Ao voltarem a trocar recadinhos, a vitalidade se recupera (`+12` por rega, `+8` por reação positiva) sem punições definitivas.
