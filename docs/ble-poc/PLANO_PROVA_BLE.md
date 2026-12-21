# Plano da Prova Técnica Física BLE (Etapa 2)

> **Regra do Prompt Mestre (§3):** Nunca atribuir ao emulador resultados de aparelhos físicos.
> Esta etapa exige ao menos 2 dispositivos físicos (idealmente 2 iOS + 2 Android de fabricantes diferentes).

## 1. Matriz Obrigatória de Combinações

| ID | Cenário | Remetente (Central) | Destinatário (Periférico) | Status Atual |
| :--- | :--- | :--- | :--- | :--- |
| **BLE-01** | iOS ↔ iOS | iPhone (iOS 17+) | iPhone (iOS 17+) | `BLOQUEADO` (sem dispositivos físicos no ambiente atual) |
| **BLE-02** | Android ↔ Android | Android 13+ (Pixel/Samsung) | Android 13+ (Motorola/Xiaomi) | `BLOQUEADO` (sem dispositivos físicos no ambiente atual) |
| **BLE-03** | Misto iOS → Android | iPhone (iOS 17+) | Android 13+ | `BLOQUEADO` (sem dispositivos físicos no ambiente atual) |
| **BLE-04** | Misto Android → iOS | Android 13+ | iPhone (iOS 17+) | `BLOQUEADO` (sem dispositivos físicos no ambiente atual) |

## 2. Especificação GATT do Protocolo Napkin Note

- **Service UUID (128-bit fixo do serviço Napkin Note):** `7E3F0001-9A2B-4C8E-8D51-4E61706B696E`
- **Characteristic `TX_CHUNK` (Write With Response):** `7E3F0002-9A2B-4C8E-8D51-4E61706B696E` — recebe frames fragmentados do envelope cifrado + assinatura Ed25519.
- **Characteristic `RX_ACK` (Notify/Indicate):** `7E3F0003-9A2B-4C8E-8D51-4E61706B696E` — retorna ACK autenticado após revalidação local e confirmação de recibo.
- **Service Data no Anúncio (Advertising Payload):** Apenas `rotatingBleToken` opaco (16 bytes) — **proibido** incluir apelido, avatar, ID persistente de conta ou nome do aparelho.
- **MTU e Fragmentação:** Suportar fallback seguro para MTU mínimo BLE 4.2 (23 bytes → 20 bytes de ATT payload → 12 bytes úteis após cabeçalho de 8 bytes) e negociação até 185–512 bytes quando suportado pelo par.

## 3. Métricas e Evidências Obrigatórias a Coletar nos Aparelhos Físicos

Para cada combinação (`BLE-01` a `BLE-04`), registrar:
1. Modelo exato do aparelho, versão do SO, chip Bluetooth e suporte a `BluetoothLeAdvertiser` (Android) / `CBPeripheralManager` (iOS).
2. Tempo até descoberta mútua (p50, p95), MTU negociado, quantidade de fragmentos para recado de 180 grafemas (~520–680 bytes com envelope) e latência ponta a ponta do envio até ACK.
3. Taxa de sucesso em condições reais: tela aberta (primeiro plano), app suspenso/tela bloqueada (deve interromper descoberta e novos envios), distância limítrofe/sinal instável, ambiente com 15+ transmissores BLE simultâneos.
4. Consumo de bateria em 30 minutos de sessão ativa em primeiro plano.
5. **Prova de canal exclusivo:** Capturar log de tráfego HTTP (proxy/Charles/mitmproxy em build de teste) provando que o corpo do recado seguiu **somente** para `/v1/notes/authorize` (revisão) e foi entregue ao aparelho B **exclusivamente** via BLE, sem endpoint de entrega em nuvem para recados do Círculo.
6. **Prova de integridade:** Zero duplicidade (retransmissão do mesmo `messageId` ignorada), zero entrega cruzada (dispositivo C não decifra nem aceita pacote de A→B) e descarte imediato se 1 bit do payload for alterado.

## 4. Critério de Decisão em Caso de Inviabilidade

Caso alguma família de aparelhos Android não suporte modo periférico (`isMultipleAdvertisementSupported == false`) ou o par misto exceda a latência/taxa de falha aceitável:
- Documentar exatamente os modelos afetados e o erro do SO.
- Sinalizar incompatibilidade clara no app antes de ativar o Círculo.
- Submeter ao proprietário opções técnicas antes de alterar a arquitetura (jamais ativar fallback silencioso pela nuvem).
