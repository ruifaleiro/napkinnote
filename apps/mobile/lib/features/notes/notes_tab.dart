import 'package:flutter/material.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../safety/safety_screens.dart';

/// Aba Recados (Telas 13–15, 25 e 32).
/// Separa respostas de primeiros recados; sem confirmação de leitura; recusa silenciosa.
class NotesTab extends StatelessWidget {
  const NotesTab({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final replies = controller.circleNotes.where((n) => n.isReply).toList(growable: false);
        final firstNotes = controller.circleNotes.where((n) => !n.isReply).toList(growable: false);

        return SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Sua caixa', style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 6),
              Text(
                'Você escolhe se quer responder. A outra pessoa não recebe aviso de leitura.',
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 20),
              if (replies.isEmpty && firstNotes.isEmpty)
                NapkinPaperCard(
                  text: 'Um recado de cada vez.',
                  preferReadableFont: controller.preferReadableNoteFont,
                  footerLabel: 'Recados recebidos no Círculo aparecem aqui enquanto a sessão estiver ativa.',
                ),
              if (replies.isNotEmpty) ...[
                const Text('Respostas', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                const SizedBox(height: 8),
                ...replies.map((n) => _noteTile(context, n)),
                const SizedBox(height: 16),
              ],
              if (firstNotes.isNotEmpty) ...[
                const Text('Primeiros recados', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                const SizedBox(height: 8),
                ...firstNotes.map((n) => _noteTile(context, n)),
              ],
            ],
          ),
        );
      },
    );
  }

  Widget _noteTile(BuildContext context, CircleNoteModel note) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: NapkinTheme.cardSurface,
        borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
        border: Border.all(color: const Color(0xFFE5D8CE)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${note.peerNickname} • ${note.isReply ? "resposta" : "primeiro recado"}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
              Text(note.receivedLabel, style: Theme.of(context).textTheme.bodyMedium),
            ],
          ),
          const SizedBox(height: 10),
          NapkinPaperCard(
            text: note.body,
            preferReadableFont: controller.preferReadableNoteFont,
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              if (!note.isReply)
                Expanded(
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, NapkinTheme.minTouchTarget),
                    ),
                    onPressed: () => controller.declineFirstNoteSilently(note.messageId),
                    child: const Text('Deixar passar'),
                  ),
                ),
              if (!note.isReply) const SizedBox(width: 8),
              Expanded(
                child: TextButton(
                  style: TextButton.styleFrom(
                    minimumSize: const Size(0, NapkinTheme.minTouchTarget),
                  ),
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => SafetyActionScreen(
                        controller: controller,
                        targetRef: note.peerSessionId,
                        targetNickname: note.peerNickname,
                      ),
                    ),
                  ),
                  child: const Text('Bloquear ou denunciar', style: TextStyle(color: NapkinTheme.alertCrimson)),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
