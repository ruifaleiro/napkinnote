import 'package:flutter/material.dart';
import '../../core/network/napkin_api_client.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../safety/safety_screens.dart';

/// Gestão de contas bloqueadas (`/profile/blocked`).
class BlockedAccountsScreen extends StatelessWidget {
  const BlockedAccountsScreen({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final blocked = controller.locallyBlockedRefs.toList(growable: false);
        return Scaffold(
          appBar: AppBar(title: const Text('Contas bloqueadas')),
          body: ListView(
            padding: const EdgeInsets.all(24),
            children: [
              const Text(
                'Bloqueios são bidirecionais e silenciosos: a outra pessoa não recebe aviso e não pode enviar recadinhos nem convites.',
                style: TextStyle(color: NapkinTheme.textMuted),
              ),
              const SizedBox(height: 16),
              if (blocked.isEmpty)
                const Text('Nenhuma conta bloqueada neste aparelho.')
              else
                ...blocked.map(
                  (ref) => Card(
                    child: ListTile(
                      leading: const Icon(Icons.block_rounded, color: NapkinTheme.alertCrimson),
                      title: Text(ref),
                      subtitle: const Text('Bloqueio ativo (local + sincronização prioritária)'),
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

/// Central de Ajuda, Suporte Pós-Saída e Protocolos (`/profile/help`).
class HelpAndAppealsScreen extends StatelessWidget {
  const HelpAndAppealsScreen({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        return Scaffold(
          appBar: AppBar(title: const Text('Ajuda e protocolos')),
          body: ListView(
            padding: const EdgeInsets.all(24),
            children: [
              Text('Suporte pós-saída do Círculo', style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 8),
              const Text(
                'Mesmo após sair de um Círculo, você pode registrar uma denúncia pelo canal de suporte ou acompanhar protocolos confirmados pelo servidor.',
                style: TextStyle(color: NapkinTheme.textMuted),
              ),
              const SizedBox(height: 16),
              ElevatedButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute(
                    builder: (_) => SafetyActionScreen(
                      controller: controller,
                      targetRef: 'post-exit-support-case',
                      targetNickname: 'contato de círculo anterior',
                      postExitSupportChannel: true,
                    ),
                  ),
                ),
                child: const Text('Registrar denúncia pós-saída'),
              ),
              const SizedBox(height: 24),
              const Text('Protocolos confirmados pelo servidor',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
              const SizedBox(height: 8),
              if (controller.confirmedProtocols.isEmpty)
                const Text('Nenhum protocolo confirmado ainda.',
                    style: TextStyle(color: NapkinTheme.textMuted))
              else
                ...controller.confirmedProtocols.map(
                  (p) => Card(
                    child: ListTile(
                      title: Text(p.protocolCode, style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${p.kind} • ${p.detail}\n${p.createdLabel}'),
                      isThreeLine: true,
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

/// Central de Privacidade e Direitos dos Titulares — LGPD / US State Privacy (`/profile/privacy`).
class PrivacyDsarScreen extends StatefulWidget {
  const PrivacyDsarScreen({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  State<PrivacyDsarScreen> createState() => _PrivacyDsarScreenState();
}

class _PrivacyDsarScreenState extends State<PrivacyDsarScreen> {
  bool _busy = false;
  DsarApiResult? _lastResult;

  Future<void> _exportData() async {
    setState(() => _busy = true);
    final res = await widget.controller.apiClient.requestDataExport();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _lastResult = res;
    });
  }

  Future<void> _deleteAccount() async {
    setState(() => _busy = true);
    final res = await widget.controller.apiClient.requestAccountDeletion();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _lastResult = res;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Privacidade e seus dados')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Seus direitos de privacidade', style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 8),
            const Text(
              'Você pode exportar seus dados de conta ou solicitar exclusão definitiva. Recados temporários do Círculo não ficam salvos no servidor. Registros mínimos ligados a denúncias graves podem ser retidos sob obrigação legal.',
              style: TextStyle(color: NapkinTheme.textMuted),
            ),
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: _busy ? null : _exportData,
              child: const Text('Exportar meus dados (LGPD / Portabilidade)'),
            ),
            const SizedBox(height: 12),
            OutlinedButton(
              style: OutlinedButton.styleFrom(
                foregroundColor: NapkinTheme.alertCrimson,
                side: const BorderSide(color: NapkinTheme.alertCrimson),
                minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
              ),
              onPressed: _busy ? null : _deleteAccount,
              child: const Text('Solicitar exclusão definitiva da conta'),
            ),
            if (_lastResult != null) ...[
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: NapkinTheme.cardSurface,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: _lastResult!.ok ? NapkinTheme.successGreen : NapkinTheme.alertCrimson,
                  ),
                ),
                child: Text(
                  _lastResult!.ok
                      ? '${_lastResult!.status}: ${_lastResult!.summary}'
                      : (_lastResult!.errorMessage ?? 'Não foi possível concluir.'),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Diagnóstico de conexão API local + suporte BLE do aparelho (para testes da Etapa 2/3).
class ServerDiagnosticsScreen extends StatefulWidget {
  const ServerDiagnosticsScreen({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  State<ServerDiagnosticsScreen> createState() => _ServerDiagnosticsScreenState();
}

class _ServerDiagnosticsScreenState extends State<ServerDiagnosticsScreen> {
  late final TextEditingController _urlCtrl =
      TextEditingController(text: widget.controller.apiClient.baseUrl);
  late final TextEditingController _tokenCtrl =
      TextEditingController(text: widget.controller.apiClient.bearerToken ?? '');
  String? _statusText;
  bool? _bleSupported;

  @override
  void dispose() {
    _urlCtrl.dispose();
    _tokenCtrl.dispose();
    super.dispose();
  }

  Future<void> _testConnection() async {
    await widget.controller.saveApiBaseUrl(_urlCtrl.text.trim());
    widget.controller.apiClient.bearerToken =
        _tokenCtrl.text.trim().isEmpty ? null : _tokenCtrl.text.trim();
    final health = await widget.controller.checkApiHealth();
    bool bleOk = false;
    try {
      bleOk = await widget.controller.bleChannel.isPeripheralAdvertisingSupported();
    } catch (_) {
      bleOk = false;
    }
    if (!mounted) return;
    setState(() {
      _bleSupported = bleOk;
      _statusText = health.reachable
          ? 'API conectada! Região: ${health.region} • Modo Romance no servidor: ${health.datingModeEnabled ? "ATIVO" : "DESLIGADO"}'
          : 'API inacessível: ${health.errorMessage}';
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Diagnóstico API & BLE (Teste)')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Cole aqui a URL HTTPS do servidor (ex.: https://129-148-x-y.sslip.io na Oracle Cloud) ou o endereço local do Wi-Fi (ex.: http://192.168.1.3:3000). A escolha fica salva neste aparelho.',
              style: TextStyle(color: NapkinTheme.textMuted),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _urlCtrl,
              decoration: const InputDecoration(
                labelText: 'URL da API (teste/staging)',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _tokenCtrl,
              decoration: const InputDecoration(
                labelText: 'Token Bearer de desenvolvimento (ex.: dev:acc-ana)',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 16),
            ElevatedButton(
              onPressed: _testConnection,
              child: const Text('Testar API e capacidade BLE'),
            ),
            if (_statusText != null) ...[
              const SizedBox(height: 16),
              Text(_statusText!, style: const TextStyle(fontWeight: FontWeight.w700)),
              if (_bleSupported != null)
                Text(
                  'Anúncio BLE periférico neste aparelho: ${_bleSupported! ? "SUPORTADO" : "NÃO SUPORTADO"}',
                  style: const TextStyle(color: NapkinTheme.textMuted),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
