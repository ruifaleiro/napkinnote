import 'package:flutter/material.dart';

/// Sistema visual oficial da Napkin Note (Napkin_Note_Plano_Visual.pdf, p. 03-04).
/// Meta de acessibilidade: WCAG 2.2 AA (contraste >= 4.5:1, alvo mínimo 48x48,
/// fonte dinâmica até 200%, alternativa legível em Nunito para recados, redução de movimento).
class NapkinTheme {
  static const Color actionPurple = Color(0xFF623589);
  static const Color textPrimary = Color(0xFF38253F);
  static const Color textMuted = Color(0xFF5E4A66);
  static const Color paperBackground = Color(0xFFFFFAF4);
  static const Color cardSurface = Color(0xFFFFFFFF);
  static const Color supportLavender = Color(0xFFEFE5FA);
  static const Color supportPeach = Color(0xFFFCEEE3);
  static const Color successGreen = Color(0xFF226350);
  static const Color alertCrimson = Color(0xFFAA3045);

  static const double minTouchTarget = 48.0;
  static const double cardRadius = 20.0;
  static const double buttonRadius = 18.0;
  static const Duration foldDeliveryDuration = Duration(milliseconds: 180);

  static ThemeData light({bool preferReadableNoteFont = false}) {
    final base = ThemeData(
      useMaterial3: true,
      scaffoldBackgroundColor: paperBackground,
      colorScheme: const ColorScheme.light(
        primary: actionPurple,
        onPrimary: Colors.white,
        secondary: supportLavender,
        onSecondary: textPrimary,
        surface: cardSurface,
        onSurface: textPrimary,
        error: alertCrimson,
        onError: Colors.white,
      ),
      fontFamily: 'Nunito',
    );

    return base.copyWith(
      textTheme: base.textTheme.copyWith(
        headlineMedium: const TextStyle(
          fontFamily: 'Nunito',
          fontWeight: FontWeight.w700,
          fontSize: 30,
          color: textPrimary,
          height: 1.2,
        ),
        bodyLarge: const TextStyle(
          fontFamily: 'Nunito',
          fontWeight: FontWeight.w400,
          fontSize: 17,
          color: textPrimary,
          height: 1.45,
        ),
        bodyMedium: const TextStyle(
          fontFamily: 'Nunito',
          fontWeight: FontWeight.w400,
          fontSize: 14,
          color: textMuted,
          height: 1.4,
        ),
        // Estilo do recado no guardanapo: Caveat 700 (27) ou alternativa legível em Nunito
        displaySmall: TextStyle(
          fontFamily: preferReadableNoteFont ? 'Nunito' : 'Caveat',
          fontWeight: preferReadableNoteFont ? FontWeight.w600 : FontWeight.w700,
          fontSize: preferReadableNoteFont ? 20 : 27,
          color: textPrimary,
          height: 1.3,
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: actionPurple,
          foregroundColor: Colors.white,
          minimumSize: const Size(double.infinity, minTouchTarget),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(buttonRadius),
          ),
          textStyle: const TextStyle(
            fontFamily: 'Nunito',
            fontWeight: FontWeight.w700,
            fontSize: 17,
          ),
        ),
      ),
    );
  }
}
