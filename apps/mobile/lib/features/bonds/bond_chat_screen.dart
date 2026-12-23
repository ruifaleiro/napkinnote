import 'package:flutter/material.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/bond_garden_widgets.dart';
import '../../core/widgets/napkin_courier_animations.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../circle/circle_screens_extra.dart';
import '../safety/safety_screens.dart';

/// Telas 26 e 27 (ADR-010): Caderno de Guardanapos do Laço (envio cadenciado, NÃO é chat instantâneo).
/// Após enviar um recadinho, retorna à aba Laços para escolher quem receberá o próximo guardanapo.
class BondChatScreen extends StatefulWidget {
  const BondChatScreen({super.key, required this.controller, required this.bond});

  final NapkinAppController controller;
  final BondModel bond;

  @override
  State<BondChatScreen> createState() => _BondChatScreenState();
}

class _BondChatScreenState extends State<BondChatScreen> {
  @override
  void initState() {
    super.initState();
    widget.controller.loadBondMessages(widget.bond.bondId);
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.controller,
      builder: (context, _) {
        final currentBond = widget.controller.bonds.cast<BondModel?>().firstWhere(
              (b) => b?.bondId == widget.bond.bondId,
              orElse: () => null,
            );
        if (currentBond == null) {
          return Scaffold(
            appBar: AppBar(title: Text(widget.bond.peerNickname)),
            body: const Center(child: Text('Este Laço não está mais ativo.')),
          );
        }

        final messages = widget.controller.bondMessages[currentBond.bondId] ?? const <BondMessageModel>[];
        final cadence = currentBond.cadence;

        return Scaffold(
          appBar: AppBar(
            title: Text('Laço com ${currentBond.peerNickname}'),
            actions: [
              IconButton(
                tooltip: 'Atualizar recadinhos',
                icon: const Icon(Icons.refresh_rounded),
                onPressed: () {
                  widget.controller.loadBondMessages(currentBond.bondId);
                  widget.controller.refreshBondsAndInvites();
                },
              ),
              IconButton(
                tooltip: currentBond.muted ? 'Reativar som deste laço' : 'Silenciar este laço',
                icon: Icon(
                  currentBond.muted ? Icons.notifications_off_outlined : Icons.notifications_active_outlined,
                ),
                onPressed: () => widget.controller.toggleMuteBond(currentBond.bondId),
              ),
              PopupMenuButton<String>(
                onSelected: (action) {
                  if (action == 'unbond') {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => UnbondConfirmScreen(
                          controller: widget.controller,
                          bond: currentBond,
                        ),
                      ),
                    );
                  } else if (action == 'safety') {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => SafetyActionScreen(
                          controller: widget.controller,
                          targetRef: currentBond.bondId,
                          targetNickname: currentBond.peerNickname,
                        ),
                      ),
                    );
                  }
                },
                itemBuilder: (_) => const [
                  PopupMenuItem(value: 'unbond', child: Text('Desfazer laço')),
                  PopupMenuItem(
                    value: 'safety',
                    child: Text('Bloquear ou denunciar', style: TextStyle(color: NapkinTheme.alertCrimson)),
                  ),
                ],
              ),
            ],
          ),
          body: Column(
            children: [
              if (currentBond.progressBar != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                  child: BondProgressBarWidget(model: currentBond.progressBar!),
                ),
              Expanded(
                child: messages.isEmpty
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child: NapkinPaperCard(
                            text: 'Comecem daqui! O histórico temporário do Círculo não acompanha o Laço.',
                            preferReadableFont: widget.controller.preferReadableNoteFont,
                          ),
                        ),
                      )
                    : ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: messages.length,
                        itemBuilder: (context, index) {
                          final msg = messages[index];
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 14),
                            child: Column(
                              crossAxisAlignment:
                                  msg.fromSelf ? CrossAxisAlignment.end : CrossAxisAlignment.start,
                              children: [
                                NapkinPaperCard(
                                  text: msg.body,
                                  preferReadableFont: widget.controller.preferReadableNoteFont,
                                  footerLabel: msg.fromSelf
                                      ? '${msg.sentLabel} • sem aviso de leitura'
                                      : '${currentBond.peerNickname} • ${msg.sentLabel}',
                                ),
                                Wrap(
                                  spacing: 4,
                                  children: [
                                    if (!msg.fromSelf)
                                      TextButton.icon(
                                        onPressed: msg.positiveReactionCode != null
                                            ? null
                                            : () => widget.controller.recordLocalPositiveReaction(
                                                  currentBond.bondId,
                                                  msg.messageId,
                                                  'GRATEFUL',
                                                ),
                                        icon: const Icon(Icons.water_drop_outlined, size: 18),
                                        label: Text(
                                          msg.positiveReactionCode != null
                                              ? 'Plantinha regada com gratidão!'
                                              : 'Regar plantinha (reação gentil privada)',
                                        ),
                                      ),
                                    TextButton.icon(
                                      onPressed: () => widget.controller.toggleSaveBondNoteInDrawer(
                                        bond: currentBond,
                                        message: msg,
                                      ),
                                      icon: Icon(
                                        widget.controller.isNoteInDrawer(msg.messageId)
                                            ? Icons.bookmark_added_rounded
                                            : Icons.bookmark_add_outlined,
                                        size: 18,
                                      ),
                                      label: Text(
                                        widget.controller.isNoteInDrawer(msg.messageId)
                                            ? 'Na gavetinha'
                                            : 'Guardar na gavetinha',
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          );
                        },
                      ),
              ),
              // Rodapé cadenciado (ritmo de guardanapo, sem barra de chat instantâneo)
              Container(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
                decoration: const BoxDecoration(
                  color: NapkinTheme.cardSurface,
                  border: Border(top: BorderSide(color: Color(0xFFE5D8CE))),
                ),
                child: cadence.canSendNow
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ElevatedButton.icon(
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => ComposeBondNoteScreen(
                                  controller: widget.controller,
                                  bond: currentBond,
                                ),
                              ),
                            ),
                            icon: const Icon(Icons.edit_note_rounded),
                            label: Text('Escrever um recadinho para ${currentBond.peerNickname}'),
                          ),
                        ],
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            cadence.waitingForReply
                                ? 'Ritmo de guardanapo: aguarde a resposta de ${currentBond.peerNickname} antes de enviar mais recadinhos aqui.'
                                : 'Recadinho recente neste Laço! Aguarde ~${(cadence.cooldownRemainingSeconds / 60).ceil().clamp(1, 999)} min para o próximo envio aqui.',
                            style: const TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: NapkinTheme.actionPurple,
                            ),
                          ),
                          const SizedBox(height: 10),
                          OutlinedButton(
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
                            ),
                            onPressed: () {
                              widget.controller.switchToTab(2);
                              Navigator.of(context).popUntil((route) => route.isFirst);
                            },
                            child: const Text('Escolher outro Laço'),
                          ),
                        ],
                      ),
              ),
            ],
          ),
        );
      },
    );
  }
}

/// Compositor dedicado de recadinho em papel dobrado para um Laço.
/// Ao concluir o envio (`SENT_TO_SERVER`), redireciona automaticamente para a tela de Laços (ADR-010).
class ComposeBondNoteScreen extends StatefulWidget {
  const ComposeBondNoteScreen({super.key, required this.controller, required this.bond});

  final NapkinAppController controller;
  final BondModel bond;

  @override
  State<ComposeBondNoteScreen> createState() => _ComposeBondNoteScreenState();
}

class _ComposeBondNoteScreenState extends State<ComposeBondNoteScreen> {
  final TextEditingController _textCtrl = TextEditingController();
  late NoteCategory _category =
      widget.bond.bondType == BondType.romance ? NoteCategory.romance : NoteCategory.friendship;
  bool _sending = false;
  String? _statusMessage;

  Set<NoteCategory> get _allowedCategories {
    return switch (widget.bond.bondType) {
      BondType.friendship => {NoteCategory.friendship, NoteCategory.family},
      BondType.romance => {
          NoteCategory.romance,
          NoteCategory.flirt,
          NoteCategory.friendship,
          NoteCategory.family,
        },
      BondType.casual => widget.bond.isMutualFlirt
          ? {NoteCategory.friendship, NoteCategory.family, NoteCategory.flirt}
          : {NoteCategory.friendship, NoteCategory.family},
    };
  }

  @override
  void dispose() {
    _textCtrl.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final text = _textCtrl.text.trim();
    if (text.isEmpty || text.characters.length > 180) return;

    setState(() {
      _sending = true;
      _statusMessage = 'Revisando gentileza e compatibilidade do recadinho...';
    });

    final result = await widget.controller.sendBondMessage(
      bondId: widget.bond.bondId,
      category: _allowedCategories.contains(_category) ? _category : _allowedCategories.first,
      body: text,
    );

    if (!mounted) return;
    setState(() => _sending = false);

    if (result.status == 'SENT_TO_SERVER') {
      await showNapkinCourierSendAnimation(
        context,
        recipientNickname: widget.bond.peerNickname,
      );
      if (!mounted) return;
      final pts = result.pointsAwarded > 0 ? ' (+${result.pointsAwarded} pts na plantinha!)' : '';
      widget.controller.switchToTab(
        2,
        bondsBanner:
            'Recadinho entregue para ${widget.bond.peerNickname}$pts! Escolha agora para qual Laço deseja escrever o próximo.',
      );
      Navigator.of(context).popUntil((route) => route.isFirst);
      return;
    }

    if (result.status == 'HELD' && result.moderationFeedback != null) {
      setState(() => _statusMessage = null);
      await Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => ModerationHeldScreen(
            controller: widget.controller,
            circleSessionId: 'bond-${widget.bond.bondId}',
            feedback: result.moderationFeedback!,
          ),
        ),
      );
      return;
    }

    setState(() {
      _statusMessage = result.errorMessage ?? 'Não foi possível enviar o recadinho agora.';
    });
  }

  @override
  Widget build(BuildContext context) {
    final graphemeCount = _textCtrl.text.characters.length;
    return Scaffold(
      appBar: AppBar(title: Text('Guardanapo para ${widget.bond.peerNickname}')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Escreva com calma e intenção. Após o envio, você voltará à tela de Laços para escolher o próximo destino.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 16),
            const Text('Tipo de recadinho (checado pela moderação):',
                style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            NoteCategorySelector(
              selected:
                  _allowedCategories.contains(_category) ? _category : _allowedCategories.first,
              allowedCategories: _allowedCategories,
              onChanged: (cat) => setState(() => _category = cat),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _textCtrl,
              maxLines: 5,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                hintText: 'Escreva uma palavra gentil para cultivar este laço...',
                helperText: '$graphemeCount / 180 caracteres',
                border: const OutlineInputBorder(),
              ),
            ),
            if (_statusMessage != null) ...[
              const SizedBox(height: 12),
              Text(
                _statusMessage!,
                style: const TextStyle(color: NapkinTheme.actionPurple, fontWeight: FontWeight.w700),
              ),
            ],
            const SizedBox(height: 20),
            ElevatedButton(
              onPressed: (!_sending && graphemeCount > 0 && graphemeCount <= 180) ? _send : null,
              child: const Text('Entregar recadinho'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Tela 28: Confirmação clara de "Desfazer o laço?" explicando a diferença para "Bloquear".
class UnbondConfirmScreen extends StatelessWidget {
  const UnbondConfirmScreen({super.key, required this.controller, required this.bond});

  final NapkinAppController controller;
  final BondModel bond;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Desfazer o laço?')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Encerrar o laço com ${bond.peerNickname}?',
                style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 12),
            Text(
              'Desfazer o laço encerra esta conversa duradoura sem avisar o motivo. Se você também não quiser aparecer para esta pessoa em futuros círculos, use "Bloquear".',
              style: Theme.of(context).textTheme.bodyLarge,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () {
                controller.unbondLocally(bond.bondId);
                Navigator.of(context).popUntil((route) => route.isFirst);
              },
              child: const Text('Confirmar e desfazer laço'),
            ),
            const SizedBox(height: 10),
            OutlinedButton(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
              ),
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Manter laço'),
            ),
            const SizedBox(height: 12),
            TextButton(
              onPressed: () => Navigator.of(context).pushReplacement(
                MaterialPageRoute(
                  builder: (_) => SafetyActionScreen(
                    controller: controller,
                    targetRef: bond.bondId,
                    targetNickname: bond.peerNickname,
                  ),
                ),
              ),
              child: const Text('Prefiro bloquear ou denunciar',
                  style: TextStyle(color: NapkinTheme.alertCrimson)),
            ),
          ],
        ),
      ),
    );
  }
}
