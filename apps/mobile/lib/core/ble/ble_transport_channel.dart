import 'dart:async';
import 'package:flutter/services.dart';

/// Contrato do canal nativo BLE (Swift CoreBluetooth / Kotlin Android BLE).
/// Separa estritamente o transporte físico real de adaptadores simulados em testes.
abstract class BleTransportChannel {
  Future<Map<String, dynamic>> requestCirclePermissions();
  Future<bool> isPeripheralAdvertisingSupported();
  Future<List<String>> getObservedTokensSnapshot();
  Future<void> startForegroundAdvertising(String rotatingBleTokenHex);
  Future<void> stopAllBleActivity();
  Future<void> playFifiSound();
  Stream<List<String>> observeNearbyOpaqueTokens();
  Stream<Uint8List> observeIncomingEnvelopes();
  Future<Map<String, dynamic>> sendEncryptedEnvelope({
    required String targetBleTokenHex,
    required Uint8List encryptedEnvelopeBytes,
  });
}

class NativePlatformBleTransport implements BleTransportChannel {
  static const MethodChannel _method = MethodChannel('org.napkin.note/ble_transport');
  static const EventChannel _scanEvents = EventChannel('org.napkin.note/ble_scan_events');
  static const EventChannel _incomingEvents = EventChannel('org.napkin.note/ble_incoming_envelopes');

  @override
  Future<Map<String, dynamic>> requestCirclePermissions() async {
    try {
      final res = await _method.invokeMapMethod<String, dynamic>('requestCirclePermissions');
      return res ?? const <String, dynamic>{'granted': false, 'bluetoothEnabled': false};
    } catch (_) {
      return const <String, dynamic>{'granted': false, 'bluetoothEnabled': false};
    }
  }

  @override
  Future<bool> isPeripheralAdvertisingSupported() async {
    final supported = await _method.invokeMethod<bool>('isPeripheralAdvertisingSupported');
    return supported ?? false;
  }

  @override
  Future<List<String>> getObservedTokensSnapshot() async {
    try {
      final raw = await _method.invokeListMethod<dynamic>('getObservedTokensSnapshot');
      if (raw == null) return const <String>[];
      return raw.map((e) => e.toString()).toList(growable: false);
    } catch (_) {
      return const <String>[];
    }
  }

  @override
  Future<void> startForegroundAdvertising(String rotatingBleTokenHex) async {
    await _method.invokeMethod<void>('startForegroundAdvertising', {
      'rotatingBleTokenHex': rotatingBleTokenHex,
    });
  }

  @override
  Future<void> stopAllBleActivity() async {
    await _method.invokeMethod<void>('stopAllBleActivity');
  }

  @override
  Future<void> playFifiSound() async {
    try {
      await _method.invokeMethod<void>('playFifiSound');
    } catch (_) {
      // Ignora em testes sem canal nativo
    }
  }

  @override
  Stream<List<String>> observeNearbyOpaqueTokens() {
    return _scanEvents.receiveBroadcastStream().map((event) {
      if (event is List) {
        return event.map((e) => e.toString()).toList(growable: false);
      }
      return const <String>[];
    });
  }

  @override
  Stream<Uint8List> observeIncomingEnvelopes() {
    return _incomingEvents.receiveBroadcastStream().where((e) => e is Uint8List).cast<Uint8List>();
  }

  @override
  Future<Map<String, dynamic>> sendEncryptedEnvelope({
    required String targetBleTokenHex,
    required Uint8List encryptedEnvelopeBytes,
  }) async {
    final res = await _method.invokeMapMethod<String, dynamic>('sendEncryptedEnvelope', {
      'targetBleTokenHex': targetBleTokenHex,
      'payload': encryptedEnvelopeBytes,
    });
    return res ?? <String, dynamic>{'state': 'UNCONFIRMED', 'reason': 'EMPTY_NATIVE_RESPONSE'};
  }
}
