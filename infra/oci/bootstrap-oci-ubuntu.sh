#!/usr/bin/env bash
# Napkin Note — Script de preparação para Oracle Cloud Always Free (Ubuntu 22.04 / 24.04 ARM64 ou AMD64)
# Uso na VM Ubuntu recém-criada:
#   chmod +x infra/oci/bootstrap-oci-ubuntu.sh
#   ./infra/oci/bootstrap-oci-ubuntu.sh [opcional: seu-dominio.com.br] [opcional: seu-email@dominio.com]

set -euo pipefail

CUSTOM_DOMAIN="${1:-}"
ACME_EMAIL="${2:-}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

echo "==> [1/5] Atualizando pacotes e instalando Docker + Compose..."
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg iptables-persistent

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

sudo systemctl enable --now docker

echo "==> [2/5] Liberando portas 80 (HTTP/ACME) e 443 (HTTPS) no firewall interno da imagem Ubuntu OCI..."
# Imagens Ubuntu na Oracle Cloud possuem regra REJECT padrão no iptables além da Security List da VCN.
if ! sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
fi
if ! sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
fi
if ! sudo iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
fi
sudo netfilter-persistent save || true

echo "==> [3/5] Detectando domínio HTTPS..."
if [ -n "$CUSTOM_DOMAIN" ]; then
  DOMAIN="$CUSTOM_DOMAIN"
else
  PUBLIC_IP="$(curl -fsSL https://api.ipify.org)"
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  echo "    IP público detectado: $PUBLIC_IP"
  echo "    Domínio HTTPS gratuito configurado: $DOMAIN"
fi

ENV_FILE="$REPO_ROOT/infra/oci/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "==> [4/5] Criando $ENV_FILE..."
  cat > "$ENV_FILE" <<EOF
NAPKIN_DOMAIN=${DOMAIN}
CADDY_ACME_EMAIL=${ACME_EMAIL}
APP_REGION=BR-SP
NODE_ENV=staging
SEED_DEV_ACCOUNTS=false
DATING_MODE_ENABLED=false
EOF
  chmod 600 "$ENV_FILE"
else
  echo "==> [4/5] Mantendo $ENV_FILE existente."
fi

echo "==> [5/5] Compilando e iniciando Napkin Note API + Caddy HTTPS..."
cd "$REPO_ROOT"
sudo docker compose -f infra/oci/docker-compose.oci.yml --env-file infra/oci/.env up -d --build

echo ""
echo "================================================================"
echo " Napkin Note no ar na Oracle Cloud!"
echo " URL HTTPS da API: https://${DOMAIN}"
echo " Teste de saúde:   curl -i https://${DOMAIN}/v1/health"
echo "================================================================"
echo "Lembrete: confirme na Console da Oracle Cloud (VCN -> Security Lists -> Ingress Rules)"
echo "que as portas TCP 80 e TCP 443 estão liberadas para 0.0.0.0/0."
