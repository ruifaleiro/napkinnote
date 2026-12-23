import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:napkin_note/app.dart';
import 'package:napkin_note/core/models/napkin_models.dart';
import 'package:napkin_note/core/state/app_controller.dart';

void _setPhoneViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(430, 932);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(() {
    tester.view.resetPhysicalSize();
    tester.view.resetDevicePixelRatio();
  });
}

/// Testes de widget e regras de UI Flutter (WCAG 2.2 AA, privacidade, 32 telas e ADR-007/008/009).
void main() {
  testWidgets('Presença inicia desligada e inspiração cristã inicia desligada localmente', (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController()
      ..completeOnboarding(userNickname: 'Teste', avatar: AvatarChoice.nappi);

    expect(controller.presenceState, CirclePresenceState.off);
    expect(controller.devotionalEnabledLocally, false);
    expect(controller.romanceModeEnabledByServer, false);

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    expect(find.text('Círculo'), findsOneWidget);
    expect(find.text('Recados'), findsOneWidget);
    expect(find.text('Laços'), findsOneWidget);
    expect(find.text('Perfil'), findsOneWidget);
    expect(find.text('Quer aparecer por perto?'), findsOneWidget);
  });

  testWidgets('Aba Laços: selo 1–3 candidatos, conversa no Laço, regar plantinha e Tela 28 (Desfazer)',
      (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController()
      ..completeOnboarding(userNickname: 'Teste', avatar: AvatarChoice.nappi);

    controller.bonds.add(
      const BondModel(
        bondId: 'b-1',
        peerNickname: 'Sol',
        peerAvatar: AvatarChoice.notty,
        bondType: BondType.casual,
        romanceStage: null,
        lifecycleLabel: '7 dias',
        isMutualFlirt: true,
        peerRomanceCandidateCount: 2,
        progressBar: ProgressBarModel(
          kind: 'FLIRT',
          percent: 45,
          plantStage: PlantStage.broto,
          vitalityScore: 84,
          cultivationPoints: 32,
          stepLabel: 'Flerte mútuo • etapa 2/5',
          daysUntilRenewal: 5,
          needsWatering: false,
        ),
        celebrationSuggestions: [],
        muted: false,
      ),
    );
    controller.bondMessages['b-1'] = const [
      BondMessageModel(
        messageId: 'm-1',
        fromSelf: false,
        category: NoteCategory.friendship,
        body: 'Obrigado pela conversa gentil de hoje!',
        sentLabel: 'agora',
      ),
    ];

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Laços'));
    await tester.pumpAndSettle();

    expect(find.text('2 Candidatos a Laço de Romance'), findsOneWidget);
    expect(find.text('Flerte mútuo • etapa 2/5'), findsOneWidget);

    final openChatBtn = find.text('Abrir caderno de recadinhos');
    await tester.ensureVisible(openChatBtn);
    await tester.tap(openChatBtn);
    await tester.pumpAndSettle();

    expect(find.textContaining('Obrigado pela conversa gentil de hoje!'), findsOneWidget);
    final waterBtn = find.text('Regar plantinha (reação gentil privada)');
    await tester.ensureVisible(waterBtn);
    await tester.tap(waterBtn);
    await tester.pumpAndSettle();
    expect(find.text('Plantinha regada com gratidão!'), findsOneWidget);
  });

  testWidgets('Aba Recados: recusa silenciosa abre Tela 32 e resposta recíproca abre convite de Laço (Tela 15)',
      (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController()
      ..completeOnboarding(userNickname: 'Teste', avatar: AvatarChoice.nappi);

    controller.circleNotes.addAll(const [
      CircleNoteModel(
        messageId: 'n-1',
        peerSessionId: 's-1',
        peerNickname: 'Bia',
        peerAvatar: AvatarChoice.nappi,
        category: NoteCategory.friendship,
        body: 'Oi! Gostei muito da sua xícara de café.',
        isReply: false,
        receivedLabel: 'agora',
        canInviteBond: false,
      ),
      CircleNoteModel(
        messageId: 'n-2',
        peerSessionId: 's-2',
        peerNickname: 'Teo',
        peerAvatar: AvatarChoice.notty,
        category: NoteCategory.friendship,
        body: 'Também adorei trocar dicas de livros!',
        isReply: true,
        receivedLabel: 'agora',
        canInviteBond: true,
      ),
    ]);

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Recados'));
    await tester.pumpAndSettle();

    final inviteBtn = find.text('Guardar este laço?');
    await tester.ensureVisible(inviteBtn);
    await tester.tap(inviteBtn);
    await tester.pumpAndSettle();
    expect(find.text('Convidar Teo para um Laço Casual (7 dias)?'), findsOneWidget);

    final notNowBtn = find.text('Agora não');
    await tester.ensureVisible(notNowBtn);
    await tester.tap(notNowBtn);
    await tester.pumpAndSettle();

    final declineBtn = find.text('Deixar passar');
    await tester.ensureVisible(declineBtn);
    await tester.tap(declineBtn);
    await tester.pumpAndSettle();
    expect(find.text('Você deixou este recadinho passar.'), findsOneWidget);
  });

  testWidgets('Aba Perfil: inspiração cristã opcional local (Tela 30) e navegação para Privacidade/DSAR',
      (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController()
      ..completeOnboarding(userNickname: 'Lia', avatar: AvatarChoice.nappi);

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Perfil'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Hoje, quem precisa que você escute sem pressa?'), findsNothing);
    final devotionalToggle = find.text('Inspiração cristã (opcional e privada)');
    await tester.ensureVisible(devotionalToggle);
    await tester.tap(devotionalToggle);
    await tester.pumpAndSettle();
    expect(find.textContaining('Hoje, quem precisa que você escute sem pressa?'), findsOneWidget);

    final privacyTile = find.text('Privacidade, exportação e exclusão de conta (DSAR)');
    await tester.ensureVisible(privacyTile);
    await tester.tap(privacyTile);
    await tester.pumpAndSettle();
    expect(find.text('Exportar meus dados (LGPD / Portabilidade)'), findsOneWidget);
    expect(find.text('Solicitar exclusão definitiva da conta'), findsOneWidget);
  });

  testWidgets('Onboarding exibe as 4 capivarinhas com SVGs próprios (Nappi, Notty, Cacau e Mel)',
      (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController();

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Começar'));
    await tester.pumpAndSettle();

    final acceptBtn = find.text('Aceitar e seguir');
    await tester.ensureVisible(acceptBtn);
    await tester.tap(acceptBtn);
    await tester.pumpAndSettle();

    expect(find.text('✓ Nappi'), findsOneWidget);
    expect(find.text('Notty'), findsOneWidget);
    expect(find.text('Cacau'), findsOneWidget);
    expect(find.text('Mel'), findsOneWidget);

    expect(avatarAssetPath(AvatarChoice.cacau), 'assets/brand/Cacau.svg');
    expect(avatarAssetPath(AvatarChoice.mel), 'assets/brand/Mel.svg');
  });

  testWidgets('ADR-010: Aba Laços separa por tipo, exibe painel Novos Laços e ritmo cadenciado',
      (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController()
      ..completeOnboarding(userNickname: 'Rui', avatar: AvatarChoice.nappi);

    controller.bonds.addAll(const [
      BondModel(
        bondId: 'b-rom',
        peerNickname: 'Mariana',
        peerAvatar: AvatarChoice.mel,
        bondType: BondType.romance,
        romanceStage: RomanceStage.married,
        lifecycleLabel: 'Celebração 30d',
        isMutualFlirt: false,
        peerRomanceCandidateCount: null,
        progressBar: null,
        celebrationSuggestions: ['Um café juntos este mês!'],
        muted: false,
        cadence: BondCadenceModel(canSendNow: false, cooldownRemainingSeconds: 150),
      ),
      BondModel(
        bondId: 'b-ami',
        peerNickname: 'Teo',
        peerAvatar: AvatarChoice.cacau,
        bondType: BondType.friendship,
        romanceStage: null,
        lifecycleLabel: 'Renovação 30d',
        isMutualFlirt: false,
        peerRomanceCandidateCount: null,
        progressBar: null,
        celebrationSuggestions: [],
        muted: false,
      ),
    ]);
    controller.receivedBondInvites.add(
      const PendingBondInviteModel(
        inviteId: 'inv-1',
        peerNickname: 'Bia',
        peerAvatar: AvatarChoice.notty,
        isReceived: true,
        sourceLabel: 'Via código temporário',
      ),
    );

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Laços'));
    await tester.pumpAndSettle();

    // Filtro Romance mostra somente Mariana (e mostra selo de ritmo cadenciado)
    await tester.tap(find.text('Romance'));
    await tester.pumpAndSettle();
    expect(find.text('Mariana'), findsOneWidget);
    expect(find.text('Teo'), findsNothing);
    expect(find.textContaining('Ritmo de guardanapo'), findsOneWidget);

    // Painel Novos Laços mostra convite recebido e busca por código de 6 caracteres
    final newBondsChip = find.text('Novos Laços (1)');
    await tester.ensureVisible(newBondsChip);
    await tester.tap(newBondsChip);
    await tester.pumpAndSettle();
    expect(find.text('Convites recebidos'), findsOneWidget);
    expect(find.text('Bia'), findsOneWidget);
    expect(find.text('Código de 6 caracteres'), findsOneWidget);
  });

  testWidgets('ADR-011 e ADR-012: Gavetinha de Recadinhos (guardar/buscar) e animação de chegada da Nappi/Notty',
      (tester) async {
    _setPhoneViewport(tester);
    final controller = NapkinAppController()
      ..completeOnboarding(userNickname: 'Rui', avatar: AvatarChoice.nappi);

    const bond = BondModel(
      bondId: 'b-gav',
      peerNickname: 'Mariana',
      peerAvatar: AvatarChoice.mel,
      bondType: BondType.romance,
      romanceStage: RomanceStage.married,
      lifecycleLabel: 'Celebração 30d',
      isMutualFlirt: false,
      peerRomanceCandidateCount: null,
      progressBar: null,
      celebrationSuggestions: [],
      muted: false,
    );
    controller.bonds.add(bond);
    controller.bondMessages['b-gav'] = const [
      BondMessageModel(
        messageId: 'm-gav-1',
        fromSelf: false,
        category: NoteCategory.romance,
        body: 'Amo nosso café da manhã juntos todos os dias!',
        sentLabel: 'hoje',
      ),
    ];

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Laços'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Abrir caderno de recadinhos'));
    await tester.pumpAndSettle();

    final saveBtn = find.text('Guardar na gavetinha');
    await tester.ensureVisible(saveBtn);
    await tester.tap(saveBtn);
    await tester.pumpAndSettle();
    expect(find.text('Na gavetinha'), findsOneWidget);

    // Volta para Laços e abre a Gavetinha (1)
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Gavetinha (1)'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Amo nosso café da manhã juntos'), findsOneWidget);

    // Busca por palavra na gavetinha
    await tester.enterText(find.byType(TextField), 'café');
    await tester.pumpAndSettle();
    expect(find.textContaining('Amo nosso café da manhã juntos'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'inexistente');
    await tester.pumpAndSettle();
    expect(find.textContaining('Nenhum recadinho encontrado'), findsOneWidget);

    // Volta e testa animação pitoresca de chegada de recadinho
    await tester.pageBack();
    await tester.pumpAndSettle();
    controller.triggerArrivalAnimationPreview('Mariana');
    await tester.pumpAndSettle();
    expect(find.text('Abrir meu recadinho'), findsOneWidget);
    await tester.tap(find.text('Abrir meu recadinho'));
    await tester.pumpAndSettle();
    expect(controller.selectedTabIndex, 1);
  });
}
