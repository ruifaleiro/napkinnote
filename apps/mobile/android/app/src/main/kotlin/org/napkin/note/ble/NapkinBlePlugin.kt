package org.napkin.note.ble

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Integração nativa Android BLE da Napkin Note (Kotlin) — Protocolo GATT Fragmentado Real.
 * Compatível byte-a-byte com `packages/ble-protocol/src/framing.ts` e `NapkinBlePlugin.swift`.
 *
 * Formato do cabeçalho de frame (8 bytes, big-endian):
 *   [0] version = 0x01
 *   [1] flags   = 0x01 (DATA) | 0x02 (ACK)
 *   [2..3] transferId (uint16)
 *   [4..5] seqIndex   (uint16)
 *   [6..7] totalFrames (uint16)
 *   [8..]  payload chunk (mín. 12 bytes em MTU 23 / ATT 20B)
 *
 * Regras invioláveis de privacidade:
 * - Permissões Android 12+ (API 31+) separadas da localização (BLUETOOTH_SCAN neverForLocation).
 * - Anúncio carrega somente SERVICE_UUID + token opaco rotativo (16 bytes), sem nome real do aparelho.
 * - Endereço MAC e RSSI NUNCA são persistidos, logados ou enviados ao Flutter/servidor.
 * - Mapa efêmero em RAM (`peerDevicesByToken`) é zerado imediatamente em `stopAllBleActivity()`.
 * - Falhas retornam `UNCONFIRMED` (nunca fallback silencioso em nuvem).
 */
class NapkinBlePlugin(private val context: Context) {
    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("7E3F0001-9A2B-4C8E-8D51-4E61706B696E")
        val SHORT_DATA_UUID: UUID = UUID.fromString("0000FE3F-0000-1000-8000-00805F9B34FB")
        val TX_CHAR_UUID: UUID = UUID.fromString("7E3F0002-9A2B-4C8E-8D51-4E61706B696E")
        val RX_ACK_CHAR_UUID: UUID = UUID.fromString("7E3F0003-9A2B-4C8E-8D51-4E61706B696E")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805F9B34FB")

        const val FRAME_PROTOCOL_VERSION: Byte = 0x01
        const val FRAME_FLAG_DATA: Byte = 0x01
        const val FRAME_FLAG_ACK: Byte = 0x02
        const val FRAME_HEADER_BYTES = 8
        const val MIN_ATT_PAYLOAD_BYTES = 20 // MTU 23 - 3 bytes ATT
        const val MAX_ENVELOPE_BYTES = 4096
        const val TRANSFER_TIMEOUT_MS = 15_000L
        const val SEND_TIMEOUT_MS = 12_000L
    }

    private data class ReassemblyBuffer(
        val totalFrames: Int,
        val chunks: MutableMap<Int, ByteArray> = HashMap(),
        var totalBytes: Int = 0,
        val createdAtMs: Long = System.currentTimeMillis()
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val bluetoothManager: BluetoothManager? =
        context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = bluetoothManager?.adapter

    // Apenas em RAM durante sessão ativa em primeiro plano; apagado em stopAllBleActivity()
    private val peerDevicesByToken = ConcurrentHashMap<String, BluetoothDevice>()
    private val incomingTransfers = ConcurrentHashMap<Int, ReassemblyBuffer>()
    private val transferSeqCounter = AtomicInteger(1)

    private var gattServer: BluetoothGattServer? = null
    private var rxAckCharacteristic: BluetoothGattCharacteristic? = null
    private var activeClientGatt: BluetoothGatt? = null

    var onObservedTokensChanged: ((List<String>) -> Unit)? = null
    var onEnvelopeReceived: ((ByteArray) -> Unit)? = null

    private val advertiseCallback = object : AdvertiseCallback() {}

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            // Descarta deliberadamente result.device.address (MAC) e result.rssi
            val record = result.scanRecord ?: return
            var tokenHex: String? = null

            // 1. Pares Android: token completo de 16 bytes (32 hex) em ServiceData 16-bit (0xFE3F)
            val shortServiceData = record.getServiceData(ParcelUuid(SHORT_DATA_UUID))
            if (shortServiceData != null && shortServiceData.size >= 8) {
                tokenHex = shortServiceData.joinToString("") { "%02x".format(it) }
            }

            // 2. Pares iOS: CoreBluetooth envia "NN<16-hex>" em LocalName (Scan Response)
            if (tokenHex == null) {
                val localName = record.deviceName
                if (localName != null && localName.startsWith("NN") && localName.length >= 18) {
                    val candidate = localName.substring(2, 18).lowercase()
                    if (candidate.all { it in '0'..'9' || it in 'a'..'f' }) {
                        tokenHex = candidate
                    }
                }
            }

            if (tokenHex != null) {
                val isNew = !peerDevicesByToken.containsKey(tokenHex)
                peerDevicesByToken[tokenHex] = result.device
                if (isNew) {
                    emitObservedTokens()
                }
            }
        }
    }

    private val gattServerCallback = object : BluetoothGattServerCallback() {
        @Suppress("MissingPermission")
        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?
        ) {
            if (characteristic.uuid != TX_CHAR_UUID || value == null) {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null)
                }
                return
            }

            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            }

            val completed = handleIncomingFrame(value)
            if (completed != null) {
                val (transferId, envelopeBytes) = completed
                sendAckNotification(device, transferId)
                mainHandler.post { onEnvelopeReceived?.invoke(envelopeBytes) }
            }
        }

        @Suppress("MissingPermission")
        override fun onDescriptorWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?
        ) {
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            }
        }
    }

    fun isPeripheralAdvertisingSupported(): Boolean {
        return adapter?.isMultipleAdvertisementSupported == true
    }

    fun isBluetoothEnabled(): Boolean {
        return adapter?.isEnabled == true
    }

    fun getObservedTokensSnapshot(): List<String> {
        return peerDevicesByToken.keys.toList()
    }

    @Suppress("MissingPermission")
    fun startForegroundAdvertising(rotatingBleTokenHex: String) {
        val btAdapter = adapter ?: return
        if (!btAdapter.isEnabled) return

        startGattServerIfNeeded()

        val cleanHex = rotatingBleTokenHex.lowercase().filter { it in '0'..'9' || it in 'a'..'f' }
        val tokenBytes = cleanHex.chunked(2).take(16).map { it.toInt(16).toByte() }.toByteArray()

        if (btAdapter.isMultipleAdvertisementSupported) {
            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .setConnectable(true)
                .build()

            // Pacote primário (21B <= 31B): SOMENTE Service UUID 128-bit (nunca falha com DATA_TOO_LARGE)
            val advData = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .addServiceUuid(ParcelUuid(SERVICE_UUID))
                .build()

            // Scan Response (20B <= 31B): token opaco rotativo de 16B em ServiceData 16-bit (0xFE3F)
            val scanResponse = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .addServiceData(ParcelUuid(SHORT_DATA_UUID), tokenBytes)
                .build()

            btAdapter.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
            btAdapter.bluetoothLeAdvertiser?.startAdvertising(settings, advData, scanResponse, advertiseCallback)
        }

        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE_UUID)).build()
        val scanSettings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        btAdapter.bluetoothLeScanner?.stopScan(scanCallback)
        btAdapter.bluetoothLeScanner?.startScan(listOf(filter), scanSettings, scanCallback)
    }

    @Suppress("MissingPermission")
    private fun startGattServerIfNeeded() {
        if (gattServer != null) return
        val manager = bluetoothManager ?: return
        val server = manager.openGattServer(context, gattServerCallback) ?: return

        val txChar = BluetoothGattCharacteristic(
            TX_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )
        val rxChar = BluetoothGattCharacteristic(
            RX_ACK_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_READ,
            BluetoothGattCharacteristic.PERMISSION_READ
        )
        val cccd = BluetoothGattDescriptor(
            CCCD_UUID,
            BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE
        )
        rxChar.addDescriptor(cccd)

        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        service.addCharacteristic(txChar)
        service.addCharacteristic(rxChar)
        server.addService(service)

        gattServer = server
        rxAckCharacteristic = rxChar
    }

    /**
     * Envia envelope criptografado fragmentado via GATT para um par observado no Círculo em primeiro plano.
     * Só confirma `DELIVERED_TO_DEVICE` após receber ACK binário válido em `RX_ACK_CHAR_UUID`.
     */
    @Suppress("MissingPermission")
    fun sendEncryptedEnvelope(
        targetBleTokenHex: String,
        encryptedEnvelopeBytes: ByteArray,
        onComplete: (Map<String, Any>) -> Unit
    ) {
        if (encryptedEnvelopeBytes.isEmpty() || encryptedEnvelopeBytes.size > MAX_ENVELOPE_BYTES) {
            onComplete(mapOf("state" to "UNCONFIRMED", "reason" to "INVALID_ENVELOPE_SIZE"))
            return
        }
        val targetDevice = peerDevicesByToken[targetBleTokenHex]
            ?: peerDevicesByToken.entries.firstOrNull { (k, _) ->
                targetBleTokenHex.startsWith(k) || k.startsWith(targetBleTokenHex)
            }?.value
        if (targetDevice == null) {
            onComplete(mapOf("state" to "UNCONFIRMED", "reason" to "PEER_NOT_IN_FOREGROUND_BLE_RANGE"))
            return
        }

        val transferId = transferSeqCounter.getAndIncrement() and 0xFFFF
        val finished = AtomicBoolean(false)
        var negotiatedAttPayload = MIN_ATT_PAYLOAD_BYTES
        var frames: List<ByteArray> = emptyList()
        var nextFrameIdx = 0
        var txCharRef: BluetoothGattCharacteristic? = null

        fun finish(result: Map<String, Any>, gatt: BluetoothGatt?) {
            if (!finished.compareAndSet(false, true)) return
            mainHandler.removeCallbacksAndMessages(transferId)
            try {
                gatt?.disconnect()
                gatt?.close()
            } catch (_: Throwable) {
            }
            if (activeClientGatt === gatt) activeClientGatt = null
            mainHandler.post { onComplete(result) }
        }

        val timeoutRunnable = Runnable {
            finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_GATT_TIMEOUT"), activeClientGatt)
        }
        mainHandler.postDelayed(timeoutRunnable, SEND_TIMEOUT_MS)

        fun writeNextFrame(gatt: BluetoothGatt) {
            val tx = txCharRef ?: return
            if (nextFrameIdx >= frames.size) return
            val frame = frames[nextFrameIdx++]
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                gatt.writeCharacteristic(tx, frame, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)
            } else {
                @Suppress("DEPRECATION")
                tx.value = frame
                @Suppress("DEPRECATION")
                tx.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                @Suppress("DEPRECATION")
                gatt.writeCharacteristic(tx)
            }
        }

        val clientCallback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_GATT_CONNECTION_FAILED"), gatt)
                    return
                }
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    if (!gatt.requestMtu(185)) {
                        gatt.discoverServices()
                    }
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_GATT_DISCONNECTED_BEFORE_ACK"), gatt)
                }
            }

            override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
                if (status == BluetoothGatt.GATT_SUCCESS && mtu >= 23) {
                    negotiatedAttPayload = maxOf(MIN_ATT_PAYLOAD_BYTES, mtu - 3)
                }
                gatt.discoverServices()
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_SERVICE_DISCOVERY_FAILED"), gatt)
                    return
                }
                val service = gatt.getService(SERVICE_UUID)
                val tx = service?.getCharacteristic(TX_CHAR_UUID)
                val rx = service?.getCharacteristic(RX_ACK_CHAR_UUID)
                if (tx == null || rx == null) {
                    finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_CHARACTERISTICS_MISSING"), gatt)
                    return
                }
                txCharRef = tx
                frames = fragmentPayload(transferId, encryptedEnvelopeBytes, negotiatedAttPayload)
                gatt.setCharacteristicNotification(rx, true)

                val cccd = rx.getDescriptor(CCCD_UUID)
                if (cccd != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                    } else {
                        @Suppress("DEPRECATION")
                        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                        @Suppress("DEPRECATION")
                        gatt.writeDescriptor(cccd)
                    }
                } else {
                    writeNextFrame(gatt)
                }
            }

            override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_ACK_SUBSCRIBE_FAILED"), gatt)
                    return
                }
                writeNextFrame(gatt)
            }

            override fun onCharacteristicWrite(
                gatt: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                status: Int
            ) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    finish(mapOf("state" to "UNCONFIRMED", "reason" to "BLE_FRAME_WRITE_FAILED"), gatt)
                    return
                }
                if (nextFrameIdx < frames.size) {
                    writeNextFrame(gatt)
                }
            }

            override fun onCharacteristicChanged(
                gatt: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray
            ) {
                if (characteristic.uuid == RX_ACK_CHAR_UUID && isMatchingAck(value, transferId)) {
                    finish(
                        mapOf(
                            "state" to "DELIVERED_TO_DEVICE",
                            "transferId" to transferId,
                            "framesSent" to frames.size,
                            "negotiatedAttPayload" to negotiatedAttPayload
                        ),
                        gatt
                    )
                }
            }

            @Deprecated("Deprecated in API 33")
            override fun onCharacteristicChanged(
                gatt: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic
            ) {
                @Suppress("DEPRECATION")
                val value = characteristic.value ?: return
                onCharacteristicChanged(gatt, characteristic, value)
            }
        }

        activeClientGatt = targetDevice.connectGatt(context, false, clientCallback, BluetoothDevice.TRANSPORT_LE)
    }

    fun fragmentPayload(transferId: Int, payload: ByteArray, attPayloadBytes: Int = MIN_ATT_PAYLOAD_BYTES): List<ByteArray> {
        val effectiveAtt = maxOf(MIN_ATT_PAYLOAD_BYTES, attPayloadBytes)
        val maxChunk = effectiveAtt - FRAME_HEADER_BYTES
        val totalFrames = (payload.size + maxChunk - 1) / maxChunk
        val out = ArrayList<ByteArray>(totalFrames)
        for (seq in 0 until totalFrames) {
            val start = seq * maxChunk
            val end = minOf(payload.size, start + maxChunk)
            val chunkLen = end - start
            val frame = ByteArray(FRAME_HEADER_BYTES + chunkLen)
            frame[0] = FRAME_PROTOCOL_VERSION
            frame[1] = FRAME_FLAG_DATA
            frame[2] = ((transferId shr 8) and 0xFF).toByte()
            frame[3] = (transferId and 0xFF).toByte()
            frame[4] = ((seq shr 8) and 0xFF).toByte()
            frame[5] = (seq and 0xFF).toByte()
            frame[6] = ((totalFrames shr 8) and 0xFF).toByte()
            frame[7] = (totalFrames and 0xFF).toByte()
            System.arraycopy(payload, start, frame, FRAME_HEADER_BYTES, chunkLen)
            out.add(frame)
        }
        return out
    }

    private fun handleIncomingFrame(frame: ByteArray): Pair<Int, ByteArray>? {
        val now = System.currentTimeMillis()
        incomingTransfers.entries.removeIf { now - it.value.createdAtMs > TRANSFER_TIMEOUT_MS }

        if (frame.size <= FRAME_HEADER_BYTES) return null
        if (frame[0] != FRAME_PROTOCOL_VERSION || frame[1] != FRAME_FLAG_DATA) return null

        val transferId = ((frame[2].toInt() and 0xFF) shl 8) or (frame[3].toInt() and 0xFF)
        val seq = ((frame[4].toInt() and 0xFF) shl 8) or (frame[5].toInt() and 0xFF)
        val totalFrames = ((frame[6].toInt() and 0xFF) shl 8) or (frame[7].toInt() and 0xFF)
        if (totalFrames <= 0 || seq >= totalFrames) return null

        val chunk = frame.copyOfRange(FRAME_HEADER_BYTES, frame.size)
        val buf = incomingTransfers.getOrPut(transferId) { ReassemblyBuffer(totalFrames = totalFrames) }
        if (buf.totalFrames != totalFrames) {
            incomingTransfers.remove(transferId)
            return null
        }

        if (!buf.chunks.containsKey(seq)) {
            buf.totalBytes += chunk.size
            if (buf.totalBytes > MAX_ENVELOPE_BYTES) {
                incomingTransfers.remove(transferId)
                return null
            }
            buf.chunks[seq] = chunk
        }

        if (buf.chunks.size < buf.totalFrames) return null

        val assembled = ByteArray(buf.totalBytes)
        var offset = 0
        for (i in 0 until buf.totalFrames) {
            val part = buf.chunks[i] ?: return null
            System.arraycopy(part, 0, assembled, offset, part.size)
            offset += part.size
        }
        incomingTransfers.remove(transferId)
        return Pair(transferId, assembled)
    }

    @Suppress("MissingPermission")
    private fun sendAckNotification(device: BluetoothDevice, transferId: Int) {
        val server = gattServer ?: return
        val rx = rxAckCharacteristic ?: return
        val ack = byteArrayOf(
            FRAME_PROTOCOL_VERSION,
            FRAME_FLAG_ACK,
            ((transferId shr 8) and 0xFF).toByte(),
            (transferId and 0xFF).toByte(),
            0x00,
            0x01
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            server.notifyCharacteristicChanged(device, rx, false, ack)
        } else {
            @Suppress("DEPRECATION")
            rx.value = ack
            @Suppress("DEPRECATION")
            server.notifyCharacteristicChanged(device, rx, false)
        }
    }

    private fun isMatchingAck(bytes: ByteArray, expectedTransferId: Int): Boolean {
        if (bytes.size < 4) return false
        if (bytes[0] != FRAME_PROTOCOL_VERSION || bytes[1] != FRAME_FLAG_ACK) return false
        val id = ((bytes[2].toInt() and 0xFF) shl 8) or (bytes[3].toInt() and 0xFF)
        return id == expectedTransferId
    }

    private fun emitObservedTokens() {
        val snapshot = peerDevicesByToken.keys.toList()
        mainHandler.post { onObservedTokensChanged?.invoke(snapshot) }
    }

    @Suppress("MissingPermission")
    fun stopAllBleActivity() {
        peerDevicesByToken.clear()
        incomingTransfers.clear()
        try {
            activeClientGatt?.disconnect()
            activeClientGatt?.close()
        } catch (_: Throwable) {
        }
        activeClientGatt = null
        try {
            adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
            adapter?.bluetoothLeScanner?.stopScan(scanCallback)
        } catch (_: Throwable) {
        }
        try {
            gattServer?.clearServices()
            gattServer?.close()
        } catch (_: Throwable) {
        }
        gattServer = null
        rxAckCharacteristic = null
    }
}
