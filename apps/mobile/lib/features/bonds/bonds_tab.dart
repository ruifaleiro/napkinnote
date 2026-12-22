import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/bond_garden_widgets.dart';
import '../../core/widgets/napkin_paper_card.dart';
import '../safety/safety_screens.dart';
import 'bond_chat_screen.dart';

/// Aba Laços (Telas 16, 26–28 + ADR-007 e ADR-008):
/// - 3 Tipos de Laços: Laço Casual (7d->7d->15d x3), Laço de Amizade (30d sem romance) e Laço de Romance (30d exclusivo 1:1)
/// - Plantinha do Relacionamento + Barrinhas de Progressão (Flerte, Amizade e Romance)
/// - Ícone discreto de 1, 2 ou 3 Candidatos a Laço de Romance (somente em Laço Casual com flerte mútuo)
/// - Sugestões de celebração de 30 dias no Laço de Romance
class BondsTab extends StatelessWidget {
  const BondsTab({super.key, required this.controller});

  final NapkinAppController controller;

  String _bondTypeLabel(BondModel bond) {
    return switch (bond.bondType) {
      BondType.casual => 'Laço Casual • ${bond.lifecycleLabel}',
      BondType.friendship => 'Laço de Amizade • ${bond.lifecycleLabel}',
      BondType.romance => 'Laço de Romance (Exclusivo) • ${bond.lifecycleLabel}',
    };
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        return SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Para depois de hoje', style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 6),
              Text(
                'Aqui vocês cultivam seus laços pela internet, sem localização e sem histórico temporário.',
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 16),
              if (controller.bonds.isEmpty) ...[
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SvgPicture.asset('assets/brand/Nappi.svg', height: 96),
                    const SizedBox(width: 8),
                    SvgPicture.asset('assets/brand/Notty.svg', height: 96),
                  ],
                ),
                const SizedBox(height: 12),
                NapkinPaperCard(
                  text: 'Quando os dois aceitarem manter contato, a plantinha do laço começa aqui.',
                  preferReadableFont: controller.preferReadableNoteFont,
                ),
              ] else
                ...controller.bonds.map((bond) => _buildBondCard(context, bond)),
            ],
          ),
        );
      },
    );
  }

  Widget _buildBondCard(BuildContext context, BondModel bond) {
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
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(bond.peerNickname, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
                    Text(_bondTypeLabel(bond), style: Theme.of(context).textTheme.bodyMedium),
                  ],
                ),
              ),
              if (bond.muted) const Icon(Icons.notifications_off_outlined, size: 20),
            ],
          ),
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
                builder: (_) => BondChatScreen(controller: controller, bond: bond),
              ),
            ),
            child: const Text('Abrir conversa e regar plantinha'),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(minimumSize: const Size(0, NapkinTheme.minTouchTarget)),
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => UnbondConfirmScreen(controller: controller, bond: bond),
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
                        controller: controller,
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
