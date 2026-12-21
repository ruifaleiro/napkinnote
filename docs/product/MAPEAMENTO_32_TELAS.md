# Mapeamento das 32 Telas do Protótipo e Fluxos Adicionais Obrigatórios

> Fonte: `Napkin_Note_Prototipo.pdf` (32 telas) e `Napkin_Note_Plano_Visual.pdf` (18 páginas).
> **Regra obrigatória:** Todos os dados de exemplo ("Lia", "Sol", "Bia", "Teo"), protocolos fictícios (`R-012`, `D-024`), permissões simuladas e botões de teste ("Simular...", "Ver cenário...", "Testar texto inadequado") **desaparecem do produto real**.

## 1. Mapeamento das 32 Telas

| # | Tela no PDF | Rota Mobile | Aba / Fluxo | Estado Principal | APIs / Serviços Envolvidos | Ajustes para Produto Real |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 01 | Prévia / Abertura | `/welcome` | Onboarding | Não autenticado / 1º acesso | — | Remover aviso de protótipo e botão "Ver círculo de exemplo"; exibir CTA "Começar" e "Já tenho conta". Marca 06 + Nappi & Notty. |
| 02 | Boas-vindas / Acordo | `/onboarding/covenant` | Onboarding | Aceite de princípios e termos | `POST /v1/consents` | Remover "• simulação"; vincular a versões reais dos Termos, Privacidade e Diretrizes; registrar consentimento versionado. |
| 03 | Qual é a sua capivarinha? | `/onboarding/profile/avatar` | Onboarding | Seleção de avatar + apelido | `PUT /v1/profile` | Campo editável real de apelido (moderado), seleção entre Nappi/Notty/Cacau/Mel, intenção inicial fixa em Amizade (Namoro só se flag servidor ativa). |
| 04 | Um detalhe seu | `/onboarding/profile/detail-photo` | Onboarding | Foto opcional de detalhe | `POST /v1/media/detail-photo` | Upload real com recorte quadrado, remoção de EXIF, descrição acessível (alt text) e envio para quarentena/moderação. Sem foto de exemplo de terceiros. |
| 05 | Quer aparecer por perto? | `/circle/permissions` | Círculo | Pedido contextual separado | `POST /v1/circle/sessions` | Pedir permissões **separadamente** (1º Localização aproximada em uso, 2º Bluetooth); remover "Simular permissões" e link "Ver falha". |
| 06 | Você está fora do círculo | `/circle/paused` | Círculo | Presença pausada / negada | `DELETE /v1/circle/sessions/:id` | Explicar que Laços continuam disponíveis; remover "de exemplo"; oferecer "Entrar no círculo" e "Ir para Laços". |
| 07 | Quem está por aqui? | `/circle` | Círculo | Presença ativa (lista neutra) | `POST /v1/circle/nearby`, `POST /v1/circle/sessions/:id/heartbeat` | Lista em ordem neutra (sem distância/RSSI); timer real restante; remover "Simular fim do círculo" e trocar por "Sair do círculo". |
| 08 | Perfil do Círculo (Sol) | `/circle/peer/:sessionId` | Círculo | Visualização de perfil autorizado | `GET /v1/circle/peers/:sessionId` | Exibir foto de detalhe **somente se aprovada** via URL assinada curta; mostrar se aceita 1º recado (sem revelar recusa/bloqueio). |
| 09 | Novo Recado | `/circle/peer/:sessionId/compose` | Círculo | Composição (180 grafemas) | `POST /v1/notes/authorize` | Editor real com contador por grafemas Unicode, alternância Caveat/Nunito, sugestão gentil editável, aviso explícito de moderação; remover "Testar texto inadequado". |
| 10 | Chegou ao aparelho (Entrega) | `/circle/delivery/:messageId` | Círculo | `DELIVERED_TO_DEVICE` (ACK BLE) | `POST /v1/notes/receipts` | Notty ilustra entrega confirmada pelo aparelho (não "lido"); remover botões de simulação. |
| 11 | Entrega não confirmada | `/circle/delivery/:messageId/unconfirmed` | Círculo | `UNCONFIRMED` / sem BLE / sem internet | — | Diferenciar causa real (BLE ausente, internet ausente para revisão, sessão encerrada); sem reenvio automático; botão "Verificar estado / Tentar novamente". |
| 12 | Vamos tentar de outro jeito? | `/moderation/held/:authorizationId` | Moderação | `HELD` (retido) | `POST /v1/moderation/appeals` | Mostrar motivo privado, trecho apontado e sugestão gentil editável; opções Reescrever, Pedir revisão humana ou Descartar. |
| 13 | Sua caixa (Recados) | `/notes` | Recados | Lista separada: Respostas vs 1º Recados | Local (BLE efêmero da sessão) | Sem confirmação de leitura; prévia oculta em notificações; botão para aba Laços. |
| 14 | Resposta recebida | `/notes/thread/:peerSessionId` | Recados | Conversa recíproca no círculo | `POST /v1/bonds/invites` | Liberar convite de Laço apenas após resposta recíproca; incluir "Bloquear ou denunciar". |
| 15 | Guardar este laço? | `/bonds/invite/:inviteId` | Laços | Convite único pendente | `POST /v1/bonds/invites/:id/respond` | Nappi + Notty juntos; explicar que histórico temporário expira e localização não acompanha; aceitar ou "Agora não". |
| 16 | Para depois de hoje (Laços) | `/bonds` | Laços | Lista de vínculos duradouros | `GET /v1/bonds` | Via internet, sem localização/telefone/nome civil; permitir silenciar, desfazer, bloquear ou denunciar. |
| 17 | O círculo fechou | `/circle/ended` | Círculo | Sessão expirada ou encerrada | `DELETE /v1/circle/sessions/:id` | Retirar perfis, recados temporários, rascunhos e convites pendentes; explicar limites de capturas de tela e evidências denunciadas. |
| 18 | Você decide o limite | `/safety/actions/:targetRef` | Proteção | Escolha entre bloquear ou denunciar | `POST /v1/safety/blocks` | Sem ilustrações festivas; linguagem direta; bloqueio imediato offline + sincronização prioritária. |
| 19 | O que aconteceu? (Denúncia) | `/safety/report/:targetRef` | Proteção | Seleção de motivo e evidência mínima | `POST /v1/safety/reports` | Lista completa de motivos (insistência/assédio, palavrão/ofensa, conteúdo sexual, exposição de dados, ameaça, pressão religiosa, suspeita de menor, outro) + prévia da evidência mínima. |
| 20 | Pessoa bloqueada | `/safety/blocked-confirmation` | Proteção | Bloqueio sem denúncia | — | Confirmar que a outra pessoa não é avisada; opção de também denunciar. |
| 21 | Perfil (aba) | `/profile` | Perfil | Hub de conta e preferências | `GET /v1/profile` | Expandir com: bloqueados, notificações, acessibilidade (fonte Caveat/Nunito), ajuda/suporte, privacidade, exportação e exclusão de conta. |
| 22 | Pedido registrado (Recurso) | `/moderation/appeal/:appealId` | Moderação | Recurso de texto retido | `GET /v1/moderation/appeals/:id` | Protocolo real gerado no servidor; aviso explícito de que aprovação após fim da sessão **não** dispara envio automático. |
| 23 | Perfil de exemplo (Bia) | Consolidada na rota `/circle/peer/:sessionId` | Círculo | Perfil sem foto de detalhe | `GET /v1/circle/peers/:sessionId` | Unificada à tela 08 tratando foto opcional e interesses dinâmicos. |
| 24 | Perfil de exemplo (Teo) | Consolidada na rota `/circle/peer/:sessionId` | Círculo | Perfil com intenção mútua | `GET /v1/circle/peers/:sessionId` | Unificada à tela 08; abertura a namoro só exibida se flag do servidor ativa **e** escolha mútua dos dois adultos. |
| 25 | Primeiro recado recebido | `/notes/first/:messageId` | Recados | Leitura de 1º recado | `POST /v1/notes/decline`, `POST /v1/notes/authorize` | Permitir responder (com texto livre moderado ou resposta rápida) ou "Deixar passar" (recusa definitiva silenciosa) + "Bloquear ou denunciar". |
| 26 | Nova conversa no Laço | `/bonds/:bondId/chat` | Laços | Mensagens pela internet | `GET/POST /v1/bonds/:bondId/messages` | Mesmo motor de moderação; sem histórico da sessão BLE; ações: silenciar, desfazer, bloquear, denunciar. |
| 27 | Recado enviado (Laço) | Estado inline em `/bonds/:bondId/chat` | Laços | `SENT_TO_SERVER` | `POST /v1/bonds/:bondId/messages` | Deixar claro que o serviço recebeu (sem recibo de leitura). |
| 28 | Desfazer o laço? | `/bonds/:bondId/unbond` | Laços | Confirmação de encerramento | `DELETE /v1/bonds/:bondId` | Explicar diferença entre desfazer laço e bloquear. |
| 29 | Denúncia registrada | `/safety/report/:reportId/confirmed` | Proteção | Confirmação real do servidor | `POST /v1/safety/reports` | **Só exibir após confirmação real do servidor** (nunca otimista); protocolo real; canal de acompanhamento na área de ajuda. |
| 30 | Uma pausa para o coração | `/profile/inspiration` | Perfil | Reflexão cristã opcional | **Local** (catálogo estático/local) | Inicialmente desligada; preferência salva localmente; zero telemetria individual; orientação de pedir permissão antes de orar por alguém. |
| 31 | Resposta entregue (BLE) | Consolidada em `/circle/delivery/:messageId` | Recados | `DELIVERED_TO_DEVICE` (resposta) | `POST /v1/notes/receipts` | Unificada à tela 10 diferenciando primeiro recado de resposta. |
| 32 | Tudo certo (Recusa) | `/notes/declined` | Recados | Recusa silenciosa concluída | `POST /v1/notes/decline` | Confirmar que a outra pessoa não recebe aviso de recusa e não poderá tentar novamente; remover "nesta demonstração". |

---

## 2. Fluxos Necessários Ausentes do PDF (Acrescentados ao Escopo)

1. **Autenticação, Recuperação de Conta e Revogação de Sessões (`/auth/login`, `/auth/verify-contact`, `/auth/recover`, `/profile/sessions`):** Credencial verificada separada de identidade civil e apelido público.
2. **Verificação Etária 18+ e Recurso de Elegibilidade (`/auth/age-check`, `/auth/age-appeal`):** Evidência mínima de elegibilidade sem armazenar documento/selfie/data completa de nascimento; bloqueio de entrada no Círculo enquanto pendente ou em dúvida.
3. **Estados de Borda do Círculo:**
   - Círculo vazio ("O círculo está quietinho. Você pode voltar mais tarde." — Plano Visual p. 14).
   - Área incerta / sinal BLE perdido ("Não conseguimos confirmar a proximidade.").
   - Foto de detalhe em quarentena, reprovada (com motivo e opção de novo recorte/revisão) ou aprovada.
4. **Central de Privacidade e Direitos dos Titulares (`/profile/privacy`, `/profile/export`, `/profile/delete-account`):** Exportação de dados, revogação de consentimentos, oposição, exclusão de conta (com aviso transparente de retenção legal mínima de denúncias/bloqueios).
5. **Central de Ajuda, Suporte Pós-Saída e Bloqueados (`/profile/help`, `/profile/blocked`, `/profile/notifications`, `/profile/accessibility`):** Denúncia após saída do círculo, gestão de bloqueados, toggle de fonte legível (Nunito em vez de Caveat) e preferências de notificação (sempre sem prévia de texto, distância ou religião).
6. **Painel Administrativo e de Moderação (`apps/admin`):** Aplicação web isolada com MFA, filas por gravidade (urgência/ameaça iminente/menores/NCII separada de comuns), revisão de recursos, revisão de fotos em quarentena, DSARs e trilha de auditoria.
