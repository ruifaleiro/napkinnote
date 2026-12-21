# Arquitetura e Fluxos de Dados — Napkin Note

## 1. Visão Arquitetural e Comparativo de Alternativas

### Comparativo para o Piloto e Escala Inicial (até 100k MAU)

| Dimensão | Alternativa A — Monólito Modular TypeScript + Postgres + Redis (Escolhida) | Alternativa B — Microsserviços em Kubernetes (EKS/GKE) + Kafka |
| :--- | :--- | :--- |
| **Serviços** | 1 API modular (HTTP + workers separados no mesmo código) + 1 Painel Admin isolado | 6+ serviços independentes + API Gateway + Service Mesh |
| **Consistência** | Transações ACID nativas no PostgreSQL para corridas (convite × bloqueio × saída × expiração) | Consistência eventual / Sagas distribuídas com maior risco de brecha em bloqueios |
| **Custo base (piloto)** | Baixo (~USD 180–350/mês em cloud gerenciada Multi-AZ por região) | Alto (~USD 900–1.800/mês só de plano de controle, nós e mensageria) |
| **Segurança operacional** | Superfície de rede menor, rotação de segredos centralizada, observabilidade direta | Maior complexidade de RBAC, políticas de rede e patches |
| **Risco principal** | Escalar worker de mídia/moderação junto com API → mitigado separando processo worker da API | Over-engineering atrasando a prova física BLE e elevando custo fixo |

**Decisão:** Adotar **Alternativa A** com fronteiras hexagonais (`domain` / `ports` / `adapters`), pronta para isolar módulos em serviços separados apenas se métricas reais de carga justificarem.

---

## 2. Diagrama de Arquitetura e Limites de Confiança

```mermaid
flowchart LR
  subgraph DeviceA["Aparelho A (Remetente - Zona Não Confiável)"]
    AppA["App Flutter (UI + Regras Locais + Preferência Devocional Local)"]
    BleA["Adaptador BLE Nativo (Swift/Kotlin)"]
    KeyA["Keychain / Keystore"]
  end

  subgraph DeviceB["Aparelho B (Destinatário - Zona Não Confiável)"]
    AppB["App Flutter (UI + Revalidação no Recebimento)"]
    BleB["Adaptador BLE Nativo (Swift/Kotlin)"]
    KeyB["Keychain / Keystore"]
  end

  subgraph Edge["Borda / TLS 1.3 + WAF + Rate Limit"]
    ApiGW["API Modular Napkin Note (TypeScript)"]
    AdminWeb["Painel Administrativo Separado (MFA Obrigatório)"]
  end

  subgraph DataPlane["Plano de Dados Regional (BR ou EUA — Sem Replicação Transfronteiriça)"]
    PG[("PostgreSQL Multi-AZ\n(Contas, Bloqueios, Laços, Denúncias, Auditoria)")]
    Redis[("Redis Multi-AZ\n(Presença Efêmera TTL + Rate Limit)")]
    Queue[("Fila Durável\n(Mídia, Recursos, Export/Exclusão)")]
    ObjQuarantine[("Bucket Privado Quarentena\n(Fotos Pendentes)")]
    ObjApproved[("Bucket Privado Aprovado\n(Acesso Assinado Temporário)")]
    KMS["KMS / Secrets Manager\n(Chaves Ed25519 + Criptografia em Repouso)"]
  end

  AppA -- "HTTPS/TLS: Presença (célula aproximada) + Revisão de Texto" --> ApiGW
  AppB -- "HTTPS/TLS: Presença + Verificação de Bloqueio/Recibo" --> ApiGW
  BleA <-- "BLE Direto (X25519 + AES-256-GCM + Token Ed25519)\nTexto aprovado entregue SEM fallback de nuvem" --> BleB
  ApiGW --> PG
  ApiGW --> Redis
  ApiGW --> Queue
  ApiGW --> KMS
  ApiGW --> ObjQuarantine
  ApiGW --> ObjApproved
  AdminWeb -- "HTTPS + MFA + RBAC Estrito" --> ApiGW
```

---

## 3. Fluxo de Dados do Envio de Recado no Círculo (Primeira Fatia)

```mermaid
sequenceDiagram
  autonumber
  participant A as Aparelho A (Remetente)
  participant API as API + Moderação
  participant PG as PostgreSQL (Bloqueios/Sessões)
  participant RD as Redis (Presença TTL)
  participant B as Aparelho B (Destinatário)

  Note over A,B: 1. Entrada consentida no Círculo (presença inicia desligada)
  A->>API: POST /v1/circle/sessions (célula aproximada calculada no aparelho, chave pública efêmera X25519)
  API->>PG: Valida conta ativa, idade 18+, consentimentos vigentes
  API->>RD: Registra sessão (TTL 30m) + heartbeat (TTL 90s) + token BLE rotativo opaco
  API-->>A: sessionId, rotatingBleToken, expiresAt

  Note over A,B: 2. Descoberta BLE (somente token opaco no anúncio — zero dados de perfil)
  B-->>A: Anúncio BLE (rotatingBleToken_B)
  A->>API: POST /v1/circle/nearby (cellId + lista de rotatingBleTokens detectados)
  API->>PG: Filtra bloqueios bidirecionais e elegibilidade (fail-closed)
  API->>RD: Confirma presença recente na mesma célula + ordenação neutra (nunca por RSSI)
  API-->>A: Lista neutra de perfis elegíveis (sem distância, mapa ou RSSI)

  Note over A,B: 3. Revisão obrigatória no servidor antes da transmissão BLE
  A->>API: POST /v1/notes/authorize (messageId idempotente, recipientSessionId, texto)
  API->>PG: Verifica sessão ativa dos dois, bloqueios, regra "1 primeiro recado por dupla", recusa prévia
  API->>API: Moderação PT-BR/EN-US (regras + contexto; incerteza ou falha => QUARENTENA)
  alt Aprovado
    API->>PG: Registra autorização de uso único (SEM armazenar corpo do recado em log/histórico)
    API-->>A: SendAuthorization (assinada com Ed25519, SHA-256 do texto, validade 60s, pubKey X25519 de B)
  else Retido / Quarentena
    API-->>A: status=HELD + motivo privado + sugestão gentil + opção de revisão humana
  end

  Note over A,B: 4. Entrega real pelo canal BLE (proibido fallback silencioso pela nuvem)
  A->>B: Pacotes BLE fragmentados (AES-256-GCM sobre chave X25519+HKDF + token Ed25519 + texto)
  B->>B: Remonta, decifra, verifica assinatura Ed25519, SHA-256, expiração, replay e bloqueio local
  B->>API: POST /v1/notes/receipts (confirmação de entrega idempotente + verificação de bloqueio/sessão)
  API->>PG: Marca autorização como consumida (uso único) e registra recibo sem corpo do recado
  B-->>A: ACK BLE autenticado (apenas "recebido pelo aparelho", NUNCA "lido")
```

---

## 4. Residência e Classificação de Dados

| Dado | Onde reside | Retenção / Descarte | Responsável | Observações de Privacidade |
| :--- | :--- | :--- | :--- | :--- |
| **Preferência de reflexão cristã** | Local no aparelho (`SharedPreferences`/Keychain) | Enquanto usuário mantiver | Usuário (local) | **Nunca** enviado para perfil, métricas, ads ou treinamento. |
| **Coordenadas GPS exatas / endereços MAC BLE / RSSI** | **Não armazenados** (descartados em memória no aparelho) | 0 s (não persistido) | App local | Apenas célula aproximada de baixa precisão é calculada no aparelho. |
| **Célula aproximada da sessão** | Redis (TTL curto) | Expira na saída ou em até 90s sem heartbeat (máx. 30m) | Serviço de Presença | Tratada como dado pessoal; nunca persiste histórico de trajetos. |
| **Corpo de recados temporários do Círculo** | Apenas em trânsito (TLS na revisão; BLE cifrado) e memória/storage efêmero local durante a sessão | Descartado imediatamente na saída de qualquer um dos dois ou expiração | Efêmero / Local | **Proibido** gravar em logs, filas genéricas ou histórico permanente. |
| **Rascunhos locais** | Apenas no aparelho | Descartado ao encerrar/expirar sessão | App local | Nunca reenviado automaticamente após expiração. |
| **Bloqueios bidirecionais** | PostgreSQL (fonte de verdade) + cache local criptografado no aparelho | Até desbloqueio explícito ou exclusão da conta (respeitando anti-abuso) | Módulo `safety` | Cache indisponível nunca pode liberar um bloqueio. |
| **Evidências de denúncia** | PostgreSQL / Bucket restrito com acesso auditado | Conforme política legal aprovada e retenção mínima | Equipe de Proteção | Somente trecho selecionado + metadados mínimos; acesso justificado. |
| **Contas, consentimentos versionados e elegibilidade 18+** | PostgreSQL regional (BR ou EUA) | Vida da conta + obrigações legais (sem data completa de nascimento/documento bruto) | Módulo `auth` | Sem replicação automática entre países. |
| **Fotos de detalhe** | Bucket privado Quarentena → Bucket privado Aprovado (recodificada, sem EXIF) | Removida na substituição/exclusão; cache invalidado no bloqueio | Módulo `media` | Sem rosto/selfie; não constitui base biométrica. |

---

## 5. Metas Iniciais de Confiabilidade (SLOs — Proposta para Validação)

| Métrica | Meta Inicial | Medição / Denominador |
| :--- | :--- | :--- |
| **Disponibilidade mensal da API** | 99,9% (≤ 43,2 min/mês de indisponibilidade) | Requisições autenticadas válidas (exclui `4xx` de cliente) |
| **Latência API (operações simples)** | p95 ≤ 400 ms | `GET /health`, `POST /circle/nearby`, `POST /safety/blocks`, `POST /notes/receipts` |
| **Latência Moderação** | Medida separadamente (meta inicial p95 ≤ 600 ms local / ≤ 1.500 ms com IA externa) | Chamadas `POST /notes/authorize` |
| **Latência & Taxa de Entrega BLE** | Medida separadamente na Prova Física (Etapa 2) | Pares elegíveis dentro do alcance em primeiro plano |
| **RPO (dados persistentes)** | ≤ 15 minutos | WAL archiving / PITR no PostgreSQL gerenciado |
| **RTO (dados persistentes)** | ≤ 2 horas | Restauração validada em zona saudável sem ressuscitar sessões expiradas, contas excluídas ou laços desfeitos |
