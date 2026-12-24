# Guia Passo a Passo — Napkin Note na Oracle Cloud Always Free (São Paulo)

> **Custo:** R\$ 0,00/mês (camada *Always Free* da Oracle Cloud)
> **Finalidade:** Servidor HTTPS 24h na nuvem em **São Paulo (`sa-saopaulo-1`)** para testar o Napkin Note **na rua no 4G/5G** entre Android e iPhone sem depender do PC em casa.
> **Atenção:** Este ambiente é de **Beta Fechado (`NODE_ENV=staging`)**. Lançamento público em produção segue bloqueado até cumprir `compliance/PRONTIDAO_BRASIL.md`.

---

## Etapa 1 — Criar a conta Oracle Cloud Free Tier (São Paulo)
1. Acesse [cloud.oracle.com](https://www.oracle.com/br/cloud/free/) e clique em **Comece gratuitamente**.
2. Preencha seu e-mail e dados; em **Home Region (Região Principal)**, selecione **Brazil East (Sao Paulo)** (`sa-saopaulo-1`).
   - *Importante:* A *Home Region* não pode ser alterada depois — escolher São Paulo garante dados no Brasil e latência ~15 ms.
3. Cadastre um cartão de crédito válido para verificação anti-fraude (a Oracle faz uma pré-autorização simbólica estornada automaticamente; **não** faça upgrade para conta paga a menos que queira).

---

## Etapa 2 — Criar a Máquina Virtual (VM) Always Free
1. No menu lateral da Console OCI: **Compute → Instances → Create Instance**.
2. **Name:** `napkin-note-beta-sp`
3. **Image and shape:**
   - **Image:** clique em *Change image* → **Ubuntu** → **Canonical Ubuntu 24.04** (ou 22.04).
   - **Shape (escolha uma das opções Always Free):**
     - **Opção preferida (ARM64):** clique em *Change shape* → **Ampere** → **`VM.Standard.A1.Flex`** (*Always Free-eligible*) → configure **2 OCPUs e 12 GB de RAM** (ou 1 OCPU / 6 GB RAM).
     - **Se aparecer *"Out of capacity"* em São Paulo para Ampere:** selecione **AMD** → **`VM.Standard.E2.1.Micro`** (*Always Free-eligible*, 1 OCPU / 1 GB RAM — também roda nossa API + Caddy perfeitamente, já que o container usa menos de 120 MB de RAM!).
4. **Networking:** mantenha a VCN padrão e confirme que **"Assign a public IPv4 address"** está marcado.
5. **Add SSH keys:** clique em **Save private key** (salve o arquivo `.key` em local seguro no seu PC — você vai usar para conectar via PowerShell/SSH).
6. Clique em **Create** e aguarde o status ficar **Running** (verde). Anote o **Public IP address** (ex.: `129.148.XX.YY`).

---

## Etapa 3 — Liberar portas 80 e 443 no Firewall da Oracle (VCN Security List)
1. Na página da sua instância `napkin-note-beta-sp`, clique no link da **Subnet** (em *Primary VNIC*).
2. Clique na **Default Security List**.
3. Clique em **Add Ingress Rules** e adicione **2 regras**:
   - **Regra 1 (HTTP / validação Let's Encrypt):**
     - Source CIDR: `0.0.0.0/0`
     - IP Protocol: `TCP`
     - Destination Port Range: `80`
   - **Regra 2 (HTTPS da API):**
     - Source CIDR: `0.0.0.0/0`
     - IP Protocol: `TCP`
     - Destination Port Range: `443`
4. Salve as regras. *(A porta 22 SSH já vem liberada por padrão.)*

---

## Etapa 4 — Subir o Napkin Note na VM com 1 comando
1. No PowerShell do seu Windows, conecte na VM usando a chave privada baixada na Etapa 2:
   ```powershell
   ssh -i C:\caminho\para\sua-chave.key ubuntu@SEU_IP_PUBLICO
   ```
2. Dentro da VM Ubuntu, clone o repositório e rode o script pronto de instalação:
   ```bash
   git clone https://github.com/ruifaleiro/napkinnote.git
   cd napkinnote
   chmod +x infra/oci/bootstrap-oci-ubuntu.sh
   ./infra/oci/bootstrap-oci-ubuntu.sh
   ```
   - *Se o repositório no GitHub estiver privado:* gere um Personal Access Token (Fine-grained, leitura de `Contents`) no GitHub ou envie a chave SSH da VM para o GitHub antes do `git clone`.
   - *Sem precisar comprar domínio:* o script detecta automaticamente o IP público da VM (ex.: `129.148.42.10`) e configura **HTTPS Let's Encrypt grátis** em `https://129-148-42-10.sslip.io`!
   - *Se você já tiver domínio próprio* (com registro DNS `A` apontando para o IP da VM): rode `./infra/oci/bootstrap-oci-ubuntu.sh api.seudominio.com.br seu@email.com`.

3. Teste no navegador do celular (no 4G/5G!) se a API respondeu com cadeado HTTPS:
   ```text
   https://SEU-IP-COM-HIFENS.sslip.io/v1/health
   ```
   Você deve ver `"status": "ok"`, `"region": "BR-SP"` e `"storage": "file_durable_storage"`.

---

## Etapa 5 — Conectar seu Android e o iPhone da sua esposa
Você tem **duas opções**:

1. **Imediata (sem precisar reinstalar os apps hoje!):**
   - Abra o **Napkin Note** no Android e no iPhone → aba **Perfil** → **Diagnóstico API & Bluetooth (Teste)**.
   - Cole a URL HTTPS da sua Oracle Cloud (ex.: `https://129-148-42-10.sslip.io`) e toque em **Testar API e capacidade BLE**.
   - A URL fica **salva no aparelho** — podem sair na rua no 4G/5G e testar!
2. **Definitiva para os próximos builds:**
   - Me informe a URL `https://...` aqui no chat e eu disparo o GitHub Actions com `api_base_url` já embutido nos novos `.apk` e `.ipa` para qualquer amigo que instalar já entrar conectado direto!

---

## Atualização e Backup na VM
- **Atualizar para nova versão do código:**
  ```bash
  cd ~/napkinnote
  git pull origin main
  sudo docker compose -f infra/oci/docker-compose.oci.yml --env-file infra/oci/.env up -d --build
  ```
  *(Os dados de contas, bloqueios, Laços e recadinhos de Laço ficam salvos no volume Docker `napkin_api_data` em `/data/napkin-state.json` e são preservados automaticamente entre atualizações!)*
- **Ver logs seguros da API:**
  ```bash
  sudo docker logs -f napkin-note-api
  ```
