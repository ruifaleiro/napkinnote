import 'package:flutter/material.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';

/// Telas de proteção (Telas 18–20 e 29).
/// Regra do Plano Visual (p. 03): em denúncias e bloqueios, priorizar linguagem direta
/// e RETIRAR ilustrações festivas (sem Nappi/Notty).
class SafetyActionScreen extends StatefulWidget {
  const SafetyActionScreen({
    super.key,
    required this.controller,
    required this.targetRef,
    required this.targetNickname,
    this.postExitSupportChannel = false,
  });

  final NapkinAppController controller;
  final String targetRef;
  final String targetNickname;
  final bool postExitSupportChannel;

  @override
  State<SafetyActionScreen> createState() => _SafetyActionScreenState();
}

class _SafetyActionScreenState extends State<SafetyActionScreen> {
  String _selectedReason = 'Insistência ou assédio';
  final TextEditingController _excerptCtrl = TextEditingController();
  bool _submittingReport = false;
  String? _feedbackMessage;

  static const Map<String, String> _reasonCodeMap = {
    'Insistência ou assédio': 'HARASSMENT_OR_INSISTENCE',
    'Palavrão ou ofensa': 'PROFANITY_OR_INSULT',
    'Conteúdo sexual': 'SEXUAL_OR_INAPPROPRIATE',
    'Exposição de dados pessoais': 'PERSONAL_DATA_EXPOSURE',
    'Ameaça': 'IMMINENT_THREAT',
    'Pressão religiosa': 'RELIGIOUS_PRESSURE',
    'Suspeita de menor de 18 anos': 'SUSPECTED_MINOR_OR_CSAE',
    'Imagem íntima não consensual': 'NON_CONSENSUAL_INTIMATE_IMAGE',
    'Outro': 'OTHER',
  };

  @override
  void dispose() {
    _excerptCtrl.dispose();
    super.dispose();
  }

  Future<void> _submitReport() async {
    setState(() {
      _submittingReport = true;
      _feedbackMessage =
          'Bloqueio local aplicado imediatamente. Aguardando confirmação real do servidor...';
    });

    final result = await widget.controller.submitReportAndBlock(
      targetRef: widget.targetRef,
      reasonCode: _reasonCodeMap[_selectedReason] ?? 'OTHER',
      excerpt: _excerptCtrl.text.trim().isEmpty ? null : _excerptCtrl.text.trim(),
      postExit: widget.postExitSupportChannel,
    );

    if (!mounted) return;
    setState(() => _submittingReport = false);

    // Regra obrigatória (§4, Tela 29): só exibe tela "Denúncia registrada" após confirmação real do servidor
    if (result.confirmedByServer && result.protocolCode != null) {
      await Navigator.of(context).pushReplacement(
        MaterialPageRoute(
          builder: (_) => ReportConfirmedScreen(
            protocolCode: result.protocolCode!,
            targetNickname: widget.targetNickname,
          ),
        ),
      );
      return;
    }

    setState(() {
      _feedbackMessage = result.errorMessage ??
          'Bloqueio local aplicado imediatamente, mas o servidor não confirmou a denúncia ainda.';
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Proteção')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Você decide o limite.', style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 10),
            Text(
              'O bloqueio interrompe o contato nos dois sentidos imediatamente, mesmo sem internet, e ${widget.targetNickname} não receberá aviso.',
              style: Theme.of(context).textTheme.bodyLarge,
            ),
            const SizedBox(height: 20),
            if (!widget.postExitSupportChannel) ...[
              ElevatedButton(
                onPressed: () {
                  widget.controller.blockContactLocally(widget.targetRef);
                  Navigator.of(context).pushReplacement(
                    MaterialPageRoute(
                      builder: (_) => BlockedConfirmationScreen(
                        targetNickname: widget.targetNickname,
                      ),
                    ),
                  );
                },
                child: Text('Bloquear ${widget.targetNickname}'),
              ),
              const SizedBox(height: 24),
              const Divider(),
              const SizedBox(height: 16),
            ],
            const Text('Denunciar e bloquear', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
            const SizedBox(height: 6),
            const Text(
              'Apenas o conteúdo selecionado, o motivo e os identificadores mínimos seguem para a equipe. A confirmação só aparece após resposta real do servidor.',
              style: TextStyle(fontSize: 14, color: NapkinTheme.textMuted),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _selectedReason,
              decoration: const InputDecoration(
                labelText: 'Motivo da denúncia',
                border: OutlineInputBorder(),
              ),
              items: _reasonCodeMap.keys
                  .map((r) => DropdownMenuItem<String>(value: r, child: Text(r)))
                  .toList(growable: false),
              onChanged: (v) {
                if (v != null) setState(() => _selectedReason = v);
              },
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _excerptCtrl,
              maxLines: 3,
              decoration: const InputDecoration(
                labelText: 'Evidência mínima (opcional)',
                hintText: 'Descreva ou cole apenas o trecho necessário para análise...',
                border: OutlineInputBorder(),
              ),
            ),
            if (_feedbackMessage != null) ...[
              const SizedBox(height: 12),
              Text(
                _feedbackMessage!,
                style: const TextStyle(color: NapkinTheme.alertCrimson, fontWeight: FontWeight.w700),
              ),
            ],
            const SizedBox(height: 16),
            OutlinedButton(
              style: OutlinedButton.styleFrom(
                foregroundColor: NapkinTheme.alertCrimson,
                side: const BorderSide(color: NapkinTheme.alertCrimson),
                minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
              ),
              onPressed: _submittingReport ? null : _submitReport,
              child: const Text('Confirmar denúncia e bloqueio'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Tela 20: Confirmação de bloqueio silencioso (sem ilustrações festivas).
class BlockedConfirmationScreen extends StatelessWidget {
  const BlockedConfirmationScreen({super.key, required this.targetNickname});

  final String targetNickname;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Pessoa bloqueada')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Bloqueio concluído.', style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 10),
            Text(
              '$targetNickname foi bloqueado nos dois sentidos e não receberá nenhum aviso.',
              style: Theme.of(context).textTheme.bodyLarge,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () => Navigator.of(context).popUntil((route) => route.isFirst),
              child: const Text('Voltar ao início'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Tela 29: Denúncia registrada (exibida SOMENTE após protocolo real do servidor `NN-RPT-*`).
class ReportConfirmedScreen extends StatelessWidget {
  const ReportConfirmedScreen({
    super.key,
    required this.protocolCode,
    required this.targetNickname,
  });

  final String protocolCode;
  final String targetNickname;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Denúncia registrada')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Recebemos sua denúncia.', style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 10),
            Text(
              'Protocolo real emitido pelo servidor: $protocolCode\n\nO bloqueio contra $targetNickname já está ativo nos dois sentidos. Você pode acompanhar seus protocolos em Perfil → Ajuda e protocolos.',
              style: Theme.of(context).textTheme.bodyLarge,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () => Navigator.of(context).popUntil((route) => route.isFirst),
              child: const Text('Voltar'),
            ),
          ],
        ),
      ),
    );
  }
}
