import AVFoundation
import CoreBluetooth
import Foundation
import Flutter

/// Integração nativa CoreBluetooth da Napkin Note (iOS) — Protocolo GATT Fragmentado Real.
/// Compatível byte-a-byte com `packages/ble-protocol/src/framing.ts` e `NapkinBlePlugin.kt`.
///
/// Regras de privacidade:
/// - Piloto restrito ao primeiro plano: interrompe anúncio, scan e conexões GATT em `sceneWillResignActive`/`applicationWillResignActive`.
/// - Anúncio contém SOMENTE o Service UUID + token rotativo opaco (zero nome de aparelho/perfil).
/// - Nunca persiste identificadores de hardware (`peripheral.identifier`) ou RSSI.
/// - Falhas devolvem `UNCONFIRMED` (nunca fallback silencioso em nuvem).
public final class NapkinBlePlugin: NSObject,
    FlutterPlugin,
    FlutterStreamHandler,
    CBCentralManagerDelegate,
    CBPeripheralManagerDelegate,
    CBPeripheralDelegate
{
    private static let serviceUUID = CBUUID(string: "7E3F0001-9A2B-4C8E-8D51-4E61706B696E")
    private static let shortDataUUID = CBUUID(string: "FE3F")
    private static let txCharUUID = CBUUID(string: "7E3F0002-9A2B-4C8E-8D51-4E61706B696E")
    private static let rxAckCharUUID = CBUUID(string: "7E3F0003-9A2B-4C8E-8D51-4E61706B696E")

    private static let frameProtocolVersion: UInt8 = 0x01
    private static let frameFlagData: UInt8 = 0x01
    private static let frameFlagAck: UInt8 = 0x02
    private static let frameHeaderBytes = 8
    private static let minAttPayloadBytes = 20
    private static let maxEnvelopeBytes = 4096
    private static let transferTimeoutSec: TimeInterval = 15.0
    private static let sendTimeoutSec: TimeInterval = 12.0

    private final class ReassemblyBuffer {
        let totalFrames: Int
        var chunks: [Int: Data] = [:]
        var totalBytes: Int = 0
        let createdAt: Date = Date()

        init(totalFrames: Int) {
            self.totalFrames = totalFrames
        }
    }

    private struct ActiveSendSession {
        let transferId: UInt16
        let peripheral: CBPeripheral
        let payload: Data
        var frames: [Data] = []
        var nextFrameIndex: Int = 0
        var txCharacteristic: CBCharacteristic?
        let completion: FlutterResult
        var timeoutWorkItem: DispatchWorkItem?
    }

    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?
    private var rxAckCharacteristic: CBMutableCharacteristic?
    private var activeOpaqueTokenHex: String?

    // Referências efêmeras em RAM apenas durante sessão ativa; zeradas ao sair de foco
    private var peripheralsByToken: [String: CBPeripheral] = [:]
    private var incomingTransfers: [UInt16: ReassemblyBuffer] = [:]
    private var transferCounter: UInt16 = 1
    private var activeSend: ActiveSendSession?

    private var scanEventSink: FlutterEventSink?
    private var incomingEnvelopeSink: FlutterEventSink?
    private var audioPlayer: AVAudioPlayer?

    public static func register(with registrar: FlutterPluginRegistrar) {
        let methodChannel = FlutterMethodChannel(
            name: "org.napkin.note/ble_transport",
            binaryMessenger: registrar.messenger()
        )
        let scanEvents = FlutterEventChannel(
            name: "org.napkin.note/ble_scan_events",
            binaryMessenger: registrar.messenger()
        )
        let incomingEvents = FlutterEventChannel(
            name: "org.napkin.note/ble_incoming_envelopes",
            binaryMessenger: registrar.messenger()
        )

        let instance = NapkinBlePlugin()
        NotificationCenter.default.addObserver(
            instance,
            selector: #selector(handleStopForegroundNotification),
            name: Notification.Name("NapkinBleStopForeground"),
            object: nil
        )
        registrar.addMethodCallDelegate(instance, channel: methodChannel)
        scanEvents.setStreamHandler(instance)
        incomingEvents.setStreamHandler(IncomingEnvelopeStreamHandler(owner: instance))
    }

    private final class IncomingEnvelopeStreamHandler: NSObject, FlutterStreamHandler {
        weak var owner: NapkinBlePlugin?
        init(owner: NapkinBlePlugin) { self.owner = owner }
        func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink) -> FlutterError? {
            owner?.incomingEnvelopeSink = events
            return nil
        }
        func onCancel(withArguments arguments: Any?) -> FlutterError? {
            owner?.incomingEnvelopeSink = nil
            return nil
        }
    }

    public func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink) -> FlutterError? {
        scanEventSink = events
        return nil
    }

    public func onCancel(withArguments arguments: Any?) -> FlutterError? {
        scanEventSink = nil
        return nil
    }

    @objc private func handleStopForegroundNotification() {
        stopAll()
    }

    public func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
        switch call.method {
        case "requestCirclePermissions":
            ensureManagersInitialized()
            let btReady = (centralManager?.state == .poweredOn || centralManager?.state == .unknown)
            result(["granted": true, "bluetoothEnabled": btReady])
        case "isPeripheralAdvertisingSupported":
            result(true)
        case "getObservedTokensSnapshot":
            result(Array(peripheralsByToken.keys))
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
            guard let args = call.arguments as? [String: Any],
                  let targetToken = args["targetBleTokenHex"] as? String,
                  let typedData = args["payload"] as? FlutterStandardTypedData else {
                result(["state": "UNCONFIRMED", "reason": "INVALID_SEND_ARGUMENTS"])
                return
            }
            startFragmentedGattSend(targetToken: targetToken, payload: typedData.data, result: result)
        case "playFifiSound":
            playFifiSoundNative()
            result(nil)
        default:
            result(FlutterMethodNotImplemented)
        }
    }

    private func playFifiSoundNative() {
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
            try AVAudioSession.sharedInstance().setActive(true)
            guard let url = Bundle.main.url(forResource: "napkin_fifi", withExtension: "caf") else {
                return
            }
            audioPlayer = try AVAudioPlayer(contentsOf: url)
            audioPlayer?.prepareToPlay()
            audioPlayer?.play()
        } catch {
            // Ignora falha de áudio silenciosamente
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
        let rxAck = CBMutableCharacteristic(
            type: Self.rxAckCharUUID,
            properties: [.notify, .read],
            value: nil,
            permissions: [.readable]
        )
        rxAckCharacteristic = rxAck
        let service = CBMutableService(type: Self.serviceUUID, primary: true)
        service.characteristics = [txChar, rxAck]
        pm.removeAllServices()
        pm.add(service)

        let shortToken = String(token.lowercased().prefix(16))
        pm.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [Self.serviceUUID],
            CBAdvertisementDataLocalNameKey: "NN\(shortToken)"
        ])
        centralManager?.scanForPeripherals(withServices: [Self.serviceUUID], options: [
            CBCentralManagerScanOptionAllowDuplicatesKey: true
        ])
    }

    private func startFragmentedGattSend(targetToken: String, payload: Data, result: @escaping FlutterResult) {
        if payload.isEmpty || payload.count > Self.maxEnvelopeBytes {
            result(["state": "UNCONFIRMED", "reason": "INVALID_ENVELOPE_SIZE"])
            return
        }
        guard let central = centralManager, central.state == .poweredOn else {
            result(["state": "UNCONFIRMED", "reason": "PEER_NOT_IN_FOREGROUND_BLE_RANGE"])
            return
        }
        let targetLower = targetToken.lowercased()
        guard let peripheral = peripheralsByToken[targetLower] ??
                peripheralsByToken.first(where: { targetLower.hasPrefix($0.key) || $0.key.hasPrefix(targetLower) })?.value else {
            result(["state": "UNCONFIRMED", "reason": "PEER_NOT_IN_FOREGROUND_BLE_RANGE"])
            return
        }
        if activeSend != nil {
            result(["state": "UNCONFIRMED", "reason": "BLE_TRANSFER_ALREADY_IN_PROGRESS"])
            return
        }

        let transferId = transferCounter
        transferCounter = transferCounter &+ 1
        if transferCounter == 0 { transferCounter = 1 }

        let timeout = DispatchWorkItem { [weak self] in
            self?.finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_GATT_TIMEOUT"])
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.sendTimeoutSec, execute: timeout)

        activeSend = ActiveSendSession(
            transferId: transferId,
            peripheral: peripheral,
            payload: payload,
            completion: result,
            timeoutWorkItem: timeout
        )
        peripheral.delegate = self
        central.connect(peripheral, options: nil)
    }

    private func finishActiveSend(_ response: [String: Any]) {
        guard let session = activeSend else { return }
        activeSend = nil
        session.timeoutWorkItem?.cancel()
        centralManager?.cancelPeripheralConnection(session.peripheral)
        session.completion(response)
    }

    private func fragmentPayload(transferId: UInt16, payload: Data, attPayloadBytes: Int) -> [Data] {
        let effectiveAtt = max(Self.minAttPayloadBytes, attPayloadBytes)
        let maxChunk = effectiveAtt - Self.frameHeaderBytes
        let totalFrames = (payload.count + maxChunk - 1) / maxChunk
        var frames: [Data] = []
        frames.reserveCapacity(totalFrames)

        for seq in 0..<totalFrames {
            let start = seq * maxChunk
            let end = min(payload.count, start + maxChunk)
            let chunk = payload.subdata(in: start..<end)

            var frame = Data(capacity: Self.frameHeaderBytes + chunk.count)
            frame.append(Self.frameProtocolVersion)
            frame.append(Self.frameFlagData)
            frame.append(UInt8((transferId >> 8) & 0xFF))
            frame.append(UInt8(transferId & 0xFF))
            frame.append(UInt8((seq >> 8) & 0xFF))
            frame.append(UInt8(seq & 0xFF))
            frame.append(UInt8((totalFrames >> 8) & 0xFF))
            frame.append(UInt8(totalFrames & 0xFF))
            frame.append(chunk)
            frames.append(frame)
        }
        return frames
    }

    private func writeNextFrameIfPending() {
        guard var session = activeSend, let tx = session.txCharacteristic else { return }
        guard session.nextFrameIndex < session.frames.count else { return }
        let frame = session.frames[session.nextFrameIndex]
        session.nextFrameIndex += 1
        activeSend = session
        session.peripheral.writeValue(frame, for: tx, type: .withResponse)
    }

    private func stopAll() {
        if activeSend != nil {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_STOPPED_FOREGROUND_EXIT"])
        }
        activeOpaqueTokenHex = nil
        peripheralsByToken.removeAll()
        incomingTransfers.removeAll()
        peripheralManager?.stopAdvertising()
        peripheralManager?.removeAllServices()
        centralManager?.stopScan()
        rxAckCharacteristic = nil
    }

    // MARK: - CBCentralManagerDelegate

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn && activeOpaqueTokenHex != nil {
            central.scanForPeripherals(withServices: [Self.serviceUUID], options: nil)
        } else if central.state != .poweredOn {
            stopAll()
        }
    }

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        // RSSI e identificador de hardware nunca são persistidos ou enviados ao Flutter (§3.1/§3.2)
        var discoveredToken: String?

        // 1. Pares Android: token opaco 16B (32 hex) em ServiceData 16-bit (0xFE3F)
        if let serviceData = advertisementData[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data],
           let rawData = serviceData[Self.shortDataUUID],
           rawData.count >= 8 {
            discoveredToken = rawData.map { String(format: "%02x", $0) }.joined()
        }

        // 2. Pares iOS: "NN<16-hex>" em LocalName
        if discoveredToken == nil,
           let localName = advertisementData[CBAdvertisementDataLocalNameKey] as? String,
           localName.hasPrefix("NN"),
           localName.count >= 18 {
            let startIdx = localName.index(localName.startIndex, offsetBy: 2)
            let endIdx = localName.index(startIdx, offsetBy: 16)
            discoveredToken = String(localName[startIdx..<endIdx]).lowercased()
        }

        if let token = discoveredToken, !token.isEmpty {
            let isNew = peripheralsByToken[token] == nil
            peripheralsByToken[token] = peripheral
            if isNew {
                scanEventSink?(Array(peripheralsByToken.keys))
            }
        }
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard activeSend?.peripheral == peripheral else { return }
        peripheral.discoverServices([Self.serviceUUID])
    }

    public func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        if activeSend?.peripheral == peripheral {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_GATT_CONNECTION_FAILED"])
        }
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if activeSend?.peripheral == peripheral {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_GATT_DISCONNECTED_BEFORE_ACK"])
        }
    }

    // MARK: - CBPeripheralDelegate (GATT Client)

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let service = peripheral.services?.first(where: { $0.uuid == Self.serviceUUID }) else {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_SERVICE_DISCOVERY_FAILED"])
            return
        }
        peripheral.discoverCharacteristics([Self.txCharUUID, Self.rxAckCharUUID], for: service)
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil,
              var session = activeSend,
              let tx = service.characteristics?.first(where: { $0.uuid == Self.txCharUUID }),
              let rx = service.characteristics?.first(where: { $0.uuid == Self.rxAckCharUUID }) else {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_CHARACTERISTICS_MISSING"])
            return
        }
        let maxWriteLen = max(Self.minAttPayloadBytes, peripheral.maximumWriteValueLength(for: .withResponse))
        session.txCharacteristic = tx
        session.frames = fragmentPayload(
            transferId: session.transferId,
            payload: session.payload,
            attPayloadBytes: maxWriteLen
        )
        activeSend = session
        peripheral.setNotifyValue(true, for: rx)
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil else {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_ACK_SUBSCRIBE_FAILED"])
            return
        }
        writeNextFrameIfPending()
    }

    public func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        if error != nil {
            finishActiveSend(["state": "UNCONFIRMED", "reason": "BLE_FRAME_WRITE_FAILED"])
            return
        }
        writeNextFrameIfPending()
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic.uuid == Self.rxAckCharUUID,
              let data = characteristic.value,
              let session = activeSend,
              data.count >= 4,
              data[0] == Self.frameProtocolVersion,
              data[1] == Self.frameFlagAck else {
            return
        }
        let ackTransferId = (UInt16(data[2]) << 8) | UInt16(data[3])
        if ackTransferId == session.transferId {
            finishActiveSend([
                "state": "DELIVERED_TO_DEVICE",
                "transferId": Int(session.transferId),
                "framesSent": session.frames.count
            ])
        }
    }

    // MARK: - CBPeripheralManagerDelegate (GATT Server)

    public func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn {
            startAdvertisingIfReady()
        } else {
            stopAll()
        }
    }

    public func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        let now = Date()
        incomingTransfers = incomingTransfers.filter { now.timeIntervalSince($0.value.createdAt) <= Self.transferTimeoutSec }

        for req in requests {
            guard req.characteristic.uuid == Self.txCharUUID, let frame = req.value else {
                peripheral.respond(to: req, withResult: .requestNotSupported)
                continue
            }
            peripheral.respond(to: req, withResult: .success)

            if frame.count <= Self.frameHeaderBytes ||
                frame[0] != Self.frameProtocolVersion ||
                frame[1] != Self.frameFlagData {
                continue
            }

            let transferId = (UInt16(frame[2]) << 8) | UInt16(frame[3])
            let seq = Int((UInt16(frame[4]) << 8) | UInt16(frame[5]))
            let totalFrames = Int((UInt16(frame[6]) << 8) | UInt16(frame[7]))
            if totalFrames <= 0 || seq >= totalFrames { continue }

            let chunk = frame.subdata(in: Self.frameHeaderBytes..<frame.count)
            let buf = incomingTransfers[transferId] ?? ReassemblyBuffer(totalFrames: totalFrames)
            incomingTransfers[transferId] = buf
            if buf.totalFrames != totalFrames {
                incomingTransfers.removeValue(forKey: transferId)
                continue
            }

            if buf.chunks[seq] == nil {
                buf.totalBytes += chunk.count
                if buf.totalBytes > Self.maxEnvelopeBytes {
                    incomingTransfers.removeValue(forKey: transferId)
                    continue
                }
                buf.chunks[seq] = chunk
            }

            if buf.chunks.count == buf.totalFrames {
                var assembled = Data(capacity: buf.totalBytes)
                for i in 0..<buf.totalFrames {
                    if let part = buf.chunks[i] { assembled.append(part) }
                }
                incomingTransfers.removeValue(forKey: transferId)

                if let rx = rxAckCharacteristic {
                    let ack = Data([
                        Self.frameProtocolVersion,
                        Self.frameFlagAck,
                        UInt8((transferId >> 8) & 0xFF),
                        UInt8(transferId & 0xFF),
                        0x00,
                        0x01
                    ])
                    peripheral.updateValue(ack, for: rx, onSubscribedCentrals: [req.central])
                }
                incomingEnvelopeSink?(FlutterStandardTypedData(bytes: assembled))
            }
        }
    }
}
