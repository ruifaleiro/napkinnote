import 'package:flutter/material.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/bond_garden_widgets.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../circle/circle_screens_extra.dart';
import '../safety/safety_screens.dart';

/// Telas 26 e 27: Conversa no Laço pela internet (sem histórico temporário BLE e sem recibo de leitura).
class BondChatScreen extends StatefulWidget {
  const BondChatScreen({super.key, required this.controller, required this.bond});

  final NapkinAppController controller;
  final BondModel bond;

  @override
  State<BondChatScreen> createState() => _BondChatScreenState();
}

class _BondChatScreenState extends State<BondChatScreen> {
  final TextEditingController _textCtrl = TextEditingController();
  late NoteCategory _category =
      widget.bond.bondType == BondType.romance ? NoteCategory.romance : NoteCategory.friendship;
  bool _sending = false;
  String? _inlineStatus;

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
      _inlineStatus = 'Revisando segurança e compatibilidade do tipo de recadinho...';
    });

    final result = await widget.controller.sendBondMessage(
      bondId: widget.bond.bondId,
      category: _category,
      body: text,
    );

    if (!mounted) return;
    setState(() => _sending = false);

    if (result.status == 'SENT_TO_SERVER') {
      _textCtrl.clear();
      setState(() {
        _inlineStatus = result.pointsAwarded > 0
            ? 'Recebido pelo serviço (sem aviso de leitura) • +${result.pointsAwarded} pts na plantinha!'
            : 'Recebido pelo serviço (sem aviso de leitura).';
      });
      return;
    }

    if (result.status == 'HELD' && result.moderationFeedback != null) {
      setState(() => _inlineStatus = null);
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
      _inlineStatus = result.errorMessage ?? 'Não foi possível enviar o recadinho.';
    });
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
        final graphemeCount = _textCtrl.text.characters.length;

        return Scaffold(
          appBar: AppBar(
            title: Text(currentBond.peerNickname),
            actions: [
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
                            padding: const EdgeInsets.only(bottom: 12),
                            child: Column(
                              crossAxisAlignment:
                                  msg.fromSelf ? CrossAxisAlignment.end : CrossAxisAlignment.start,
                              children: [
                                NapkinPaperCard(
                                  text: msg.body,
                                  preferReadableFont: widget.controller.preferReadableNoteFont,
                                  footerLabel: msg.fromSelf
                                      ? '${msg.sentLabel} • sem aviso de leitura'
                                      : 'Recebido • ${msg.sentLabel}',
                                ),
                                if (!msg.fromSelf)
                                  Align(
                                    alignment: Alignment.centerLeft,
                                    child: TextButton.icon(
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
                                  ),
                              ],
                            ),
                          );
                        },
                      ),
              ),
              Container(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
                decoration: const BoxDecoration(
                  color: NapkinTheme.cardSurface,
                  border: Border(top: BorderSide(color: Color(0xFFE5D8CE))),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    NoteCategorySelector(
                      selected: _allowedCategories.contains(_category)
                          ? _category
                          : _allowedCategories.first,
                      allowedCategories: _allowedCategories,
                      onChanged: (cat) => setState(() => _category = cat),
                    ),
                    const SizedBox(height: 8),
                    if (_inlineStatus != null) ...[
                      Text(
                        _inlineStatus!,
                        style: const TextStyle(fontSize: 12, color: NapkinTheme.actionPurple, fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 6),
                    ],
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _textCtrl,
                            onChanged: (_) => setState(() {}),
                            decoration: InputDecoration(
                              hintText: 'Escreva um recadinho gentil...',
                              helperText: '$graphemeCount / 180',
                              isDense: true,
                              border: const OutlineInputBorder(),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            minimumSize: const Size(84, NapkinTheme.minTouchTarget),
                          ),
                          onPressed: (!_sending && graphemeCount > 0 && graphemeCount <= 180) ? _send : null,
                          child: const Text('Enviar'),
                        ),
                      ],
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
