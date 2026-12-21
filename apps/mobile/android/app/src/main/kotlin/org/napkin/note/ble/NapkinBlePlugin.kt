package org.napkin.note.ble

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.ParcelUuid
import java.util.UUID

/**
 * Integração nativa Android BLE da Napkin Note (Kotlin).
 * Status: IMPLEMENTADO SEM TESTE FÍSICO (aguarda Android SDK + 2 aparelhos físicos na Etapa 2).
 *
 * Regras de privacidade e conformidade Android 12+ (API 31+):
 * - Permissões BLUETOOTH_ADVERTISE, BLUETOOTH_SCAN (neverForLocation) e BLUETOOTH_CONNECT
 *   solicitadas separadamente da permissão ACCESS_COARSE_LOCATION (área aproximada).
 * - Anúncio carrega apenas o Service UUID e o token opaco rotativo (16 bytes), sem nome real do aparelho.
 * - Endereço MAC Bluetooth e RSSI nunca são persistidos ou enviados ao servidor.
 */
class NapkinBlePlugin(private val context: Context) {
    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("7E3F0001-9A2B-4C8E-8D51-4E61706B696E")
        val TX_CHAR_UUID: UUID = UUID.fromString("7E3F0002-9A2B-4C8E-8D51-4E61706B696E")
        val RX_ACK_CHAR_UUID: UUID = UUID.fromString("7E3F0003-9A2B-4C8E-8D51-4E61706B696E")
    }

    private val bluetoothManager: BluetoothManager? =
        context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = bluetoothManager?.adapter
    private val observedTokens = LinkedHashSet<String>()

    private val advertiseCallback = object : AdvertiseCallback() {}

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            // Descarta deliberadamente result.device.address (MAC) e result.rssi
            val serviceData = result.scanRecord?.getServiceData(ParcelUuid(SERVICE_UUID)) ?: return
            val tokenHex = serviceData.joinToString("") { "%02x".format(it) }
            if (tokenHex.length == 32) {
                observedTokens.add(tokenHex)
            }
        }
    }

    fun isPeripheralAdvertisingSupported(): Boolean {
        return adapter?.isMultipleAdvertisementSupported == true
    }

    @Suppress("MissingPermission")
    fun startForegroundAdvertising(rotatingBleTokenHex: String) {
        val btAdapter = adapter ?: return
        if (!btAdapter.isEnabled || !btAdapter.isMultipleAdvertisementSupported) return

        val tokenBytes = rotatingBleTokenHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_LOW)
            .setConnectable(true)
            .build()

        val data = AdvertiseData.Builder()
            .setIncludeDeviceName(false) // Nunca expor nome real do aparelho
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .addServiceData(ParcelUuid(SERVICE_UUID), tokenBytes)
            .build()

        btAdapter.bluetoothLeAdvertiser?.startAdvertising(settings, data, advertiseCallback)

        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE_UUID)).build()
        val scanSettings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        btAdapter.bluetoothLeScanner?.startScan(listOf(filter), scanSettings, scanCallback)
    }

    @Suppress("MissingPermission")
    fun stopAllBleActivity() {
        observedTokens.clear()
        adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
        adapter?.bluetoothLeScanner?.stopScan(scanCallback)
    }
}
