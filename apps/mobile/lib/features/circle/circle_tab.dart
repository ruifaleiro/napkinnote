import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/bond_garden_widgets.dart';
import '../../core/widgets/napkin_courier_animations.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../safety/safety_screens.dart';
import 'circle_screens_extra.dart';

/// Aba Círculo (Telas 05–12 e 17).
/// Presença SEMPRE desligada na abertura; sem mapa, distância, direção ou ordenação por sinal.
class CircleTab extends StatelessWidget {
  const CircleTab({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        return switch (controller.presenceState) {
          CirclePresenceState.off => _buildConsentPrompt(context),
          CirclePresenceState.paused => _buildPausedView(context),
          CirclePresenceState.ended => _buildEndedView(context),
          CirclePresenceState.proximityUncertain => _buildUncertainView(context),
          CirclePresenceState.active => _buildActiveCircle(context),
        };
      },
    );
  }

  Widget _buildConsentPrompt(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Quer aparecer por perto?', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 8),
          Text(
            'Sua presença começa desligada. Você decide quando entrar. Se recusar, seus Laços continuam disponíveis.',
            style: Theme.of(context).textTheme.bodyLarge,
          ),
          const SizedBox(height: 16),
          _infoTile('Localização aproximada (somente em uso)',
              'Define a área temporária no aparelho. Não mostramos mapa, distância ou histórico.'),
          const SizedBox(height: 10),
          _infoTile('Bluetooth (primeiro plano)',
              'Encontra aparelhos participantes com identificadores rotativos opacos e entrega o recado aprovado.'),
          const SizedBox(height: 10),
          _infoTile('Internet',
              'Confirma elegibilidade 18+, bloqueios e revisão de segurança antes do envio por Bluetooth.'),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: controller.enterCircleWithExplicitConsent,
            child: const Text('Permitir e entrar no círculo'),
          ),
          const SizedBox(height: 10),
          OutlinedButton(
            style: OutlinedButton.styleFrom(minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget)),
            onPressed: controller.pausePresence,
            child: const Text('Ficar fora do círculo'),
          ),
        ],
      ),
    );
  }

  Widget _buildActiveCircle(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Quem está por aqui?', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 6),
          Text('Só aparecem pessoas elegíveis que aceitaram participar desta área.',
              style: Theme.of(context).textTheme.bodyMedium),
          const SizedBox(height: 12),
          Row(
            children: [
              Chip(
                backgroundColor: const Color(0xFFDBF3E8),
                label: Text(
                  'Visível • termina em ${controller.remainingSessionMinutes} min',
                  style: const TextStyle(color: NapkinTheme.successGreen, fontWeight: FontWeight.w700),
                ),
              ),
              const Spacer(),
              TextButton.icon(
                onPressed: controller.refreshNearbyPeersNow,
                icon: const Icon(Icons.refresh_rounded, size: 18),
                label: const Text('Atualizar'),
              ),
            ],
          ),
          if (controller.circleStatusBanner != null) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: NapkinTheme.supportLavender,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Text(
                controller.circleStatusBanner!,
                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
            ),
          ],
          const SizedBox(height: 12),
          if (controller.nearbyPeers.isEmpty) ...[
            Center(child: SvgPicture.asset('assets/brand/Nappi.svg', height: 110, semanticsLabel: 'Nappi')),
            const SizedBox(height: 12),
            NapkinPaperCard(
              text: 'O círculo está quietinho. Você pode voltar mais tarde.',
              preferReadableFont: controller.preferReadableNoteFont,
            ),
          ] else
            ...controller.nearbyPeers.map((peer) => _buildPeerCard(context, peer)),
          const SizedBox(height: 16),
          Text(
            'A ordem não indica distância. Para sair da lista, pause ou encerre sua participação.',
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          const SizedBox(height: 16),
          ElevatedButton(
            onPressed: controller.pausePresence,
            child: const Text('Pausar minha presença'),
          ),
          const SizedBox(height: 10),
          OutlinedButton(
            style: OutlinedButton.styleFrom(minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget)),
            onPressed: controller.leaveCircle,
            child: const Text('Sair do círculo'),
          ),
        ],
      ),
    );
  }

  Widget _buildPeerCard(BuildContext context, NearbyPeerModel peer) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: NapkinTheme.cardSurface,
        borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
        border: Border.all(color: const Color(0xFFE5D8CE)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ListTile(
            contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            title: Text(peer.nickname, style: const TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text(peer.interests.join(' • ')),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute(
                builder: (_) => CirclePeerProfileScreen(
                  controller: controller,
                  peer: peer,
                  onComposeNote: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => ComposeCircleNoteScreen(controller: controller, peer: peer),
                    ),
                  ),
                ),
              ),
            ),
          ),
          if (peer.flirtProgressBar != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              child: BondProgressBarWidget(model: peer.flirtProgressBar!),
            ),
        ],
      ),
    );
  }

  Widget _buildPausedView(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Você está fora do círculo.', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 8),
          Text('Seu perfil não aparece para novas pessoas. Você ainda pode acessar seus Laços.',
              style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: 20),
          Center(child: SvgPicture.asset('assets/brand/Nappi.svg', height: 120)),
          const SizedBox(height: 16),
          NapkinPaperCard(
            text: 'Cada coisa tem seu tempo.',
            preferReadableFont: controller.preferReadableNoteFont,
          ),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: controller.enterCircleWithExplicitConsent,
            child: const Text('Entrar no círculo'),
          ),
        ],
      ),
    );
  }

  Widget _buildEndedView(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('O círculo fechou.', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 8),
          Text('Seu perfil saiu da lista e os recados temporários saíram da caixa. Só os laços aceitos continuam.',
              style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: 16),
          _infoTile('Precisa de ajuda?',
              'Denúncias já abertas podem manter evidências sob acesso restrito. Capturas externas de tela não podem ser impedidas pelo app.'),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: controller.enterCircleWithExplicitConsent,
            child: const Text('Começar outro círculo'),
          ),
        ],
      ),
    );
  }

  Widget _buildUncertainView(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Não conseguimos confirmar a proximidade.', style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 12),
          const Text('Seu perfil ficou oculto até nova confirmação. Mantenha o Bluetooth ativo em primeiro plano.'),
          const SizedBox(height: 20),
          ElevatedButton(
            onPressed: controller.enterCircleWithExplicitConsent,
            child: const Text('Tentar confirmar novamente'),
          ),
        ],
      ),
    );
  }

  Widget _infoTile(String title, String body) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: NapkinTheme.cardSurface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE5D8CE)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
          const SizedBox(height: 4),
          Text(body, style: const TextStyle(fontSize: 14, color: NapkinTheme.textMuted)),
        ],
      ),
    );
  }
}

/// Composição de recado no Círculo com escolha obrigatória do tipo (Amizade, Familiar, Flerte, Romance),
/// limite de 180 grafemas e aviso transparente de moderação antes do envio por Bluetooth.
class ComposeCircleNoteScreen extends StatefulWidget {
  const ComposeCircleNoteScreen({
    super.key,
    required this.controller,
    required this.peer,
    this.isReply = false,
  });

  final NapkinAppController controller;
  final NearbyPeerModel peer;
  final bool isReply;

  @override
  State<ComposeCircleNoteScreen> createState() => _ComposeCircleNoteScreenState();
}

class _ComposeCircleNoteScreenState extends State<ComposeCircleNoteScreen> {
  final TextEditingController _textCtrl = TextEditingController();
  NoteCategory _selectedCategory = NoteCategory.friendship;
  NoteDeliveryStatus _status = NoteDeliveryStatus.draft;
  String? _statusMessage;

  @override
  void dispose() {
    _textCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final allowed = widget.controller.romanceModeEnabledByServer
        ? {NoteCategory.friendship, NoteCategory.family, NoteCategory.flirt}
        : {NoteCategory.friendship, NoteCategory.family};
    final graphemeCount = _textCtrl.text.characters.length;

    return Scaffold(
      appBar: AppBar(title: Text('Para ${widget.peer.nickname}')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Apenas ${widget.peer.nickname} receberá este guardanapo. A mensagem passa por moderação antes do envio por Bluetooth.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 16),
            const Text('Tipo de recadinho (checado pela moderação):',
                style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            NoteCategorySelector(
              selected: _selectedCategory,
              allowedCategories: allowed,
              onChanged: (cat) => setState(() => _selectedCategory = cat),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _textCtrl,
              maxLines: 4,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                hintText: 'Escreva uma pergunta gentil (sem links ou contatos externos)...',
                helperText: '$graphemeCount / 180 caracteres',
                border: const OutlineInputBorder(),
              ),
            ),
            if (_statusMessage != null) ...[
              const SizedBox(height: 12),
              Text(_statusMessage!, style: const TextStyle(color: NapkinTheme.actionPurple, fontWeight: FontWeight.w700)),
            ],
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: (graphemeCount > 0 && graphemeCount <= 180 && _status != NoteDeliveryStatus.reviewing)
                  ? () async {
                      setState(() {
                        _status = NoteDeliveryStatus.reviewing;
                        _statusMessage =
                            'Revisando segurança e enviando pelo Bluetooth direto (sem fallback em nuvem)...';
                      });
                      final autoIsReply = widget.isReply ||
                          widget.controller.circleNotes.any((n) => n.peerSessionId == widget.peer.sessionId);
                      final outcome = await widget.controller.sendCircleNoteToPeer(
                        peer: widget.peer,
                        category: _selectedCategory,
                        body: _textCtrl.text.trim(),
                        isReply: autoIsReply,
                      );
                      if (!context.mounted) return;
                      setState(() => _statusMessage = null);

                      if (outcome.state == 'HELD' && outcome.moderationFeedback != null) {
                        setState(() => _status = NoteDeliveryStatus.held);
                        await Navigator.of(context).push(
                          MaterialPageRoute(
                            builder: (_) => ModerationHeldScreen(
                              controller: widget.controller,
                              circleSessionId: widget.controller.activeCircleSessionId ?? 'circle-session',
                              feedback: outcome.moderationFeedback!,
                            ),
                          ),
                        );
                        return;
                      }

                      final delivered = outcome.state == 'DELIVERED_TO_DEVICE';
                      setState(() {
                        _status = delivered
                            ? NoteDeliveryStatus.deliveredToDevice
                            : NoteDeliveryStatus.unconfirmed;
                      });
                      if (delivered) {
                        await showNapkinCourierSendAnimation(
                          context,
                          recipientNickname: widget.peer.nickname,
                        );
                        if (!context.mounted) return;
                      }
                      await Navigator.of(context).push(
                        MaterialPageRoute(
                          builder: (_) => DeliveryStatusScreen(
                            peerNickname: widget.peer.nickname,
                            deliveredToDevice: delivered,
                            isReply: autoIsReply,
                            preferReadableNoteFont: widget.controller.preferReadableNoteFont,
                            controller: widget.controller,
                            unconfirmedReason: delivered ? null : outcome.reason,
                          ),
                        ),
                      );
                    }
                  : null,
              child: const Text('Revisar e enviar por Bluetooth'),
            ),
            const SizedBox(height: 12),
            TextButton(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => SafetyActionScreen(
                    controller: widget.controller,
                    targetRef: widget.peer.sessionId,
                    targetNickname: widget.peer.nickname,
                  ),
                ),
              ),
              child: const Text('Bloquear ou denunciar', style: TextStyle(color: NapkinTheme.alertCrimson)),
            ),
          ],
        ),
      ),
    );
  }
}
