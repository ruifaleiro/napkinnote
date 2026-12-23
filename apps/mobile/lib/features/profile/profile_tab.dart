import 'package:flutter/material.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';
import '../../core/widgets/napkin_courier_animations.dart';
import '../../core/widgets/napkin_paper_card.dart';
import 'profile_subscreens.dart';

/// Aba Perfil (Telas 21 e 30 + acessibilidade, som Fi-fí Alegre, bloqueados, ajuda, DSAR e diagnóstico).
class ProfileTab extends StatelessWidget {
  const ProfileTab({super.key, required this.controller});

  final NapkinAppController controller;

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
              Text(
                controller.nickname.isEmpty ? 'Seu perfil' : controller.nickname,
                style: Theme.of(context).textTheme.headlineMedium,
              ),
              const SizedBox(height: 6),
              Text('Conta verificada • apelido público', style: Theme.of(context).textTheme.bodyMedium),
              const SizedBox(height: 16),

              // Acessibilidade: alternativa legível em Nunito para recados manuscritos (WCAG 2.2 AA)
              SwitchListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                title: const Text('Usar fonte legível (Nunito) nos recados'),
                subtitle: const Text('Substitui a caligrafia Caveat por letra reta de alta legibilidade.'),
                value: controller.preferReadableNoteFont,
                onChanged: controller.setReadableNoteFont,
              ),

              // Notificações com som oficial Fi-fí Alegre (ADR-009) e prévia sempre oculta
              SwitchListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                title: const Text('Som de notificação “Fi-fí Alegre”'),
                subtitle: const Text('Prévia de texto permanece sempre oculta na tela bloqueada.'),
                value: controller.notificationSoundFifiEnabled,
                onChanged: controller.setNotificationSoundFifi,
              ),
              Padding(
                padding: const EdgeInsets.only(left: 12, bottom: 8),
                child: Wrap(
                  spacing: 8,
                  children: [
                    TextButton.icon(
                      onPressed: controller.previewFifiSound,
                      icon: const Icon(Icons.volume_up_rounded, size: 18),
                      label: const Text('Ouvir som “Fi-fí Alegre”'),
                    ),
                    TextButton.icon(
                      onPressed: () async {
                        await showNapkinCourierSendAnimation(
                          context,
                          recipientNickname: 'um amigo',
                        );
                        controller.triggerArrivalAnimationPreview('Nappi & Notty');
                      },
                      icon: const Icon(Icons.auto_awesome_rounded, size: 18),
                      label: const Text('Ver animação de entrega'),
                    ),
                  ],
                ),
              ),

              // Reflexão cristã privada, opcional, desligada por padrão e salva SOMENTE localmente (§2, Tela 30)
              SwitchListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                title: const Text('Inspiração cristã (opcional e privada)'),
                subtitle: const Text('Fica salva apenas neste aparelho. Nunca é compartilhada ou usada em métricas.'),
                value: controller.devotionalEnabledLocally,
                onChanged: controller.setLocalDevotionalEnabled,
              ),

              if (controller.devotionalEnabledLocally) ...[
                const SizedBox(height: 12),
                NapkinPaperCard(
                  text: 'Hoje, quem precisa que você escute sem pressa?',
                  preferReadableFont: controller.preferReadableNoteFont,
                  footerLabel:
                      'Tiago 1,19 • convite à escuta. Se quiser orar por alguém, peça permissão e acolha qualquer resposta.',
                ),
              ],

              const SizedBox(height: 16),
              _sectionTile(
                context,
                title: 'Contas bloqueadas (${controller.locallyBlockedRefs.length})',
                subtitle: 'Bloqueio bidirecional silencioso, imediato mesmo sem conexão.',
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => BlockedAccountsScreen(controller: controller)),
                ),
              ),
              const SizedBox(height: 10),
              _sectionTile(
                context,
                title: 'Ajuda, suporte pós-saída e recursos',
                subtitle: 'Registre denúncias após sair do círculo ou acompanhe protocolos confirmados.',
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => HelpAndAppealsScreen(controller: controller)),
                ),
              ),
              const SizedBox(height: 10),
              _sectionTile(
                context,
                title: 'Privacidade, exportação e exclusão de conta (DSAR)',
                subtitle: 'Exporte seus dados, revogue consentimentos ou solicite exclusão definitiva.',
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => PrivacyDsarScreen(controller: controller)),
                ),
              ),
              const SizedBox(height: 10),
              _sectionTile(
                context,
                title: 'Diagnóstico API & Bluetooth (Etapa de Teste)',
                subtitle: controller.lastApiReachable
                    ? 'Conectado (${controller.lastApiRegion ?? "local"})'
                    : 'Configurar servidor local de testes e verificar suporte BLE.',
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => ServerDiagnosticsScreen(controller: controller)),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _sectionTile(
    BuildContext context, {
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: NapkinTheme.cardSurface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFFE5D8CE)),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                  const SizedBox(height: 4),
                  Text(subtitle, style: Theme.of(context).textTheme.bodyMedium),
                ],
              ),
            ),
            const Icon(Icons.chevron_right_rounded, color: NapkinTheme.textMuted),
          ],
        ),
      ),
    );
  }
}
