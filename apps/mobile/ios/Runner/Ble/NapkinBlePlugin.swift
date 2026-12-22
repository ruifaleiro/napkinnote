import CoreBluetooth
import Foundation
import Flutter

/// Integração nativa CoreBluetooth da Napkin Note (iOS).
/// Status: IMPLEMENTADO SEM TESTE FÍSICO (aguarda macOS/Xcode + 2 dispositivos físicos na Etapa 2).
/// Regras de privacidade:
/// - Piloto restrito ao primeiro plano: ao entrar em segundo plano, interrompe anúncio e scan.
/// - Anúncio contém SOMENTE o Service UUID + token rotativo opaco (zero nome de aparelho/perfil).
/// - Nunca persiste endereços de rádio, UUIDs remotos ou RSSI.
public final class NapkinBlePlugin: NSObject, FlutterPlugin, CBCentralManagerDelegate, CBPeripheralManagerDelegate {
    private static let serviceUUID = CBUUID(string: "7E3F0001-9A2B-4C8E-8D51-4E61706B696E")
    private static let txCharUUID = CBUUID(string: "7E3F0002-9A2B-4C8E-8D51-4E61706B696E")
    private static let rxAckCharUUID = CBUUID(string: "7E3F0003-9A2B-4C8E-8D51-4E61706B696E")

    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?
    private var activeOpaqueTokenHex: String?
    private var observedTokens: Set<String> = []

    public static func register(with registrar: FlutterPluginRegistrar) {
        let channel = FlutterMethodChannel(
            name: "org.napkin.note/ble_transport",
            binaryMessenger: registrar.messenger()
        )
        let instance = NapkinBlePlugin()
        NotificationCenter.default.addObserver(
            instance,
            selector: #selector(handleStopForegroundNotification),
            name: Notification.Name("NapkinBleStopForeground"),
            object: nil
        )
        registrar.addMethodCallDelegate(instance, channel: channel)
    }

    @objc private func handleStopForegroundNotification() {
        stopAll()
    }

    public func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
        switch call.method {
        case "isPeripheralAdvertisingSupported":
            result(true)
        case "startForegroundAdvertising":
            guard let args = call.arguments as? [String: Any],
                  let tokenHex = args["rotatingBleTokenHex"] as? String else {
                result(FlutterError(code: "INVALID_ARGS", message: "rotatingBleTokenHex obrigatório", details: nil))
                return
            }
            activeOpaqueTokenHex = tokenHex
            ensureManagersInitialized()
            startAdvertisingIfReady()
            result(nil)
        case "stopAllBleActivity":
            stopAll()
            result(nil)
        case "sendEncryptedEnvelope":
            // Implementação completa de escrita GATT fragmentada + ACK será validada na Etapa 2 em iPhones físicos
            result([
                "state": "UNCONFIRMED",
                "reason": "REQUIRES_PHYSICAL_IOS_GATT_EXECUTION"
            ])
        default:
            result(FlutterMethodNotImplemented)
        }
    }

    private func ensureManagersInitialized() {
        if centralManager == nil {
            centralManager = CBCentralManager(delegate: self, queue: nil, options: [
                CBCentralManagerOptionShowPowerAlertKey: true
            ])
        }
        if peripheralManager == nil {
            peripheralManager = CBPeripheralManager(delegate: self, queue: nil)
        }
    }

    private func startAdvertisingIfReady() {
        guard let pm = peripheralManager, pm.state == .poweredOn, let token = activeOpaqueTokenHex else {
            return
        }
        let txChar = CBMutableCharacteristic(
            type: Self.txCharUUID,
            properties: [.write],
            value: nil,
            permissions: [.writeable]
        )
        let rxAckChar = CBMutableCharacteristic(
            type: Self.rxAckCharUUID,
            properties: [.notify],
            value: nil,
            permissions: [.readable]
        )
        let service = CBMutableService(type: Self.serviceUUID, primary: true)
        service.characteristics = [txChar, rxAckChar]
        pm.removeAllServices()
        pm.add(service)
        // Anúncio mínimo em primeiro plano contendo apenas o serviço e o token opaco (sem nome real do aparelho)
        pm.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [Self.serviceUUID],
            CBAdvertisementDataLocalNameKey: token
        ])
        centralManager?.scanForPeripherals(withServices: [Self.serviceUUID], options: [
            CBCentralManagerScanOptionAllowDuplicatesKey: false
        ])
    }

    private func stopAll() {
        activeOpaqueTokenHex = nil
        observedTokens.removeAll()
        peripheralManager?.stopAdvertising()
        peripheralManager?.removeAllServices()
        centralManager?.stopScan()
    }

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn && activeOpaqueTokenHex != nil {
            central.scanForPeripherals(withServices: [Self.serviceUUID], options: nil)
        } else if central.state != .poweredOn {
            stopAll()
        }
    }

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn {
            startAdvertisingIfReady()
        } else {
            stopAll()
        }
    }

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        // RSSI e identificador de hardware são descartados deliberadamente (§3.1/§3.2)
        if let token = advertisementData[CBAdvertisementDataLocalNameKey] as? String, !token.isEmpty {
            observedTokens.insert(token)
        }
    }
}
