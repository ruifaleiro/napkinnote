import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/network/napkin_api_client.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/bond_garden_widgets.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../safety/safety_screens.dart';

/// Tela 08 / 23 / 24: Perfil do participante no Círculo (sem foto de terceiros, sem distância/RSSI).
class CirclePeerProfileScreen extends StatelessWidget {
  const CirclePeerProfileScreen({
    super.key,
    required this.controller,
    required this.peer,
    required this.onComposeNote,
  });

  final NapkinAppController controller;
  final NearbyPeerModel peer;
  final VoidCallback onComposeNote;

  String _avatarAsset(AvatarChoice choice) => avatarAssetPath(choice);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(peer.nickname)),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: SvgPicture.asset(
                _avatarAsset(peer.avatar),
                height: 112,
                semanticsLabel: 'Avatar de ${peer.nickname}',
              ),
            ),
            const SizedBox(height: 12),
            Text(
              peer.nickname,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 6),
            Text(
              'No mesmo Círculo agora • sem exibição de distância ou localização exata',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 16),
            if (peer.interests.isNotEmpty)
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: peer.interests
                    .map((tag) => Chip(
                          label: Text(tag),
                          backgroundColor: NapkinTheme.supportLavender,
                        ))
                    .toList(growable: false),
              ),
            if (peer.hasApprovedDetailPhoto && peer.detailCaption != null) ...[
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: NapkinTheme.cardSurface,
                  borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
                  border: Border.all(color: const Color(0xFFE5D8CE)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Um detalhe (foto aprovada sem metadados EXIF)',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text(peer.detailCaption!, style: Theme.of(context).textTheme.bodyMedium),
                  ],
                ),
              ),
            ],
            if (peer.flirtProgressBar != null) ...[
              const SizedBox(height: 16),
              BondProgressBarWidget(model: peer.flirtProgressBar!),
            ],
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: peer.canReceiveFirstNote ? onComposeNote : null,
              child: Text(
                peer.canReceiveFirstNote
                    ? 'Escrever um recadinho'
                    : 'Aguardando disponibilidade',
              ),
            ),
            const SizedBox(height: 12),
            TextButton(
              style: TextButton.styleFrom(
                minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
              ),
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => SafetyActionScreen(
                    controller: controller,
                    targetRef: peer.sessionId,
                    targetNickname: peer.nickname,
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

/// Telas 10, 11 e 31: Estado real de entrega BLE (`DELIVERED_TO_DEVICE` vs `UNCONFIRMED`).
/// Nunca afirma "lido" e nunca faz fallback silencioso em nuvem.
class DeliveryStatusScreen extends StatelessWidget {
  const DeliveryStatusScreen({
    super.key,
    required this.peerNickname,
    required this.deliveredToDevice,
    required this.isReply,
    required this.preferReadableNoteFont,
    this.controller,
    this.unconfirmedReason,
  });

  final String peerNickname;
  final bool deliveredToDevice;
  final bool isReply;
  final bool preferReadableNoteFont;
  final NapkinAppController? controller;
  final String? unconfirmedReason;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(deliveredToDevice ? 'Chegou ao aparelho' : 'Entrega não confirmada')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (deliveredToDevice)
              Center(
                child: SvgPicture.asset(
                  'assets/brand/Notty.svg',
                  height: 120,
                  semanticsLabel: 'Notty confirmando entrega ao aparelho',
                ),
              ),
            const SizedBox(height: 12),
            Text(
              deliveredToDevice
                  ? (isReply ? 'Sua resposta chegou ao aparelho.' : 'Seu recadinho chegou ao aparelho.')
                  : 'Não conseguimos confirmar a entrega por Bluetooth.',
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 10),
            NapkinPaperCard(
              text: deliveredToDevice
                  ? 'O aparelho de $peerNickname confirmou o recebimento. Não mostramos aviso de leitura.'
                  : (unconfirmedReason ??
                      'O canal Bluetooth direto não confirmou recebimento. A Napkin Note nunca envia recados temporários do Círculo pela nuvem sem sua ação.'),
              preferReadableFont: preferReadableNoteFont,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () {
                if (deliveredToDevice && controller != null) {
                  controller!.switchToTab(
                    2,
                    bondsBanner:
                        'Recadinho entregue para $peerNickname via Bluetooth! Escolha agora para qual Laço deseja escrever o próximo.',
                  );
                  Navigator.of(context).popUntil((route) => route.isFirst);
                } else {
                  Navigator.of(context).pop();
                }
              },
              child: Text(deliveredToDevice ? 'Ir para meus Laços' : 'Revisar e tentar novamente'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Telas 12 e 22: Recado retido pela moderação (`HELD`) + Pedido de revisão humana real (`NN-APL-*`).
class ModerationHeldScreen extends StatefulWidget {
  const ModerationHeldScreen({
    super.key,
    required this.controller,
    required this.circleSessionId,
    required this.feedback,
  });

  final NapkinAppController controller;
  final String circleSessionId;
  final ModerationFeedbackModel feedback;

  @override
  State<ModerationHeldScreen> createState() => _ModerationHeldScreenState();
}

class _ModerationHeldScreenState extends State<ModerationHeldScreen> {
  bool _submittingAppeal = false;
  ServerProtocolResult? _appealResult;

  Future<void> _requestAppeal() async {
    setState(() => _submittingAppeal = true);
    final res = await widget.controller.submitModerationAppeal(
      circleSessionId: widget.circleSessionId,
      reasonCode: widget.feedback.reasonCode,
    );
    if (!mounted) return;
    setState(() {
      _submittingAppeal = false;
      _appealResult = res;
    });
  }

  @override
  Widget build(BuildContext context) {
    final confirmed = _appealResult?.confirmedByServer == true;

    return Scaffold(
      appBar: AppBar(title: Text(confirmed ? 'Pedido registrado' : 'Vamos tentar de outro jeito?')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              confirmed ? 'Recurso registrado no servidor.' : 'Este recadinho não foi enviado.',
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 12),
            if (confirmed) ...[
              NapkinPaperCard(
                text: 'Protocolo: ${_appealResult!.protocolCode}',
                preferReadableFont: true,
                footerLabel:
                    'Atenção: mesmo se a revisão humana aprovar depois que o círculo encerrar, o recado nunca será enviado automaticamente.',
              ),
              const SizedBox(height: 24),
              ElevatedButton(
                onPressed: () => Navigator.of(context).pop(),
                child: const Text('Entendi'),
              ),
            ] else ...[
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: NapkinTheme.cardSurface,
                  borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
                  border: Border.all(color: const Color(0xFFE5D8CE)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(widget.feedback.privateMessage, style: const TextStyle(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 8),
                    Text('Sugestão gentil: ${widget.feedback.gentleSuggestion}',
                        style: Theme.of(context).textTheme.bodyMedium),
                  ],
                ),
              ),
              if (_appealResult?.errorMessage != null) ...[
                const SizedBox(height: 12),
                Text(
                  _appealResult!.errorMessage!,
                  style: const TextStyle(color: NapkinTheme.alertCrimson, fontWeight: FontWeight.w700),
                ),
              ],
              const SizedBox(height: 20),
              ElevatedButton(
                onPressed: () => Navigator.of(context).pop('rewrite'),
                child: const Text('Reescrever recadinho'),
              ),
              const SizedBox(height: 10),
              if (widget.feedback.canRequestHumanReview)
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
                  ),
                  onPressed: _submittingAppeal ? null : _requestAppeal,
                  child: const Text('Pedir revisão humana'),
                ),
              const SizedBox(height: 8),
              TextButton(
                onPressed: () => Navigator.of(context).pop('discard'),
                child: const Text('Descartar rascunho'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
