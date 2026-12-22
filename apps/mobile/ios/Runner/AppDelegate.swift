import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "NapkinBlePlugin") {
      NapkinBlePlugin.register(with: registrar)
    }
  }

  override func applicationWillResignActive(_ application: UIApplication) {
    // Regra do Prompt Mestre (§3.3): piloto restrito ao primeiro plano — interrompe BLE ao sair de foco
    NotificationCenter.default.post(name: Notification.Name("NapkinBleStopForeground"), object: nil)
    super.applicationWillResignActive(application)
  }
}
