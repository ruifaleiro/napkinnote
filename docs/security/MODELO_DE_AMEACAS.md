# Modelo de Ameaças e Mapeamento OWASP — Napkin Note

> Baseado em STRIDE + ameaças específicas de redes por proximidade + OWASP MASVS v2 e ASVS v4.0.3.

## 1. Limites de Confiança (Trust Boundaries)

1. **TB-1 (Hardware/SO ↔ App Mobile):** Dispositivo pode estar com root/jailbreak, BLE pode ser farejado por terceiros próximos, capturas de tela não são impedíveis tecnicamente (devem ser explicadas ao usuário).
2. **TB-2 (Enlace BLE ↔ Aparelho Receptor):** Meio físico compartilhado; atacantes próximos podem tentar escutar anúncios, retransmitir (replay) pacotes ou injetar payloads adulterados.
3. **TB-3 (App ↔ API de Borda):** Clientes são não confiáveis; todo controle de elegibilidade, idade, bloqueio, limite de 1 primeiro recado e moderação é imposto no servidor.
4. **TB-4 (API ↔ Painel Administrativo):** Operadores humanos possuem acesso a evidências de denúncias; risco de acesso interno indevido mitigado por MFA obrigatório, RBAC segregado, justificativa e auditoria imutável.
5. **TB-5 (API ↔ Fornecedores Externos / IA):** Conteúdo de usuário é entrada não confiável (*prompt injection*), sem acesso a ferramentas; vedado treinamento com dados de usuários.

---

## 2. Matriz de Ameaças e Controles

| ID | Ameaça | Categoria | Severidade | Controle Técnico / Operacional | Teste / Evidência |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **TH-01** | **Perseguição / rastreamento por proximidade (stalking)** | Privacidade / Divulgação | Crítica | Presença desligada na abertura; célula aproximada de baixa precisão sem mapa/distância/RSSI; ordenação neutra; tokens BLE rotativos opacos (rotação a cada 5 min) sem metadados de perfil; sem histórico de visitas; alerta de reidentificação em áreas vazias (não listar se confiança insuficiente). | `api.slice1.test.ts` (sem RSSI/coordenadas; pausa imediata; expiração) |
| **TH-02** | **Reenvio (replay) ou entrega cruzada via BLE** | Spoofing / Tampering | Crítica | Token Ed25519 de uso único vinculado a `(messageId, senderSessionId, recipientSessionId, sha256(body), expiresAt)`; canal X25519 + AES-256-GCM; tabela de `consumed_authorizations` e deduplicação no receptor. | `ble-protocol.test.ts` (replay rejeitado; texto alterado rejeitado; destinatário errado rejeitado) |
| **TH-03** | **Contorno da moderação (envio BLE direto sem revisão)** | Tampering / Abuso | Crítica | Receptor **recusa** qualquer pacote sem assinatura Ed25519 válida do servidor cuja chave pública é pinada/rotacionada com controle, e cujo hash não coincida exatamente com o texto recebido. | `ble-protocol.test.ts` (payload sem assinatura ou adulterado descartado) |
| **TH-04** | **Bypass de bloqueio por queda de cache ou corrida** | Elevation / Race | Crítica | Fonte de verdade de bloqueios no PostgreSQL (nunca apenas Redis); verificação transacional no envio, recebimento e descoberta; bloqueio local imediato offline no aparelho; impedimento bidirecional e silencioso. | `api.slice1.test.ts` (bloqueio bidirecional silencioso; bloqueio durante envio) |
| **TH-05** | **Assédio por insistência ou spam em massa** | Abuso / DoS | Alta | Regra de 1 primeiro recado por dupla até resposta (inclusive entre sessões); recusa impede nova tentativa sem revelar motivo; rate limits por conta/operação; bloqueio de links/telefones/anexos no piloto. | `api.slice1.test.ts` (limite 1 primeiro recado; recusa persistente; links bloqueados) |
| **TH-06** | **Contas falsas, reincidência e acesso de menores** | Spoofing / Proteção Infantil | Crítica | Identidade interna persistente separada do apelido público; credencial verificada + verificação etária 18+ obrigatória antes de entrar no Círculo; bloqueio de descoberta em caso de dúvida etária; modo namoro bloqueado no servidor. | `api.slice1.test.ts` (conta sem 18+ bloqueada no Círculo) |
| **TH-07** | **Roubo de conta / sequestro de sessão** | Spoofing | Alta | Provedor de autenticação padrão (OIDC/OAuth2 + PKCE), tokens em Keychain/Keystore, revogação de sessões, recuperação segura sem expor existência de conta, rotação de refresh tokens. | Etapa 3 (suíte `auth`) |
| **TH-08** | **Acesso interno indevido a denúncias** | Divulgação / Insider | Alta | Painel separado, MFA obrigatório, segregação de funções (suporte ≠ moderação ≠ auditoria ≠ infra), evidência mínima, visualização sob motivo registrado e trilha de auditoria append-only. | Etapa 3 (testes RBAC/auditoria) |
| **TH-09** | **Vazamento de recados ou fé em logs/telemetria/SDKs** | Privacidade | Alta | Proibição contratual e técnica de gravar corpo de recados temporários em logs/filas genéricas; preferência devocional estritamente local; zero SDKs de adtech/analytics comportamental no piloto; sanitizador de logs. | `api.slice1.test.ts` (auditoria de logs sem corpo de recado) + `check-secrets.ts` |
| **TH-10** | **Falha da moderação ou internet ausente causando entrega não moderada** | Fail-open | Crítica | Política **fail-closed**: se moderação estiver indisponível ou incerta, recado vai para quarentena (`HELD`) ou falha sem envio; proibido redirecionar recado BLE silenciosamente pela nuvem. | `api.slice1.test.ts` (moderação fora do ar retém/bloqueia envio) |
| **TH-11** | **Prompt injection contra moderador de IA** | Tampering | Alta | Texto de usuário encapsulado como dado não confiável, zero acesso a ferramentas, saída validada por esquema estrito + regras determinísticas locais e de servidor sempre ativas antes e depois. | Etapa 3 (testes adversariais de moderação) |

---

## 3. Mapeamento OWASP MASVS v2 e ASVS v4.0.3

| Controle OWASP | Requisito Aplicado na Napkin Note | Implementação / Etapa |
| :--- | :--- | :--- |
| **MASVS-STORAGE-1** | Armazenar tokens de sessão e chaves privadas efêmeras apenas em Keychain (iOS) / Keystore (Android). | Arquitetura mobile (Etapa 1/3) |
| **MASVS-STORAGE-2** | Não vazar texto de recados em notificações bloqueadas, snapshots de app switcher ou logs. | Política de push sem prévia + flag de privacidade (Etapa 1/3) |
| **MASVS-CRYPTO-1 / 2** | Usar apenas primitivas estabelecidas (Ed25519, X25519, HKDF-SHA256, AES-256-GCM); sem criptografia própria. | `packages/ble-protocol` (Etapa 1 — implementado e testado) |
| **MASVS-NETWORK-1** | TLS 1.3 obrigatório para toda comunicação com a API; zero cleartext HTTP em produção. | Config de rede mobile + IaC (Etapa 3) |
| **MASVS-PRIVACY-1 / 2 / 3** | Permissões contextuais separadas (localização aproximada somente em uso + BLE), minimização de dados, sem rastreadores. | Fluxo de permissões (Tela 05) + arquitetura de célula (Etapa 1/3) |
| **ASVS 2.x (Auth)** | Autenticação padrão, MFA obrigatório no painel admin, revogação imediata de sessões. | Módulo `auth` (Etapa 1/3) |
| **ASVS 4.x (Access Control)** | Autorização por recurso no servidor (IDOR impedido em perfis, fotos assinadas, laços, denúncias). | Módulo `api` (Etapa 1/3) |
| **ASVS 5.x (Validation)** | Normalização Unicode (NFC), contagem por grafemas (`Intl.Segmenter`), bloqueio de links/contatos, limites estritos de payload. | Módulo `moderation` (Etapa 1 — implementado e testado) |
| **ASVS 7.x (Logging)** | Trilha de auditoria resistente a alterações sem registrar corpo de recados temporários ou segredos. | Módulo `audit` + sanitizador (Etapa 1/3) |
