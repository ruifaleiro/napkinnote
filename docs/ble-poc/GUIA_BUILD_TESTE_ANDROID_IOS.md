# Guia de Build e Instalação das Versões de Teste (Android & iOS)

> **Finalidade:** Preparar a **Etapa 2 (Prova Técnica Física BLE)** em dispositivos reais, mantendo produção e lojas **BLOQUEADAS** até validação completa.

---

## 1. Versão de Teste Android (APK Debug — Gerada Localmente no Windows)

### O que está configurado no APK Android
- **Package ID:** `org.napkin.napkin_note` (`minSdk 23+`)
- **Permissões Android 12+ separadas (`AndroidManifest.xml`):**
  - `ACCESS_COARSE_LOCATION` (somente área aproximada em uso; **sem** localização exata e **sem** background).
  - `BLUETOOTH_SCAN` com `neverForLocation`, `BLUETOOTH_ADVERTISE` e `BLUETOOTH_CONNECT`.
  - `POST_NOTIFICATIONS` com canal privado (`VISIBILITY_PRIVATE` — prévia oculta na tela bloqueada).
- **Ativos oficiais integrados:**
  - Ícone monocromático de notificação `ic_stat_napkin.png` (carinha da Nappi — `mdpi` a `xxxhdpi`).
  - Som oficial `R.raw.napkin_fifi` (**Fi-fí Alegre**).
- **Bridge nativo:** `MainActivity.kt` conectado a `NapkinBlePlugin.kt` (`org.napkin.note/ble_transport`), interrompendo automaticamente anúncio e scan em `onPause()`.

### Como gerar e instalar no celular Android via USB
1. No celular Android: ative **Opções do desenvolvedor → Depuração USB** e conecte via cabo USB.
2. No PowerShell (dentro de `napkin-note/apps/mobile`):
```powershell
flutter build apk --debug
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r build\app\outputs\flutter-apk\app-debug.apk
```
*(Ou copie `apps\mobile\build\app\outputs\flutter-apk\app-debug.apk` diretamente para o aparelho para instalação de teste local.)*

---

## 2. Versão de Teste iOS (Projeto Xcode Pronto + CI `macos-latest`)

> **Limitação técnica do ecossistema Apple:** a compilação binária de `.app`/`.ipa` arm64 para iPhone físico exige **macOS + Xcode** (não pode ser compilada diretamente no Windows). Todo o projeto Xcode, código Swift e configurações de privacidade já estão prontos no repositório.

### O que já está configurado no projeto iOS (`apps/mobile/ios/`)
- **`Info.plist`:**
  - `NSLocationWhenInUseUsageDescription` + `NSLocationDefaultAccuracyReduced = true` (área aproximada somente durante uso; **sem** `Always`).
  - `NSBluetoothAlwaysUsageDescription` e `NSBluetoothPeripheralUsageDescription` (primeiro plano; **sem** `UIBackgroundModes` de Bluetooth/localização).
- **`AppDelegate.swift` + `SceneDelegate.swift` + `Ble/NapkinBlePlugin.swift`:**
  - Canal nativo CoreBluetooth (`CBPeripheralManager` + `CBCentralManager`) registrado no `FlutterImplicitEngineDelegate`.
  - Suspensão automática de anúncio e scan em `sceneWillResignActive`, `sceneDidEnterBackground` e `applicationWillResignActive`.
- **Som oficial no bundle:** `Resources/napkin_fifi.caf` (**Fi-fí Alegre**).

### Opção A — Compilar e instalar em iPhone físico usando um Mac (Xcode)
1. Clone/copie `napkin-note/apps/mobile` para um Mac com **Xcode 16+** e **Flutter 3.50+**.
2. Execute:
```bash
cd napkin-note/apps/mobile
flutter pub get
open ios/Runner.xcworkspace
```
3. No Xcode → target **Runner** → **Signing & Capabilities**, selecione seu **Apple Team** (conta pessoal gratuita permite teste em iPhone físico por 7 dias; conta Apple Developer paga permite **TestFlight** interno).
4. Conecte o iPhone via cabo USB e execute `flutter run --debug` ou **Product → Run (`Cmd+R`)**.

### Opção B — Validação automática de compilação iOS via GitHub Actions (sem precisar de Mac local)
O workflow [`.github/workflows/mobile-builds.yml`](../../.github/workflows/mobile-builds.yml) já está configurado para rodar `flutter build ios --simulator --debug` e `flutter build ios --debug --no-codesign` em `macos-latest` e publicar o artefato `napkin-note-ios-test-app-unsigned` assim que o repositório for conectado a um remoto GitHub autorizado.
