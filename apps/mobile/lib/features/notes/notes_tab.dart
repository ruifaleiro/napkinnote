import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../circle/circle_tab.dart';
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
          ElevatedButton(
            onPressed: () {
              final matchingPeer = controller.nearbyPeers.cast<NearbyPeerModel?>().firstWhere(
                    (p) => p?.sessionId == note.peerSessionId,
                    orElse: () => null,
                  );
              final targetPeer = matchingPeer ??
                  NearbyPeerModel(
                    sessionId: note.peerSessionId,
                    nickname: note.peerNickname,
                    avatar: note.peerAvatar,
                    interests: const [],
                    hasApprovedDetailPhoto: false,
                    detailCaption: null,
                    canReceiveFirstNote: true,
                  );
              Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => ComposeCircleNoteScreen(
                    controller: controller,
                    peer: targetPeer,
                    isReply: true,
                  ),
                ),
              );
            },
            child: const Text('Responder por Bluetooth'),
          ),
          const SizedBox(height: 8),
          if (note.isReply && note.canInviteBond) ...[
            OutlinedButton(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
              ),
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => BondInvitePromptScreen(
                    controller: controller,
                    peerSessionId: note.peerSessionId,
                    peerNickname: note.peerNickname,
                  ),
                ),
              ),
              child: const Text('Guardar este laço?'),
            ),
            const SizedBox(height: 8),
          ],
          Row(
            children: [
              if (!note.isReply)
                Expanded(
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, NapkinTheme.minTouchTarget),
                    ),
                    onPressed: () {
                      controller.declineFirstNoteSilently(note.messageId);
                      Navigator.of(context).push(
                        MaterialPageRoute(
                          builder: (_) => SilentDeclineConfirmedScreen(
                            preferReadableNoteFont: controller.preferReadableNoteFont,
                          ),
                        ),
                      );
                    },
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

/// Tela 15: "Guardar este laço?" com Nappi e Notty juntos.
class BondInvitePromptScreen extends StatelessWidget {
  const BondInvitePromptScreen({
    super.key,
    required this.controller,
    required this.peerSessionId,
    required this.peerNickname,
  });

  final NapkinAppController controller;
  final String peerSessionId;
  final String peerNickname;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Guardar este laço?')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                SvgPicture.asset('assets/brand/Nappi.svg', height: 96, semanticsLabel: 'Nappi'),
                const SizedBox(width: 8),
                SvgPicture.asset('assets/brand/Notty.svg', height: 96, semanticsLabel: 'Notty'),
              ],
            ),
            const SizedBox(height: 16),
            Text(
              'Convidar $peerNickname para um Laço Casual (7 dias)?',
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 10),
            NapkinPaperCard(
              text:
                  'Se os dois aceitarem, vocês continuam pela aba Laços via internet. O histórico temporário do Círculo expira e a localização não acompanha.',
              preferReadableFont: controller.preferReadableNoteFont,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () async {
                final res = await controller.inviteCirclePeerToBond(peerSessionId);
                if (!context.mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(res.message)));
                controller.switchToTab(2);
                Navigator.of(context).popUntil((route) => route.isFirst);
              },
              child: const Text('Enviar convite de laço'),
            ),
            const SizedBox(height: 10),
            OutlinedButton(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
              ),
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Agora não'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Tela 32: "Tudo certo" — Recusa silenciosa concluída.
class SilentDeclineConfirmedScreen extends StatelessWidget {
  const SilentDeclineConfirmedScreen({super.key, required this.preferReadableNoteFont});

  final bool preferReadableNoteFont;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Tudo certo')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Você deixou este recadinho passar.', style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 12),
            NapkinPaperCard(
              text:
                  'A outra pessoa não recebe aviso de recusa e não poderá enviar novos primeiros recados para você.',
              preferReadableFont: preferReadableNoteFont,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Voltar à caixa'),
            ),
          ],
        ),
      ),
    );
  }
}
