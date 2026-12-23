import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../theme/napkin_theme.dart';

enum CourierSendStyle { hopDash, slideGlide, joySpin, floatUp }

enum CourierArrivalStyle { parachuteDrop, peekABoo, skidStop, popUp }

/// Exibe uma animação divertida da Nappi ou do Notty pegando o guardanapo do usuário
/// e saindo da tela para fazer a entrega (4 variações pitorescas).
/// Respeita `MediaQuery.disableAnimationsOf(context)` (WCAG 2.2 AA).
Future<void> showNapkinCourierSendAnimation(
  BuildContext context, {
  required String recipientNickname,
  CourierSendStyle? forceStyle,
}) async {
  final reducedMotion = MediaQuery.disableAnimationsOf(context);
  if (reducedMotion) return;

  final rng = math.Random();
  final style = forceStyle ?? CourierSendStyle.values[rng.nextInt(CourierSendStyle.values.length)];
  final useNappi = rng.nextBool();

  await showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Entregando recadinho',
    barrierColor: const Color(0x6638253F),
    transitionDuration: const Duration(milliseconds: 180),
    pageBuilder: (dialogCtx, _, __) {
      return _NapkinCourierSendDialog(
        recipientNickname: recipientNickname,
        style: style,
        useNappi: useNappi,
      );
    },
  );
}

class _NapkinCourierSendDialog extends StatefulWidget {
  const _NapkinCourierSendDialog({
    required this.recipientNickname,
    required this.style,
    required this.useNappi,
  });

  final String recipientNickname;
  final CourierSendStyle style;
  final bool useNappi;

  @override
  State<_NapkinCourierSendDialog> createState() => _NapkinCourierSendDialogState();
}

class _NapkinCourierSendDialogState extends State<_NapkinCourierSendDialog>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1650),
  );

  @override
  void initState() {
    super.initState();
    _ctrl.forward().whenComplete(() {
      if (mounted) Navigator.of(context, rootNavigator: true).maybePop();
    });
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  String get _caption {
    final who = widget.useNappi ? 'Nappi' : 'Notty';
    return switch (widget.style) {
      CourierSendStyle.hopDash => '$who pegou seu guardanapo e saiu saltitando para ${widget.recipientNickname}!',
      CourierSendStyle.slideGlide => '$who deu uma deslizada elegante levando o recadinho!',
      CourierSendStyle.joySpin => '$who deu uma pirueta de alegria e partiu com o guardanapo!',
      CourierSendStyle.floatUp => '$who saiu flutuando bem leve para entregar seu recadinho!',
    };
  }

  @override
  Widget build(BuildContext context) {
    final asset = widget.useNappi ? 'assets/brand/Nappi.svg' : 'assets/brand/Notty.svg';

    return Material(
      type: MaterialType.transparency,
      child: Center(
        child: Container(
          margin: const EdgeInsets.symmetric(horizontal: 28),
          padding: const EdgeInsets.all(24),
          decoration: BoxDecoration(
            color: NapkinTheme.paperBackground,
            borderRadius: BorderRadius.circular(28),
            border: Border.all(color: const Color(0xFFE5D8CE), width: 2),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SizedBox(
                height: 160,
                width: double.infinity,
                child: ClipRect(
                  child: AnimatedBuilder(
                    animation: _ctrl,
                    builder: (context, _) {
                      final t = _ctrl.value;
                      // Fase 1 (0..0.32): entra e pega o recado; Fase 2 (0.32..1.0): sai da tela!
                      double dx = 0;
                      double dy = 0;
                      double angle = 0;
                      double scale = 1.0;

                      if (t < 0.32) {
                        final p = Curves.easeOutBack.transform(t / 0.32);
                        dx = -160 * (1 - p);
                        dy = -14 * math.sin(p * math.pi);
                        scale = 0.85 + 0.15 * p;
                      } else {
                        final p = ((t - 0.32) / 0.68).clamp(0.0, 1.0);
                        switch (widget.style) {
                          case CourierSendStyle.hopDash:
                            dx = 340 * Curves.easeIn.transform(p);
                            dy = -38 * (math.sin(p * math.pi * 3).abs());
                            angle = 0.18 * math.sin(p * math.pi * 6);
                          case CourierSendStyle.slideGlide:
                            dx = 360 * Curves.easeInQuart.transform(p);
                            dy = 6 * math.sin(p * math.pi * 2);
                            angle = -0.26 * p;
                          case CourierSendStyle.joySpin:
                            dx = 320 * Curves.easeInOutCubic.transform(p);
                            dy = -50 * math.sin(p * math.pi);
                            angle = p * math.pi * 2.5;
                          case CourierSendStyle.floatUp:
                            dx = 45 * math.sin(p * math.pi * 3);
                            dy = -240 * Curves.easeIn.transform(p);
                            angle = 0.12 * math.sin(p * math.pi * 4);
                            scale = 1.0 - 0.15 * p;
                        }
                      }

                      return Stack(
                        alignment: Alignment.center,
                        children: [
                          // Pequenos corações saindo de rastro durante a saída
                          if (t > 0.35)
                            Positioned(
                              left: 70 + 60 * (t - 0.35),
                              top: 68 - 28 * (t - 0.35),
                              child: Opacity(
                                opacity: (1.0 - t).clamp(0.0, 1.0),
                                child: const Text(
                                  '♡  ♡',
                                  style: TextStyle(
                                    color: Color(0xFFFA5947),
                                    fontSize: 22,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                            ),
                          Transform.translate(
                            offset: Offset(dx, dy),
                            child: Transform.rotate(
                              angle: angle,
                              child: Transform.scale(
                                scale: scale,
                                child: SvgPicture.asset(asset, height: 120),
                              ),
                            ),
                          ),
                        ],
                      );
                    },
                  ),
                ),
              ),
              const SizedBox(height: 10),
              Text(
                _caption,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyLarge?.copyWith(fontWeight: FontWeight.w700),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Animação pitoresca na tela de quem RECEBE o recadinho (Nappi ou Notty chegando de 4 jeitos divertidos).
class NapkinCourierArrivalOverlay extends StatefulWidget {
  const NapkinCourierArrivalOverlay({
    super.key,
    required this.senderNickname,
    required this.onOpenNotes,
    required this.onDismiss,
    this.forceStyle,
  });

  final String senderNickname;
  final VoidCallback onOpenNotes;
  final VoidCallback onDismiss;
  final CourierArrivalStyle? forceStyle;

  @override
  State<NapkinCourierArrivalOverlay> createState() => _NapkinCourierArrivalOverlayState();
}

class _NapkinCourierArrivalOverlayState extends State<NapkinCourierArrivalOverlay>
    with SingleTickerProviderStateMixin {
  late final CourierArrivalStyle _style = widget.forceStyle ??
      CourierArrivalStyle.values[math.Random().nextInt(CourierArrivalStyle.values.length)];
  late final bool _useNappi = math.Random().nextBool();
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1150),
  );

  @override
  void initState() {
    super.initState();
    _ctrl.forward();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  String get _headline {
    final who = _useNappi ? 'Nappi' : 'Notty';
    return switch (_style) {
      CourierArrivalStyle.parachuteDrop => '$who aterrissou com um guardanapo de ${widget.senderNickname}!',
      CourierArrivalStyle.peekABoo => '$who deu uma espiadinha e trouxe um recadinho de ${widget.senderNickname}!',
      CourierArrivalStyle.skidStop => '$who chegou derrapando para entregar o recado de ${widget.senderNickname}!',
      CourierArrivalStyle.popUp => '$who pulou de surpresa com um guardanapo de ${widget.senderNickname}!',
    };
  }

  @override
  Widget build(BuildContext context) {
    final reducedMotion = MediaQuery.disableAnimationsOf(context);
    final asset = _useNappi ? 'assets/brand/Nappi.svg' : 'assets/brand/Notty.svg';

    return Positioned.fill(
      child: Material(
        color: const Color(0x6638253F),
        child: Center(
          child: Container(
            margin: const EdgeInsets.symmetric(horizontal: 24),
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: NapkinTheme.paperBackground,
              borderRadius: BorderRadius.circular(28),
              border: Border.all(color: const Color(0xFFE5D8CE), width: 2),
              boxShadow: const [
                BoxShadow(color: Color(0x2838253F), blurRadius: 20, offset: Offset(0, 10)),
              ],
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: 145,
                  child: ClipRect(
                    child: reducedMotion
                        ? Center(child: SvgPicture.asset(asset, height: 118))
                        : AnimatedBuilder(
                            animation: _ctrl,
                            builder: (context, _) {
                              final t = _ctrl.value;
                              double dx = 0;
                              double dy = 0;
                              double angle = 0;
                              double scale = 1.0;

                              switch (_style) {
                                case CourierArrivalStyle.parachuteDrop:
                                  final p = Curves.bounceOut.transform(t);
                                  dy = -160 * (1 - p);
                                  dx = 22 * math.sin(t * math.pi * 3) * (1 - t);
                                  angle = 0.16 * math.sin(t * math.pi * 3) * (1 - t);
                                case CourierArrivalStyle.peekABoo:
                                  if (t < 0.45) {
                                    final p = Curves.easeOut.transform(t / 0.45);
                                    dx = 160 - 70 * p;
                                    angle = -0.22;
                                  } else {
                                    final p = Curves.elasticOut.transform((t - 0.45) / 0.55);
                                    dx = 90 * (1 - p);
                                    angle = -0.22 * (1 - p);
                                  }
                                case CourierArrivalStyle.skidStop:
                                  final p = Curves.easeOutBack.transform(t);
                                  dx = -200 * (1 - p);
                                  angle = (t < 0.75) ? 0.24 : -0.18 * (1 - ((t - 0.75) / 0.25));
                                case CourierArrivalStyle.popUp:
                                  final p = Curves.elasticOut.transform(t);
                                  dy = 150 * (1 - p);
                                  scale = 0.65 + 0.35 * p;
                              }

                              return Center(
                                child: Transform.translate(
                                  offset: Offset(dx, dy),
                                  child: Transform.rotate(
                                    angle: angle,
                                    child: Transform.scale(
                                      scale: scale,
                                      child: SvgPicture.asset(asset, height: 118),
                                    ),
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  _headline,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyLarge?.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 16),
                ElevatedButton(
                  onPressed: widget.onOpenNotes,
                  child: const Text('Abrir meu recadinho'),
                ),
                const SizedBox(height: 6),
                TextButton(
                  onPressed: widget.onDismiss,
                  child: const Text('Ver depois'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
