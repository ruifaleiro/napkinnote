import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/bond_garden_widgets.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../safety/safety_screens.dart';
import 'bond_chat_screen.dart';
import 'keepsake_drawer_screen.dart';

enum _BondsFilter { all, romance, friendship, casual, newBonds }

/// Aba Laços (Telas 16, 26–28 + ADR-007, ADR-008 e ADR-010):
/// - Separação clara por tipo de Laço (Todos, Romance, Amizade, Casuais)
/// - Painel dedicado de "Novos Laços" para buscar por código temporário (6 chars), convidar do Círculo e aceitar convites
/// - Ritmo cadenciado de guardanapo (mostra quando cada Laço está pronto para o próximo recadinho)
class BondsTab extends StatefulWidget {
  const BondsTab({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  State<BondsTab> createState() => _BondsTabState();
}

class _BondsTabState extends State<BondsTab> {
  _BondsFilter _filter = _BondsFilter.all;
  final TextEditingController _inviteCodeCtrl = TextEditingController();
  String? _newBondsFeedback;
  bool _busyCode = false;

  @override
  void dispose() {
    _inviteCodeCtrl.dispose();
    super.dispose();
  }

  String _bondTypeLabel(BondModel bond) {
    return switch (bond.bondType) {
      BondType.casual => 'Laço Casual • ${bond.lifecycleLabel}',
      BondType.friendship => 'Laço de Amizade • ${bond.lifecycleLabel}',
      BondType.romance => 'Laço de Romance (Exclusivo) • ${bond.lifecycleLabel}',
    };
  }

  String _cadenceBadgeText(BondCadenceModel cadence) {
    if (cadence.waitingForReply) {
      return 'Aguardando resposta neste laço';
    }
    if (!cadence.canSendNow && cadence.cooldownRemainingSeconds > 0) {
      final mins = (cadence.cooldownRemainingSeconds / 60).ceil().clamp(1, 999);
      return 'Ritmo de guardanapo • aguarde ~$mins min';
    }
    return 'Pronto para um novo recadinho';
  }

  List<BondModel> _filteredBonds() {
    final all = widget.controller.bonds;
    return switch (_filter) {
      _BondsFilter.romance => all.where((b) => b.bondType == BondType.romance).toList(growable: false),
      _BondsFilter.friendship => all.where((b) => b.bondType == BondType.friendship).toList(growable: false),
      _BondsFilter.casual => all.where((b) => b.bondType == BondType.casual).toList(growable: false),
      _BondsFilter.all => all,
      _BondsFilter.newBonds => const <BondModel>[],
    };
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.controller,
      builder: (context, _) {
        final pendingCount = widget.controller.receivedBondInvites.length;
        final visibleBonds = _filteredBonds();

        return SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text('Para depois de hoje', style: Theme.of(context).textTheme.headlineMedium),
                  ),
                  TextButton.icon(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => KeepsakeDrawerScreen(controller: widget.controller),
                      ),
                    ),
                    icon: const Icon(Icons.inventory_2_outlined, size: 18),
                    label: Text(
                      widget.controller.drawerNotes.isEmpty
                          ? 'Gavetinha'
                          : 'Gavetinha (${widget.controller.drawerNotes.length})',
                    ),
                  ),
                  IconButton(
                    tooltip: 'Atualizar laços e convites',
                    onPressed: widget.controller.refreshBondsAndInvites,
                    icon: const Icon(Icons.refresh_rounded),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                'Escolha com calma para qual Laço deseja escrever o próximo guardanapo.',
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              if (widget.controller.bondsHeaderBanner != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFDBF3E8),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.check_circle_outline_rounded, color: NapkinTheme.successGreen, size: 20),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          widget.controller.bondsHeaderBanner!,
                          style: const TextStyle(
                            color: NapkinTheme.successGreen,
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                          ),
                        ),
                      ),
                      IconButton(
                        iconSize: 18,
                        onPressed: widget.controller.clearBondsBanner,
                        icon: const Icon(Icons.close_rounded, color: NapkinTheme.successGreen),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 14),
              // Filtros que separam os recadinhos por tipo de Laço + Painel de Novos Laços
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    _filterChip(_BondsFilter.all, 'Todos (${widget.controller.bonds.length})'),
                    const SizedBox(width: 8),
                    _filterChip(_BondsFilter.romance, 'Romance'),
                    const SizedBox(width: 8),
                    _filterChip(_BondsFilter.friendship, 'Amizade'),
                    const SizedBox(width: 8),
                    _filterChip(_BondsFilter.casual, 'Casuais'),
                    const SizedBox(width: 8),
                    _filterChip(
                      _BondsFilter.newBonds,
                      pendingCount > 0 ? 'Novos Laços ($pendingCount)' : 'Novos Laços',
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              if (_filter == _BondsFilter.newBonds)
                _buildNewBondsPanel(context)
              else if (visibleBonds.isEmpty) ...[
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SvgPicture.asset('assets/brand/Nappi.svg', height: 90),
                    const SizedBox(width: 8),
                    SvgPicture.asset('assets/brand/Notty.svg', height: 90),
                  ],
                ),
                const SizedBox(height: 12),
                NapkinPaperCard(
                  text: _filter == _BondsFilter.all
                      ? 'Quando os dois aceitarem manter contato, a plantinha do laço começa aqui.'
                      : 'Nenhum laço nesta categoria ainda.',
                  preferReadableFont: widget.controller.preferReadableNoteFont,
                ),
                const SizedBox(height: 14),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
                  ),
                  onPressed: () => setState(() => _filter = _BondsFilter.newBonds),
                  icon: const Icon(Icons.add_circle_outline_rounded),
                  label: const Text('Buscar ou aceitar novos laços'),
                ),
              ] else
                ...visibleBonds.map((bond) => _buildBondCard(context, bond)),
            ],
          ),
        );
      },
    );
  }

  Widget _filterChip(_BondsFilter value, String label) {
    final selected = _filter == value;
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      selectedColor: NapkinTheme.supportPeach,
      onSelected: (_) {
        setState(() => _filter = value);
        if (value == _BondsFilter.newBonds) {
          widget.controller.refreshBondsAndInvites();
        }
      },
    );
  }

  Widget _buildNewBondsPanel(BuildContext context) {
    final received = widget.controller.receivedBondInvites;
    final sent = widget.controller.sentBondInvites;
    final circlePeers = widget.controller.nearbyPeers;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text('Convites recebidos', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        const SizedBox(height: 8),
        if (received.isEmpty)
          const Text('Nenhum convite pendente no momento.',
              style: TextStyle(color: NapkinTheme.textMuted))
        else
          ...received.map(
            (inv) => Container(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: NapkinTheme.cardSurface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFE5D8CE)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      SvgPicture.asset(avatarAssetPath(inv.peerAvatar), height: 42),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(inv.peerNickname,
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                            Text('${inv.sourceLabel} • inicia como Laço Casual (7d)',
                                style: Theme.of(context).textTheme.bodyMedium),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: ElevatedButton(
                          onPressed: () async {
                            final ok = await widget.controller
                                .respondToPendingInvite(inv.inviteId, accept: true);
                            if (ok && mounted) {
                              setState(() {
                                _filter = _BondsFilter.all;
                                _newBondsFeedback = null;
                              });
                            }
                          },
                          child: const Text('Aceitar laço'),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: OutlinedButton(
                          style: OutlinedButton.styleFrom(
                            minimumSize: const Size(0, NapkinTheme.minTouchTarget),
                          ),
                          onPressed: () =>
                              widget.controller.respondToPendingInvite(inv.inviteId, accept: false),
                          child: const Text('Agora não'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),

        const SizedBox(height: 18),
        const Text('Buscar ou compartilhar por código temporário',
            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        const SizedBox(height: 6),
        const Text(
          'Sem busca pública por nome ou telefone: compartilhe um código de 6 caracteres (10 min, uso único) com quem você escolheu.',
          style: TextStyle(fontSize: 13, color: NapkinTheme.textMuted),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: TextField(
                controller: _inviteCodeCtrl,
                textCapitalization: TextCapitalization.characters,
                maxLength: 6,
                decoration: const InputDecoration(
                  labelText: 'Código de 6 caracteres',
                  hintText: 'Ex.: NAP7K2',
                  counterText: '',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
              ),
            ),
            const SizedBox(width: 8),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                minimumSize: const Size(96, NapkinTheme.minTouchTarget),
              ),
              onPressed: _busyCode
                  ? null
                  : () async {
                      final code = _inviteCodeCtrl.text.trim();
                      if (code.length < 6) return;
                      setState(() => _busyCode = true);
                      final res = await widget.controller.redeemPeerInviteCode(code);
                      if (!mounted) return;
                      setState(() {
                        _busyCode = false;
                        _newBondsFeedback = res.message;
                        if (res.ok) _inviteCodeCtrl.clear();
                      });
                    },
              child: const Text('Buscar'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(
            minimumSize: const Size(double.infinity, NapkinTheme.minTouchTarget),
          ),
          onPressed: _busyCode
              ? null
              : () async {
                  setState(() => _busyCode = true);
                  final code = await widget.controller.generateMyInviteCode();
                  if (!mounted) return;
                  setState(() {
                    _busyCode = false;
                    _newBondsFeedback = code != null
                        ? 'Seu código temporário (10 min): $code — passe pessoalmente para a outra pessoa buscar.'
                        : 'Sem conexão com a API para gerar código agora.';
                  });
                },
          icon: const Icon(Icons.qr_code_2_rounded),
          label: Text(
            widget.controller.myGeneratedInviteCode != null
                ? 'Meu código ativo: ${widget.controller.myGeneratedInviteCode} (gerar outro)'
                : 'Gerar meu código de convite (10 min)',
          ),
        ),
        if (_newBondsFeedback != null) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: NapkinTheme.supportLavender,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(_newBondsFeedback!, style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
        ],

        if (sent.isNotEmpty) ...[
          const SizedBox(height: 18),
          const Text('Convites enviados', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
          const SizedBox(height: 8),
          ...sent.map(
            (inv) => ListTile(
              contentPadding: EdgeInsets.zero,
              leading: SvgPicture.asset(avatarAssetPath(inv.peerAvatar), height: 36),
              title: Text(inv.peerNickname),
              subtitle: const Text('Aguardando aceite mútuo'),
            ),
          ),
        ],

        if (circlePeers.isNotEmpty) ...[
          const SizedBox(height: 18),
          const Text('Pessoas no seu Círculo atual',
              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
          const SizedBox(height: 8),
          ...circlePeers.map(
            (peer) => Card(
              child: ListTile(
                leading: SvgPicture.asset(avatarAssetPath(peer.avatar), height: 36),
                title: Text(peer.nickname, style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: const Text('Convite liberado após resposta recíproca'),
                trailing: TextButton(
                  onPressed: () async {
                    final res = await widget.controller.inviteCirclePeerToBond(peer.sessionId);
                    if (!mounted) return;
                    setState(() => _newBondsFeedback = res.message);
                  },
                  child: const Text('Convidar'),
                ),
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _buildBondCard(BuildContext context, BondModel bond) {
    final cadenceReady = bond.cadence.canSendNow;
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(16),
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
              SvgPicture.asset(avatarAssetPath(bond.peerAvatar), height: 48),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(bond.peerNickname,
                        style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
                    Text(_bondTypeLabel(bond), style: Theme.of(context).textTheme.bodyMedium),
                  ],
                ),
              ),
              if (bond.muted) const Icon(Icons.notifications_off_outlined, size: 20),
            ],
          ),
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: cadenceReady ? const Color(0xFFDBF3E8) : NapkinTheme.supportLavender,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                _cadenceBadgeText(bond.cadence),
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: cadenceReady ? NapkinTheme.successGreen : NapkinTheme.actionPurple,
                ),
              ),
            ),
          ),
          if (bond.lastMessagePreview != null && bond.lastMessagePreview!.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(
              'Último recadinho: “${bond.lastMessagePreview!}”',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 13, fontStyle: FontStyle.italic, color: NapkinTheme.textMuted),
            ),
          ],
          // Sinalização 1/2/3 Candidatos: SOMENTE em Laço Casual com flerte mútuo (ADR-007)
          if (bond.bondType == BondType.casual &&
              bond.isMutualFlirt &&
              bond.peerRomanceCandidateCount != null) ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: RomanceCandidatesBadge(candidateCount: bond.peerRomanceCandidateCount!),
            ),
          ],
          if (bond.progressBar != null) ...[
            const SizedBox(height: 12),
            BondProgressBarWidget(model: bond.progressBar!),
          ],
          if (bond.bondType == BondType.romance && bond.celebrationSuggestions.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: NapkinTheme.supportLavender,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Text(
                'Sugestão de celebração (30d): ${bond.celebrationSuggestions.first}',
                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
            ),
          ],
          const SizedBox(height: 12),
          ElevatedButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute(
                builder: (_) => BondChatScreen(controller: widget.controller, bond: bond),
              ),
            ),
            child: const Text('Abrir caderno de recadinhos'),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, NapkinTheme.minTouchTarget)),
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => UnbondConfirmScreen(controller: widget.controller, bond: bond),
                    ),
                  ),
                  child: const Text('Desfazer laço'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextButton(
                  style: TextButton.styleFrom(minimumSize: const Size(0, NapkinTheme.minTouchTarget)),
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => SafetyActionScreen(
                        controller: widget.controller,
                        targetRef: bond.bondId,
                        targetNickname: bond.peerNickname,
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
