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
  });

  final NapkinAppController controller;
  final String targetRef;
  final String targetNickname;

  @override
  State<SafetyActionScreen> createState() => _SafetyActionScreenState();
}

class _SafetyActionScreenState extends State<SafetyActionScreen> {
  String _selectedReason = 'Insistência ou assédio';
  bool _submittingReport = false;
  String? _feedbackMessage;

  static const List<String> _reasons = [
    'Insistência ou assédio',
    'Palavrão ou ofensa',
    'Conteúdo sexual',
    'Exposição de dados pessoais',
    'Ameaça',
    'Pressão religiosa',
    'Suspeita de menor de 18 anos',
    'Outro',
  ];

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
            ElevatedButton(
              onPressed: () {
                widget.controller.blockContactLocally(widget.targetRef);
                Navigator.of(context).pop();
              },
              child: Text('Bloquear ${widget.targetNickname}'),
            ),
            const SizedBox(height: 24),
            const Divider(),
            const SizedBox(height: 16),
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
              items: _reasons
                  .map((r) => DropdownMenuItem<String>(value: r, child: Text(r)))
                  .toList(growable: false),
              onChanged: (v) {
                if (v != null) setState(() => _selectedReason = v);
              },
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
              onPressed: _submittingReport
                  ? null
                  : () {
                      // Bloqueio local é imediato; denúncia NÃO afirma confirmação até retorno do servidor (§4)
                      widget.controller.blockContactLocally(widget.targetRef);
                      setState(() {
                        _submittingReport = true;
                        _feedbackMessage =
                            'Bloqueio local aplicado imediatamente. Aguardando confirmação do servidor para emitir protocolo real de denúncia.';
                      });
                    },
              child: const Text('Confirmar denúncia e bloqueio'),
            ),
          ],
        ),
      ),
    );
  }
}
