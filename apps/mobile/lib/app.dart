import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'core/state/app_controller.dart';
import 'core/theme/napkin_theme.dart';
import 'core/widgets/napkin_courier_animations.dart';
import 'features/bonds/bonds_tab.dart';
import 'features/circle/circle_tab.dart';
import 'features/notes/notes_tab.dart';
import 'features/onboarding/onboarding_screens.dart';
import 'features/profile/profile_tab.dart';

class NapkinNoteApp extends StatefulWidget {
  const NapkinNoteApp({super.key, NapkinAppController? controller}) : _controller = controller;

  final NapkinAppController? _controller;

  @override
  State<NapkinNoteApp> createState() => _NapkinNoteAppState();
}

class _NapkinNoteAppState extends State<NapkinNoteApp> with WidgetsBindingObserver {
  late final NapkinAppController _controller = widget._controller ?? NapkinAppController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (widget._controller == null) {
      _controller.loadLocalPreferences();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _controller.resumeCircleForegroundBle();
    }
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return MaterialApp(
          title: 'Napkin Note',
          debugShowCheckedModeBanner: false,
          theme: NapkinTheme.light(preferReadableNoteFont: _controller.preferReadableNoteFont),
          supportedLocales: const [Locale('pt', 'BR'), Locale('en', 'US')],
          localizationsDelegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          home: _controller.onboardingCompleted
              ? _buildMainShell()
              : OnboardingFlow(controller: _controller),
        );
      },
    );
  }

  Widget _buildMainShell() {
    final pages = [
      CircleTab(controller: _controller),
      NotesTab(controller: _controller),
      BondsTab(controller: _controller),
      ProfileTab(controller: _controller),
    ];

    return Stack(
      children: [
        Scaffold(
          body: SafeArea(child: IndexedStack(index: _controller.selectedTabIndex, children: pages)),
          bottomNavigationBar: NavigationBar(
            selectedIndex: _controller.selectedTabIndex,
            onDestinationSelected: (idx) => _controller.switchToTab(idx),
            destinations: [
              const NavigationDestination(icon: Icon(Icons.radar_outlined), label: 'Círculo'),
              NavigationDestination(
                icon: Badge(
                  isLabelVisible: _controller.circleNotes.isNotEmpty,
                  label: Text('${_controller.circleNotes.length}'),
                  child: const Icon(Icons.mail_outline_rounded),
                ),
                label: 'Recados',
              ),
              NavigationDestination(
                icon: Badge(
                  isLabelVisible: _controller.receivedBondInvites.isNotEmpty,
                  label: Text('${_controller.receivedBondInvites.length}'),
                  child: const Icon(Icons.local_florist_outlined),
                ),
                label: 'Laços',
              ),
              const NavigationDestination(icon: Icon(Icons.person_outline_rounded), label: 'Perfil'),
            ],
          ),
        ),
        if (_controller.pendingArrivalSenderNickname != null)
          NapkinCourierArrivalOverlay(
            senderNickname: _controller.pendingArrivalSenderNickname!,
            onOpenNotes: () {
              _controller.dismissArrivalAnimation();
              _controller.switchToTab(1);
            },
            onDismiss: _controller.dismissArrivalAnimation,
          ),
      ],
    );
  }
}
