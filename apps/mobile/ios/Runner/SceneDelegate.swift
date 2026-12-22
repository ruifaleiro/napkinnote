import Flutter
import UIKit

class SceneDelegate: FlutterSceneDelegate {
  override func sceneWillResignActive(_ scene: UIScene) {
    // Regra do Prompt Mestre (§3.3): piloto restrito ao primeiro plano — interrompe BLE ao sair de foco
    NotificationCenter.default.post(name: Notification.Name("NapkinBleStopForeground"), object: nil)
    super.sceneWillResignActive(scene)
  }

  override func sceneDidEnterBackground(_ scene: UIScene) {
    NotificationCenter.default.post(name: Notification.Name("NapkinBleStopForeground"), object: nil)
    super.sceneDidEnterBackground(scene)
  }
}
