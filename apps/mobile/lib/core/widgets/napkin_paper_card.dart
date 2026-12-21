import 'package:flutter/material.dart';
import '../theme/napkin_theme.dart';

/// Guardanapo de papel oficial da Napkin Note:
/// - Visual de papel quente (#FFFFFF sobre fundo #FFFAF4) com costura pontilhada e canto inferior dobrado
/// - Tipografia Caveat 700 (27) por padrão, com alternativa legível em Nunito (WCAG 2.2 AA)
/// - Animação suave de dobra de 180 ms que respeita `MediaQuery.disableAnimationsOf(context)`
class NapkinPaperCard extends StatelessWidget {
  const NapkinPaperCard({
    super.key,
    required this.text,
    required this.preferReadableFont,
    this.footerLabel,
    this.showHeartAccent = true,
  });

  final String text;
  final bool preferReadableFont;
  final String? footerLabel;
  final bool showHeartAccent;

  @override
  Widget build(BuildContext context) {
    final reducedMotion = MediaQuery.disableAnimationsOf(context);
    final noteStyle = Theme.of(context).textTheme.displaySmall?.copyWith(
          fontFamily: preferReadableFont ? 'Nunito' : 'Caveat',
          fontWeight: preferReadableFont ? FontWeight.w600 : FontWeight.w700,
          fontSize: preferReadableFont ? 20 : 27,
          color: NapkinTheme.textPrimary,
        );

    return Semantics(
      container: true,
      label: 'Recado no guardanapo: $text',
      child: AnimatedContainer(
        duration: reducedMotion ? Duration.zero : NapkinTheme.foldDeliveryDuration,
        curve: Curves.easeOut,
        decoration: BoxDecoration(
          color: NapkinTheme.cardSurface,
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(18),
            topRight: Radius.circular(18),
            bottomLeft: Radius.circular(18),
            bottomRight: Radius.circular(36), // Efeito de canto dobrado do guardanapo
          ),
          border: Border.all(color: const Color(0xFFE5D8CE), width: 1.5),
          boxShadow: const [
            BoxShadow(
              color: Color(0x1438253F),
              blurRadius: 12,
              offset: Offset(0, 6),
            ),
          ],
        ),
        padding: const EdgeInsets.all(20),
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: const Color(0xFFEDDFD5),
              width: 1.2,
            ),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text.rich(
                TextSpan(
                  children: [
                    TextSpan(text: text, style: noteStyle),
                    if (showHeartAccent)
                      const TextSpan(
                        text: ' ♡',
                        style: TextStyle(color: Color(0xFFFA5947), fontSize: 22),
                      ),
                  ],
                ),
              ),
              if (footerLabel != null) ...[
                const SizedBox(height: 10),
                Text(
                  footerLabel!,
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
