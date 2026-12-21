# Orçamento Estimado — Napkin Note (Piloto, 10k MAU e 100k MAU)

> **Data de referência:** 2026-12-20
> **Taxa de câmbio referencial (para estimativa de planejamento):** USD 1,00 = BRL 5,50 *(sujeita à cotação do dia da contratação)*.
> **Transparência de fontes:** Valores de infraestrutura baseados em tabelas públicas de referência AWS (`sa-east-1` São Paulo e `us-east-1` Virgínia — https://aws.amazon.com/pricing/), contas de desenvolvedor oficiais Apple Developer Program (US\$ 99/ano — https://developer.apple.com/programs/) e Google Play Console (US\$ 25 taxa única — https://support.google.com/googleplay/android-developer/answer/6112435). Valores de verificação etária, moderação humana e auditoria são faixas de mercado estimadas e **exigem cotação formal com fornecedores antes de qualquer contratação**.

---

## 1. Premissas Operacionais

| Premissa | Piloto (até 1.000 MAU / 1 região BR) | 10.000 MAU (BR ou 1 região) | 100.000 MAU (BR + EUA — 2 pilhas isoladas) |
| :--- | :--- | :--- | :--- |
| **Simultaneidade de pico** | 50–100 usuários no Círculo | 500–800 usuários simultâneos | 4.000–6.000 usuários simultâneos |
| **Recados moderados/mês** | ~15.000 | ~200.000 | ~2.500.000 |
| **Fotos de detalhe enviadas/mês** | ~600 | ~6.000 | ~50.000 |
| **Verificações etárias 18+ novas/mês** | ~500 | ~3.000 | ~25.000 |
| **Tráfego de saída (egress)/mês** | ~50 GB | ~500 GB | ~5 TB |
| **Regiões ativas** | 1 (`sa-east-1` Multi-AZ) | 1 (`sa-east-1` Multi-AZ) | 2 isoladas (`sa-east-1` + `us-east-1`) |

---

## 2. Estimativa Mensal Consolidada (USD e BRL)

| Categoria de Custo | Piloto (USD/mês) | Piloto (BRL/mês) | 10k MAU (USD/mês) | 10k MAU (BRL/mês) | 100k MAU (USD/mês) | 100k MAU (BRL/mês) | Natureza |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **Cloud base (ECS Fargate + ALB + NAT + VPC + WAF)** | \$140 | R\$ 770 | \$260 | R\$ 1.430 | \$1.450 | R\$ 7.975 | Fixo + uso |
| **PostgreSQL Multi-AZ + backups PITR** | \$95 | R\$ 523 | \$180 | R\$ 990 | \$1.100 | R\$ 6.050 | Fixo |
| **Redis Multi-AZ (presença TTL)** | \$35 | R\$ 193 | \$70 | R\$ 385 | \$320 | R\$ 1.760 | Fixo |
| **S3 (Quarentena + Aprovado) + SQS + KMS + Logs/Obs** | \$25 | R\$ 138 | \$80 | R\$ 440 | \$480 | R\$ 2.640 | Por uso |
| **E-mail transacional + Push + Auth OIDC** | \$15 | R\$ 83 | \$60 | R\$ 330 | \$450 | R\$ 2.475 | Por uso |
| **Triagem IA texto/imagem (faixa estimada — cotar)** | \$20 | R\$ 110 | \$180 | R\$ 990 | \$1.800 | R\$ 9.900 | Por uso |
| **Verificação etária 18+ (faixa US\$ 0,50–1,20/verif. — cotar)** | \$350 | R\$ 1.925 | \$2.100 | R\$ 11.550 | \$15.000 | R\$ 82.500 | Por uso |
| **Pessoal de Moderação & Proteção (incluindo escala urgência)** | \$800 | R\$ 4.400 | \$2.400 | R\$ 13.200 | \$12.000 | R\$ 66.000 | Fixo/Escala |
| **Suporte & Atendimento DSAR/Pós-saída** | \$400 | R\$ 2.200 | \$1.200 | R\$ 6.600 | \$5.500 | R\$ 30.250 | Fixo/Escala |
| **Segurança contínua / Reserva Pentest amortizada** | \$250 | R\$ 1.375 | \$500 | R\$ 2.750 | \$1.500 | R\$ 8.250 | Fixo |
| **Lojas (Apple US\$ 99/ano amortizado; Google US\$ 25 único)** | \$10 | R\$ 55 | \$10 | R\$ 55 | \$10 | R\$ 55 | Fixo |
| **Subtotal antes de impostos** | **\$2.140** | **R\$ 11.770** | **\$7.040** | **R\$ 38.720** | **\$39.610** | **R\$ 217.855** | — |
| **Impostos / IOF / Tributos estimados (~15%–20% sobre serviços/cloud)** | \$360 | R\$ 1.980 | \$1.200 | R\$ 6.600 | \$6.730 | R\$ 37.015 | Estimativa |
| **TOTAL MENSAL ESTIMADO** | **\$2.500** | **R\$ 13.750** | **\$8.240** | **R\$ 45.320** | **\$46.340** | **R\$ 254.870** | — |

---

## 3. Alavancas de Otimização sem Retirar Proteções
1. **Triagem em cascata:** Regras locais + determinísticas de servidor barram ~60–75% dos abusos óbvios (links, telefones, palavrões conhecidos) antes de invocar modelo pago de IA.
2. **Verificação etária única por conta persistente:** Evitar reverificação repetida cobrando apenas no onboarding e em casos de suspeita/recurso; negociar pacotes por volume.
3. **Sem NAT Gateway redundante em `dev`:** Em `dev`, usar VPC endpoints/instância reduzida; manter Multi-AZ integral apenas em `staging`/`prod`.
4. **Limites rígidos de autoscaling e AWS Budgets:** `api_max_tasks` e alertas automáticos em 80% e 100% já declarados no Terraform.
5. **Nunca otimizar retirando:** moderação prévia, fail-closed, verificação etária 18+, revisão humana de casos graves ou isolamento regional BR/EUA.
