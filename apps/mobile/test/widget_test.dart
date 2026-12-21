import 'package:flutter_test/flutter_test.dart';
import 'package:napkin_note/app.dart';
import 'package:napkin_note/core/models/napkin_models.dart';
import 'package:napkin_note/core/state/app_controller.dart';

/// Testes de widget e regras de UI Flutter (WCAG 2.2 AA, privacidade e ADR-007/008/009).
/// Status atual: IMPLEMENTADO SEM TESTE (aguarda instalação do Flutter SDK para `flutter test`).
void main() {
  testWidgets('Presença inicia desligada e inspiração cristã inicia desligada localmente', (tester) async {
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

  testWidgets('Aba Laços exibe barrinha de progressão e selo 1–3 candidatos apenas em flerte mútuo de Laço Casual',
      (tester) async {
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

    await tester.pumpWidget(NapkinNoteApp(controller: controller));
    await tester.tap(find.text('Laços'));
    await tester.pumpAndSettle();

    expect(find.text('2 Candidatos a Laço de Romance'), findsOneWidget);
    expect(find.text('Flerte mútuo • etapa 2/5'), findsOneWidget);
  });
}
