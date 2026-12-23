# DECISOES.md — Registro de Decisões e Premissas Reversíveis

> Toda decisão reversível é registrada aqui com data, justificativa e critério de revisão.
> Nenhuma decisão que envolva orçamento real, entidade operadora, publicação em lojas, fornecedores pagos, coleta de dados reais ou ativação do modo namoro será aplicada sem autorização explícita do proprietário.

---

## 1. Inventário de Anexos e Lacunas

| Anexo | Status na leitura | Observações e direitos |
| :--- | :--- | :--- |
| `Napkin_Note_Prompt.md` | Lido integralmente (124 linhas) | Documento mestre vinculante de engenharia, propósito, segurança e compliance. |
| `Napkin_Note_Plano_Visual.pdf` | Lido integralmente (18 páginas) | Define identidade Marca 06, paleta, tipografia, 4 abas, propósito cristão acolhedor, regras de moderação/proteção e critérios de validação. |
| `Napkin_Note_Prototipo.pdf` | Lido integralmente (32 telas) | Orienta jornadas e copy. Todos os textos de "simulação", protocolos de exemplo (`R-012`, `D-024`) e botões de teste serão removidos do produto real. |
| `Napkin_Note_06.svg` | Lido e copiado para `assets/brand/` | Marca oficial "06 · The Connected Folds" (1620×1044, viewBox `960 480 270 174`). |
| `Nappi.svg` | Lido e copiado para `assets/brand/` | Personagem original Nappi (capivarinha com guardanapo "A little note for you!"). |
| `Notty.svg` | Lido e copiado para `assets/brand/` | Personagem original Notty (capivarinha com guardanapo "For Nappi"). |
| Variantes **Cacau** e **Mel** | **SVGs criados e integrados (`assets/brand/Cacau.svg` e `Mel.svg`)** | Derivados fielmente da linguagem vetorial de `Nappi.svg` e `Notty.svg` (Cacau em pelagem chocolate com lencinho lilás `#623589`; Mel em pelagem dourada com brotinho verde da plantinha). Integrados ao Flutter e validados em `check:contracts` e `widget_test.dart`; reversíveis caso o proprietário forneça novas ilustrações autorais no futuro. |
| Fontes **Nunito** e **Caveat** | Licença verificada (OFL 1.1) | Ambas são Google Fonts sob SIL Open Font License 1.1 (uso comercial e distribuição embutida permitidos, preservando o arquivo `OFL.txt`). Aguardando bundling no app Flutter quando o SDK estiver disponível. |
| Foto exemplo da caneca (Tela 04/08) | **Uso apenas de referência** | Presente apenas no PDF do protótipo; não será incluída no aplicativo real sem comprovação de autoria/licença ou substituição por ilustração vetorial própria. |

---

## 2. Decisões Técnicas Reversíveis (Etapa 1)

### ADR-001: Stack Mobile — Flutter + Integrações Nativas Swift (CoreBluetooth) e Kotlin (Android BLE)
- **Status:** Proposta adotada para o piloto (reversível após Prova Física BLE da Etapa 2).
- **Justificativa:**
  - Uma única base de UI garante fidelidade rigorosa ao visual de papel/cantos dobrados, acessibilidade (Semantics/VoiceOver/TalkBack, Dynamic Type, `MediaQuery.disableAnimations`), i18n PT-BR/EN-US e consistência nas 32+ telas em Android e iOS.
  - O transporte BLE **não** dependerá de plugins comunitários genéricos para o fluxo crítico: usará **Platform Channels dedicados** (`org.napkin.note/ble_transport`) implementados diretamente em **Swift (CoreBluetooth `CBPeripheralManager` + `CBCentralManager`)** e **Kotlin (`BluetoothLeAdvertiser` + `BluetoothLeScanner` + `BluetoothGattServer` + `BluetoothGatt`)**, dando controle total sobre MTU, fragmentação, rotação de UUID/token opaco, estado em primeiro plano e desconexão imediata.
- **Condição de revisão:** Caso a Prova Técnica em dispositivos físicos (Etapa 2) revele limitações insuperáveis do bridge Flutter em algum par iOS↔Android, os módulos Swift e Kotlin já estarão isolados e reutilizáveis em apps 100% nativos.

### ADR-002: Arquitetura de Backend — Monólito Modular TypeScript vs. Microsserviços
- **Alternativa A (Escolhida):** **Monólito Modular em TypeScript (Node.js 22+)** com módulos isolados por domínio (`auth`, `presence`, `moderation`, `notes`, `bonds`, `safety`), **PostgreSQL gerenciado (Multi-AZ)** como fonte de verdade persistente, **Redis (Multi-AZ)** exclusivamente para presença efêmera com TTL e rate limiting, **fila durável** (SQS/Cloud Tasks ou pg-boss no piloto) para tarefas assíncronas (mídia, auditoria, retenção), **object storage privado** (S3/R2 com quarentena) e **painel web separado** para moderação/operação.
  - *Prós:* menor custo fixo, transacionalidade ACID para resolver corridas (convite × bloqueio × saída × expiração), deploy simples, baixa latência, execução local reproduzível sem orquestração pesada.
  - *Riscos:* acoplamento acidental entre módulos se limites não forem respeitados (mitigado por arquitetura hexagonal: `domain` / `ports` / `adapters`).
- **Alternativa B (Descartada para o piloto):** Microsserviços em Kubernetes (EKS/GKE) com mensageria Kafka e bancos separados por serviço.
  - *Prós:* escala independente por domínio em volumes muito altos (>500k MAU).
  - *Contras:* custo fixo 4x–6x maior no piloto, maior superfície de ataque, complexidade operacional e transações distribuídas (Sagas) propensas a inconsistência em regras críticas como bloqueio durante envio.
- **Regra inegociável de confiabilidade:** A indisponibilidade do Redis **jamais** pode liberar um bloqueio. Toda verificação de bloqueio consulta PostgreSQL (fonte de verdade) ou falha fechada (*fail-closed*).

### ADR-003: Separação Estrita entre Adaptadores Reais e Simulados
- **Decisão:** Todas as fronteiras de infraestrutura (`StoragePort`, `PresenceStorePort`, `BleTransportPort`, `ModerationProviderPort`, `ClockPort`) possuem interfaces explícitas.
- **Execução local atual (Etapa 1):**
  - Adaptadores em memória (`InMemoryStorageAdapter`, `InMemoryPresenceAdapter`) e barramento BLE instrumentado em processo (`SimulatedBleAirAdapter`) permitem executar e testar toda a máquina de estados, criptografia de canal, fragmentação, deduplicação e falhas sem Docker/dispositivos físicos.
  - Adaptadores reais (`PostgresStorageAdapter`, `RedisPresenceAdapter`, `NativeBleTransport` Swift/Kotlin) vivem em diretórios separados e **nunca** silenciosamente substituem o canal BLE por envio em nuvem.

### ADR-004: Criptografia de Canal BLE e Autorização de Envio (Sem Criptografia Própria)
- **Decisão:** Utilizar exclusivamente primitivas padronizadas e consolidadas (OpenSSL/Node `crypto`, CryptoKit no iOS, Tink/BouncyCastle/AndroidX Crypto no Android):
  - **Autorização de envio de uso único (Server → Sender → Receiver):** Token estruturado assinado com **Ed25519** pelo servidor após aprovação da moderação, contendo `authorizationId`, `messageId`, `senderSessionId`, `recipientSessionId`, `circleCellHash`, `sha256(normalizedBody)`, `issuedAt` e `expiresAt` (60s).
  - **Proteção do canal BLE (Sender ↔ Receiver):** Acordo de chave efêmero por sessão usando **X25519 (ECDH)** + derivação **HKDF-SHA256** (RFC 5869) com contexto vinculando os IDs de sessão + cifragem autenticada **AES-256-GCM** (com `nonce` único de 96 bits e AAD contendo cabeçalho imutável da autorização).
  - **Transparência:** O servidor recebe o texto em claro via TLS para moderação antes de emitir o token Ed25519. Portanto, o app **nunca** promete criptografia ponta a ponta perante o moderador; promete proteção em trânsito (TLS no servidor + AES-256-GCM no enlace BLE) e integridade verificada no receptor.

### ADR-005: Parâmetros Iniciais Ajustáveis do Piloto
| Parâmetro | Valor Inicial | Origem | Reversível? |
| :--- | :--- | :--- | :--- |
| Duração da sessão no Círculo | 30 minutos (`1800s`) | Prompt §2 / Plano Visual p. 08 | Sim (config servidor) |
| Limite de tamanho do recado | 180 grafemas Unicode | Prompt §2, §4 / Plano Visual p. 09 | Sim (config servidor) |
| TTL de heartbeat de presença | 90 segundos | Prompt §3.3 | Sim (config servidor) |
| Tolerância para presença obsoleta | 30 segundos após expiração | Prompt §3.3 | Sim (medição na Etapa 2) |
| Validade do token de envio BLE | 60 segundos, uso único | Prompt §3.4 | Sim (config servidor) |
| Modo Namoro (`DATING_MODE_ENABLED`) | `false` (bloqueado no servidor) | Prompt §2 | Somente com aprovação formal |
| Faixa etária do piloto | 18+ com verificação obrigatória | Prompt §2, §7 | Somente após validação jurídica |
| Reflexões cristãs | Privadas, opcionais, desligadas por padrão, preferência local | Prompt §2 / Plano Visual p. 06 | Princípio estrutural |

### ADR-006: Preservação do Repositório e Organização Local
- **Decisão:** O diretório pai (`...\Revisar`) contém arquivos de outro contexto (consultas SQL, CSVs e `ssms-android`). Para preservá-los intactos, o projeto **Napkin Note** foi inicializado em subdiretório isolado `napkin-note/` com repositório Git próprio (`main`).

### ADR-007: Três Tipos de Laços, Exclusividade 1:1 do Romance, Limite de 3 Candidatos e Gamificação "Regar a Plantinha"
- **Status:** Aprovada pelo proprietário em 2026-12-20 (implementada no domínio/backend; modo Romance segue controlado por feature flag de servidor `DATING_MODE_ENABLED` até gates jurídicos/etários de produção).
- **Regras vinculantes:**
  1. **Laço Casual (`CASUAL`):** temporário, múltiplos permitidos; nasce no Círculo (proximidade física + reciprocidade + aceite mútuo). Ciclo de maturação: `7 dias` → renovação `+7 dias` → até `3 renovações de +15 dias` (`7d + 7d + 15d + 15d + 15d`), após o qual o par decide mutuamente firmar **Laço de Amizade** ou **Laço de Romance**.
  2. **Laço de Amizade (`FRIENDSHIP`):** múltiplos permitidos, renovação gentil a cada `30 dias`; **proibido trocar mensagens de conteúdo romântico**.
  3. **Laço de Romance (`ROMANCE` — namoro, noivado ou casamento):** **estritamente exclusivo (1:1)** por usuário. Ao ser firmado, cancela automaticamente quaisquer flertes pendentes dos dois com terceiros e **bloqueia toda e qualquer tentativa de terceiros enviarem mensagens de cunho romântico** a qualquer uma das duas pessoas (no Círculo ou em outros laços). Renovação a cada `30 dias` acompanhada de sugestões da Napkin Note para celebrar o relacionamento.
  4. **Flerte / Candidatos a Laço de Romance:** limite máximo de **3 contatos ativos em flerte** por usuário (somente sem Laço de Romance ativo). A sinalização discreta (`1`, `2` ou `3` candidatos — sem expor conteúdo nem identidades) aparece **exclusivamente em Laços Casuais entre usuários que estão flertando mutuamente**, antes da concretização de um Laço de Romance.
  5. **Gamificação "Regar a Plantinha do Relacionamento":** privada ao par e ao progresso pessoal (sem rankings públicos, sem curtidas públicas e sem qualquer vínculo com reflexões cristãs). Estágios: `SEMENTE` → `BROTO` → `FLOR` → `FRUTO`. Fortalece com recadinhos gentis (com teto diário anti-spam), conteúdo positivo (gratidão, encorajamento, celebração), reciprocidade e reconhecimento privado positivo de quem recebe; enfraquece gradualmente em vitalidade quando há ausência de recadinhos mútuos.

### ADR-008: Barrinhas de Progressão, 4 Tipos de Recadinho com Checagem Semântica e Motor Plugável de Regras
- **Status:** Aprovada pelo proprietário em 2026-12-21.
- **Regras vinculantes:**
  1. **Barrinhas de progressão (`0%–100%`):**
     - **Flerte:** visível para quem está flertando e para quem flerta ou deseja flertar com esse usuário (sem expor conteúdo nem identidades de terceiros).
     - **Amizade e Romance:** visíveis exclusivamente para os envolvidos em cada laço, exibindo estágio da plantinha, vitalidade e prazo até a renovação/celebração.
  2. **Escolha do tipo de recadinho no envio:** todo recadinho declara sua categoria (`FRIENDSHIP` Amizade, `FAMILY` Familiar, `FLIRT` Flerte ou `ROMANCE` Romance). A moderação/IA valida tanto a permissão da categoria no laço quanto a coerência semântica do texto (`CATEGORY_CONTENT_MISMATCH`), impedindo burlas.
  3. **Motor Configurável e Plugável de Regras (`config/business-rules.json` + `BusinessRulesRegistry`):** permite adicionar, alterar, desativar, remover e reverter regras e parâmetros de negócio de forma prática e auditada a qualquer momento, protegendo invariantes de segurança (`safetyInvariant: true`) contra remoção acidental.

### ADR-009: Som Oficial ("Fi-fí Alegre") e Ícone Oficial de Notificação (Carinha da Nappi)
- **Status:** Aprovados pelo proprietário em 2026-12-21.
- **Som oficial (`napkin_fifi`):** variação `capy_fifi_v2_alegre` (0,28s, síntese original livre de direitos autorais):
  - Android: `apps/mobile/android/app/src/main/res/raw/napkin_fifi.mp3`
  - iOS: `apps/mobile/ios/Runner/Resources/napkin_fifi.caf` (e `.wav`)
  - Flutter in-app: `apps/mobile/assets/audio/napkin_fifi.mp3`
- **Ícone oficial (`ic_stat_napkin`):** imagem monocromática oficial da carinha da Nappi fornecida pelo proprietário (`assets/notifications/ic_notification_nappi_official.png`), gerada com transparência RGBA para todas as 5 densidades Android (`drawable-mdpi` 24px até `drawable-xxxhdpi` 96px) e `apps/mobile/assets/notifications/ic_stat_napkin.png`.
- **Privacidade mantida:** Toda notificação push continua com texto genérico (sem prévia de recado, distância ou menção religiosa).

### ADR-010: Separação de Recadinhos por Tipo de Laço, Painel de Novos Laços com Código Efêmero e Envio Cadenciado
- **Status:** Aprovada pelo proprietário em 2026-12-22 após o primeiro envio físico bem-sucedido Android ↔ iPhone via Bluetooth.
- **Regras vinculantes:**
  1. **Separação por Laços:** a aba `Recados` concentra recadinhos efêmeros do Círculo (Bluetooth); a aba `Laços` separa os vínculos e seus cadernos de recadinhos por filtros (**Todos**, **Romance**, **Amizade**, **Casuais**) + painel **Novos Laços**.
  2. **Painel de Novos Laços (sem busca pública invasiva):** reúne (a) convites recebidos para aceitar/recusar, (b) pares recíprocos do Círculo prontos para virar Laço e (c) **Código de Convite Temporário de 6 caracteres** (validade de 10 minutos, uso único, sem expor telefone, e-mail ou diretório público; o resgate cria convite pendente para aceite mútuo).
  3. **Envio Cadenciado ("Ritmo de Guardanapo"):** a Napkin Note evita parecer um mensageiro instantâneo:
     - Parâmetros configuráveis via `config/business-rules.json` (`cadence.sameBondCooldownSeconds`, `cadence.maxUnansweredConsecutiveNotesPerBond`, `cadence.redirectToBondsAfterSend`), ajustáveis a qualquer momento sem alterar o núcleo.
     - No caderno do Laço não há barra fixa de chat contínuo: o envio usa um compositor dedicado de guardanapo e, após a entrega, redireciona automaticamente para a tela de **Laços** para a pessoa escolher com calma para qual Laço deseja escrever o próximo recadinho.
- **Ícone oficial do aplicativo:** logo oficial "N" em papel dobrado sobre fundo `#FFFAF4` gerada nas 5 densidades Android (`mipmap-*`) e nos 15 tamanhos iOS (`AppIcon.appiconset`).

### ADR-011: A Gavetinha de Recadinhos (Memória Local Cifrada com Busca)
- **Status:** Aprovada pelo proprietário em 2026-12-22.
- **Regras:**
  - Permite guardar recadinhos especiais dos **Laços aceitos** com 1 toque ("Guardar na gavetinha"), armazenados localmente com proteção cifrada no aparelho (`FlutterSecureStorage`), com busca instantânea por palavra ou apelido e filtros por tipo (`Todos`, `Romance`, `Amizade`, `Familiar`, `Casuais`).
  - Preserva integralmente a efemeridade do Círculo (§3.6) e remove automaticamente recados da gavetinha caso a conta associada seja bloqueada (§4).

### ADR-012: Animações Divertidas e Pitorescas da Nappi e do Notty na Entrega
- **Status:** Aprovada pelo proprietário em 2026-12-22.
- **Regras:**
  - Ao enviar um recadinho (Círculo ou Laço), Nappi ou Notty recebe o guardanapo e sai da tela em 4 variações divertidas (`hopDash` saltitando, `slideGlide` deslizando, `joySpin` pirueta alegre, `floatUp` flutuando).
  - Na tela de quem recebe, Nappi ou Notty entrega o recadinho em 4 chegadas pitorescas (`parachuteDrop` aterrissagem quicando, `peekABoo` espiadinha lateral, `skidStop` derrapada divertida, `popUp` salto surpresa).
  - Respeita rigorosamente `MediaQuery.disableAnimationsOf(context)` (WCAG 2.2 AA) e **nunca** aparece em telas de Proteção, Bloqueio ou Denúncia.

---

## 3. Decisões Pendentes de Confirmação do Proprietário (Gates antes de Produção)

Nenhuma destas opções foi ativada ou contratada:

1. **Entidade operadora (Pessoa Jurídica):** Razão social, CNPJ/EIN, sede, responsável legal e DPO/Encarregado (LGPD).
2. **Territórios de lançamento inicial:** Confirmação de qual estado/cidade do Brasil sediará o evento-piloto e quais estados dos EUA entrarão em ondas futuras (cada jurisdição tem gate próprio em `compliance/matriz.csv`).
3. **Orçamento aprovado e escolha de nuvem:** AWS (`sa-east-1` Brasil / `us-east-1` EUA) vs. Google Cloud (`southamerica-east1` / `us-east4`), mantendo isolamento estrito de dados por país (sem replicação automática transfronteiriça).
4. **Fornecedores externos:** Provedor de autenticação/verificação de contato, verificação etária 18+, revisão de mídia/IA (com contrato proibindo treinamento e definindo região), e-mail transacional, APNs/FCM.
5. **Prazos definitivos de retenção:** Retenção mínima para logs de acesso (Marco Civil da Internet — 6 meses), evidências de denúncia, registros de bloqueio, fotos aprovadas e solicitações de titulares.
6. **Ativação futura do modo Namoro:** Mantido `false` no servidor até aprovação específica de verificação etária, segurança, suporte e parecer jurídico por jurisdição.
7. **Contas de desenvolvedor e publicação:** Apple Developer Program, Google Play Console e canais públicos de suporte/privacidade.
