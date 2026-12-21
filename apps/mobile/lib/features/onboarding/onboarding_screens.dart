import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../../core/models/napkin_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/napkin_theme.dart';

/// Fluxo real de primeiro acesso (Telas 01 a 04 do Protótipo, sem botões/dados simulados).
class OnboardingFlow extends StatefulWidget {
  const OnboardingFlow({super.key, required this.controller});

  final NapkinAppController controller;

  @override
  State<OnboardingFlow> createState() => _OnboardingFlowState();
}

class _OnboardingFlowState extends State<OnboardingFlow> {
  int _step = 0; // 0=Abertura, 1=Acordo, 2=Avatar+Apelido, 3=Foto detalhe opcional
  AvatarChoice _avatar = AvatarChoice.nappi;
  final TextEditingController _nicknameCtrl = TextEditingController();
  final TextEditingController _detailAltCtrl = TextEditingController();

  @override
  void dispose() {
    _nicknameCtrl.dispose();
    _detailAltCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: switch (_step) {
            0 => _buildWelcome(context),
            1 => _buildCovenant(context),
            2 => _buildAvatarAndNickname(context),
            _ => _buildDetailPhotoStep(context),
          },
        ),
      ),
    );
  }

  Widget _buildWelcome(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 16),
        Center(
          child: SvgPicture.asset(
            'assets/brand/Napkin_Note_06.svg',
            height: 92,
            semanticsLabel: 'Logo Napkin Note',
          ),
        ),
        const SizedBox(height: 20),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            SvgPicture.asset('assets/brand/Nappi.svg', height: 120, semanticsLabel: 'Nappi'),
            const SizedBox(width: 12),
            SvgPicture.asset('assets/brand/Notty.svg', height: 120, semanticsLabel: 'Notty'),
          ],
        ),
        const SizedBox(height: 24),
        Text('Um recadinho pra você!', style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 12),
        Text(
          'Uma palavra gentil pode mudar o dia de quem está por perto.',
          style: Theme.of(context).textTheme.bodyLarge,
        ),
        const SizedBox(height: 28),
        ElevatedButton(
          onPressed: () => setState(() => _step = 1),
          child: const Text('Começar'),
        ),
      ],
    );
  }

  Widget _buildCovenant(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Aqui, a gente cuida das palavras.', style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 12),
        Text(
          'O amor de Cristo inspira este espaço. Pessoas de qualquer crença são bem-vindas.',
          style: Theme.of(context).textTheme.bodyLarge,
        ),
        const SizedBox(height: 16),
        _principleCard(
          context,
          'Gentileza primeiro',
          'Sem palavrões, ofensas, assédio, teor sexual ou pressão religiosa. Todos os recados passam por moderação.',
        ),
        const SizedBox(height: 12),
        _principleCard(
          context,
          'Um convite basta',
          'Respeite o silêncio e a recusa. Pergunte antes de compartilhar uma oração.',
        ),
        const SizedBox(height: 12),
        _principleCard(
          context,
          'Sua conta é pessoal (18+)',
          'Piloto para adultos com conta e idade verificadas. Use um apelido público e uma capivarinha.',
        ),
        const SizedBox(height: 24),
        ElevatedButton(
          onPressed: () => setState(() => _step = 2),
          child: const Text('Aceitar e seguir'),
        ),
        const SizedBox(height: 12),
        TextButton(
          onPressed: () => setState(() => _step = 0),
          child: const Text('Voltar'),
        ),
      ],
    );
  }

  Widget _buildAvatarAndNickname(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Qual é a sua capivarinha?', style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 8),
        Text(
          'Use um apelido e um avatar. Sua foto de rosto fica de fora.',
          style: Theme.of(context).textTheme.bodyLarge,
        ),
        const SizedBox(height: 16),
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 12,
          crossAxisSpacing: 12,
          childAspectRatio: 1.15,
          children: AvatarChoice.values.map((choice) {
            final selected = _avatar == choice;
            final label = switch (choice) {
              AvatarChoice.nappi => 'Nappi',
              AvatarChoice.notty => 'Notty',
              AvatarChoice.cacau => 'Cacau',
              AvatarChoice.mel => 'Mel',
            };
            final asset = (choice == AvatarChoice.notty || choice == AvatarChoice.mel)
                ? 'assets/brand/Notty.svg'
                : 'assets/brand/Nappi.svg';
            return InkWell(
              onTap: () => setState(() => _avatar = choice),
              borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: selected ? NapkinTheme.supportPeach : NapkinTheme.supportLavender,
                  borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
                  border: Border.all(
                    color: selected ? NapkinTheme.actionPurple : Colors.transparent,
                    width: 2.5,
                  ),
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SvgPicture.asset(asset, height: 64, semanticsLabel: 'Avatar $label'),
                    const SizedBox(height: 6),
                    Text(
                      selected ? '✓ $label' : label,
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
                    ),
                  ],
                ),
              ),
            );
          }).toList(growable: false),
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _nicknameCtrl,
          maxLength: 30,
          decoration: const InputDecoration(
            labelText: 'Seu apelido público',
            hintText: 'Como você prefere ser chamado(a)?',
            border: OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 16),
        ElevatedButton(
          onPressed: () {
            if (_nicknameCtrl.text.trim().length < 2) return;
            setState(() => _step = 3);
          },
          child: const Text('Continuar'),
        ),
      ],
    );
  }

  Widget _buildDetailPhotoStep(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Um detalhe seu (opcional)', style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 8),
        Text(
          'Que objeto conta um pedacinho da sua história? Ex.: uma caneca pintada à mão, um livro ou bordado.',
          style: Theme.of(context).textTheme.bodyLarge,
        ),
        const SizedBox(height: 12),
        _principleCard(
          context,
          'Segurança da foto',
          'Evite rostos, nomes, placas, documentos e endereços. Removemos metadados EXIF e revisamos antes de publicar. A foto aprovada só aparece ao abrir seu perfil autorizado.',
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _detailAltCtrl,
          maxLength: 160,
          decoration: const InputDecoration(
            labelText: 'Descrição acessível do detalhe (opcional)',
            hintText: 'Ex.: Caneca lilás de cerâmica com margarida branca',
            border: OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 20),
        ElevatedButton(
          onPressed: () => widget.controller.completeOnboarding(
            userNickname: _nicknameCtrl.text,
            avatar: _avatar,
            detailAlt: _detailAltCtrl.text,
          ),
          child: const Text('Concluir perfil'),
        ),
      ],
    );
  }

  Widget _principleCard(BuildContext context, String title, String body) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: NapkinTheme.cardSurface,
        borderRadius: BorderRadius.circular(NapkinTheme.cardRadius),
        border: Border.all(color: const Color(0xFFE5D8CE)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
          const SizedBox(height: 4),
          Text(body, style: Theme.of(context).textTheme.bodyMedium),
        ],
      ),
    );
  }
}
