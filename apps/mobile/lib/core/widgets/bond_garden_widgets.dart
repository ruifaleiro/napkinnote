import 'package:flutter/material.dart';
import '../models/napkin_models.dart';
import '../theme/napkin_theme.dart';

/// Barrinha de progressão unificada para Flerte, Amizade e Romance (ADR-008),
/// exibindo estágio da plantinha (Semente -> Broto -> Flor -> Fruto), vitalidade e prazo.
class BondProgressBarWidget extends StatelessWidget {
  const BondProgressBarWidget({
    super.key,
    required this.model,
  });

  final ProgressBarModel model;

  String _stageText(PlantStage stage) {
    switch (stage) {
      case PlantStage.semente:
        return 'Semente';
      case PlantStage.broto:
        return 'Broto';
      case PlantStage.flor:
        return 'Flor';
      case PlantStage.fruto:
        return 'Fruto';
    }
  }

  IconData _stageIcon(PlantStage stage) {
    switch (stage) {
      case PlantStage.semente:
        return Icons.grain_rounded;
      case PlantStage.broto:
        return Icons.eco_outlined;
      case PlantStage.flor:
        return Icons.local_florist_outlined;
      case PlantStage.fruto:
        return Icons.spa_rounded;
    }
  }

  Color _accentColor() {
    switch (model.kind) {
      case 'ROMANCE':
        return const Color(0xFFAA3045);
      case 'FLIRT':
        return NapkinTheme.actionPurple;
      default:
        return NapkinTheme.successGreen;
    }
  }

  @override
  Widget build(BuildContext context) {
    final accent = _accentColor();
    final progress = (model.percent.clamp(0, 100)) / 100.0;

    return Semantics(
      label:
          '${model.stepLabel}. Progresso ${model.percent} por cento. Estágio ${_stageText(model.plantStage)}. Vitalidade ${model.vitalityScore} por cento.',
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: NapkinTheme.cardSurface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFFE5D8CE)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(_stageIcon(model.plantStage), color: accent, size: 20),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    model.stepLabel,
                    style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                          fontWeight: FontWeight.w700,
                          fontSize: 15,
                        ),
                  ),
                ),
                Text(
                  '${model.percent}%',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: accent,
                    fontSize: 14,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(999),
              child: LinearProgressIndicator(
                value: progress,
                minHeight: 10,
                backgroundColor: NapkinTheme.supportLavender,
                valueColor: AlwaysStoppedAnimation<Color>(accent),
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 12,
              runSpacing: 4,
              children: [
                Text(
                  'Plantinha: ${_stageText(model.plantStage)} (${model.cultivationPoints} pts)',
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                Text(
                  'Vitalidade: ${model.vitalityScore}%',
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                Text(
                  'Renova em ${model.daysUntilRenewal}d',
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
              ],
            ),
            if (model.needsWatering) ...[
              const SizedBox(height: 6),
              Text(
                'Sua plantinha sente falta de um recadinho gentil.',
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: NapkinTheme.actionPurple,
                      fontWeight: FontWeight.w700,
                    ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Ícone discreto de 1, 2 ou 3 Candidatos a Laço de Romance.
/// Regra ADR-007: exibido SOMENTE em Laços Casuais entre pessoas que flertam mutuamente,
/// antes da concretização de um Laço de Romance. Nunca exibe conteúdo nem nomes.
class RomanceCandidatesBadge extends StatelessWidget {
  const RomanceCandidatesBadge({
    super.key,
    required this.candidateCount,
  });

  final int candidateCount;

  @override
  Widget build(BuildContext context) {
    final label = candidateCount == 1
        ? '1 Candidato a Laço de Romance'
        : '$candidateCount Candidatos a Laço de Romance';
    return Semantics(
      label: 'Transparência de flerte: $label',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: NapkinTheme.supportPeach,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: const Color(0xFFE5C4AE)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.favorite_outline_rounded, size: 16, color: NapkinTheme.actionPurple),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                softWrap: true,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: NapkinTheme.textPrimary,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Seletor obrigatório dos 4 tipos de recadinho (Amizade, Familiar, Flerte, Romance — ADR-008)
/// com alvo de toque mínimo >= 48 unidades lógicas (WCAG 2.2 AA).
class NoteCategorySelector extends StatelessWidget {
  const NoteCategorySelector({
    super.key,
    required this.selected,
    required this.allowedCategories,
    required this.onChanged,
  });

  final NoteCategory selected;
  final Set<NoteCategory> allowedCategories;
  final ValueChanged<NoteCategory> onChanged;

  String _label(NoteCategory cat) {
    switch (cat) {
      case NoteCategory.friendship:
        return 'Amizade';
      case NoteCategory.family:
        return 'Familiar';
      case NoteCategory.flirt:
        return 'Flerte';
      case NoteCategory.romance:
        return 'Romance';
    }
  }

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: NoteCategory.values.map((cat) {
        final enabled = allowedCategories.contains(cat);
        final isSelected = selected == cat;
        return ConstrainedBox(
          constraints: const BoxConstraints(minHeight: NapkinTheme.minTouchTarget),
          child: ChoiceChip(
            label: Text(_label(cat)),
            selected: isSelected,
            onSelected: enabled ? (_) => onChanged(cat) : null,
            selectedColor: NapkinTheme.actionPurple,
            labelStyle: TextStyle(
              color: isSelected
                  ? Colors.white
                  : (enabled ? NapkinTheme.textPrimary : NapkinTheme.textMuted),
              fontWeight: FontWeight.w700,
            ),
            backgroundColor: NapkinTheme.supportLavender,
            disabledColor: const Color(0xFFF0ECEF),
          ),
        );
      }).toList(growable: false),
    );
  }
}
