# Plano de Provisionamento, Dependências Externas e Reversão

> **Status:** `implementado sem teste` (aguarda `terraform`/`tofu` instalado e aprovação do proprietário; **nenhum recurso foi provisionado**).

## 1. Escolha de Nuvem e Alternativa Local/Multicloud
- **Nuvem primária proposta:** AWS (`sa-east-1` São Paulo para Brasil; `us-east-1` Virgínia para EUA) pela maturidade de KMS regional, RDS Multi-AZ, WAFv2 e disponibilidade local no Brasil.
- **Alternativa equivalente:** Google Cloud (`southamerica-east1` São Paulo / `us-east4` Virgínia) usando Cloud Run + Cloud SQL Multi-AZ + Memorystore + Cloud Armor + Cloud Storage.
- **Execução local reproduzível:** `docker-compose.yml` (PostgreSQL 16 + Redis 7) + adaptadores locais `InMemory` para desenvolvimento rápido sem custo.
- **Regra de residência:** Contas brasileiras residem apenas na pilha `br` e contas americanas apenas na pilha `us`. **Sem replicação automática transfronteiriça.** Roteamento feito por subdomínio regional (`api.br.napkin.example` / `api.us.napkin.example`) após descoberta de região da conta.

## 2. Dependências Externas e Política de Notificações
| Dependência | Papel | Requisitos de Contrato e Privacidade |
| :--- | :--- | :--- |
| **Identidade / Auth (OIDC)** | Verificação de contato e tokens (ex.: Cognito regional ou Auth0/Keycloak dedicado) | Sem compartilhamento publicitário; revogação imediata; MFA obrigatório para admin. |
| **Verificação Etária 18+** | Aferição proporcional à jurisdição (ECA Digital BR / leis estaduais EUA) | Retornar apenas atestado mínimo (`VERIFIED_18_PLUS`) + código de método; **sem** armazenar documento, selfie ou data de nascimento completa na Napkin Note. |
| **E-mail transacional** | Verificação de contato, recuperação de conta e resposta a DSARs (ex.: AWS SES regional) | Sem rastreamento de pixel; SPF/DKIM/DMARC estritos. |
| **Push (APNs / FCM)** | Avisar novo recado/laço/retorno de suporte | **Payload estritamente genérico:** ex. `"Você recebeu uma novidade na Napkin Note"`. **PROIBIDO** incluir texto privado, apelido sensível, distância, localização ou menção a religião. |
| **Revisão de Mídia / IA (opcional)** | Triagem contextual secundária e detecção de rosto/nudez/documentos em fotos | Contrato com **proibição expressa de treinamento**, região fixa, descarte imediato, zero acesso a ferramentas e sem constituição de base biométrica. |

## 3. Sequência de Provisionamento (Mediante Aprovação)
1. Criar conta AWS isolada por ambiente (`dev`, `staging`, `prod`) com SCP impedindo regiões não aprovadas.
2. Criar bucket S3 versionado/criptografado e tabela DynamoDB para estado remoto do Terraform.
3. Executar `terraform init`, `terraform validate` e `terraform plan -out=tfplan` revisado por 2 pessoas.
4. Aplicar `dev` → rodar testes automatizados → aplicar `staging` (dados 100% sintéticos) → validar failover/restore.
5. `prod` permanece com `enable_br_prod = false` e `enable_us_prod = false` até aprovação formal do proprietário e gates de compliance.

## 4. Plano de Reversão (Rollback)
- **Aplicação:** Deploy blue/green ou canary (10% → 50% → 100%); rollback imediato apontando o Target Group para a task definition anterior em < 2 minutos.
- **Banco de dados:** Migrações sempre retrocompatíveis (padrão *expand-and-contract* — nunca dropar coluna usada pela versão anterior na mesma release).
- **Emergência de proteção:** Acionar `POST /admin/infra/circle-entries { "suspended": true }` para pausar novas entradas no Círculo sem derrubar Laços, denúncias ou solicitações de titulares.
- **Infraestrutura (`dev`/`staging`):** `terraform destroy` remove integralmente os recursos efêmeros de teste; em `prod`, `deletion_protection = true` protege contra destruição acidental.
