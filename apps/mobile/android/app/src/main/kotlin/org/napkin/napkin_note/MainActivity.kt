package org.napkin.napkin_note

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentResolver
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import org.napkin.note.ble.NapkinBlePlugin

class MainActivity : FlutterActivity() {
    companion object {
        private const val BLE_CHANNEL = "org.napkin.note/ble_transport"
        private const val BLE_SCAN_EVENTS = "org.napkin.note/ble_scan_events"
        private const val BLE_INCOMING_EVENTS = "org.napkin.note/ble_incoming_envelopes"
        private const val NOTIFICATION_CHANNEL_ID = "napkin_notes_channel"
        private const val PERMISSION_REQUEST_CODE = 7041
    }

    private var blePlugin: NapkinBlePlugin? = null
    private var scanEventSink: EventChannel.EventSink? = null
    private var incomingEnvelopeSink: EventChannel.EventSink? = null
    private var pendingPermissionResult: MethodChannel.Result? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ensurePrivateNotificationChannelWithFifiSound()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val plugin = NapkinBlePlugin(applicationContext)
        blePlugin = plugin

        plugin.onObservedTokensChanged = { tokens ->
            scanEventSink?.success(tokens)
        }
        plugin.onEnvelopeReceived = { bytes ->
            incomingEnvelopeSink?.success(bytes)
        }

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, BLE_SCAN_EVENTS)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    scanEventSink = events
                    events?.success(plugin.getObservedTokensSnapshot())
                }

                override fun onCancel(arguments: Any?) {
                    scanEventSink = null
                }
            })

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, BLE_INCOMING_EVENTS)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    incomingEnvelopeSink = events
                }

                override fun onCancel(arguments: Any?) {
                    incomingEnvelopeSink = null
                }
            })

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, BLE_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "requestCirclePermissions" -> {
                        handleRequestCirclePermissions(plugin, result)
                    }
                    "isPeripheralAdvertisingSupported" -> {
                        result.success(plugin.isPeripheralAdvertisingSupported())
                    }
                    "getObservedTokensSnapshot" -> {
                        result.success(plugin.getObservedTokensSnapshot())
                    }
                    "startForegroundAdvertising" -> {
                        val token = call.argument<String>("rotatingBleTokenHex")
                        if (token.isNullOrBlank()) {
                            result.error("INVALID_ARGS", "rotatingBleTokenHex obrigatório", null)
                        } else {
                            plugin.startForegroundAdvertising(token)
                            result.success(null)
                        }
                    }
                    "stopAllBleActivity" -> {
                        plugin.stopAllBleActivity()
                        result.success(null)
                    }
                    "sendEncryptedEnvelope" -> {
                        val targetToken = call.argument<String>("targetBleTokenHex") ?: ""
                        val payload = call.argument<ByteArray>("payload") ?: ByteArray(0)
                        plugin.sendEncryptedEnvelope(targetToken, payload) { outcome ->
                            result.success(outcome)
                        }
                    }
                    "playFifiSound" -> {
                        playFifiSoundNative()
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun requiredCirclePermissions(): List<String> {
        val perms = mutableListOf(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            perms.add(Manifest.permission.BLUETOOTH_SCAN)
            perms.add(Manifest.permission.BLUETOOTH_ADVERTISE)
            perms.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return perms
    }

    private fun handleRequestCirclePermissions(plugin: NapkinBlePlugin, result: MethodChannel.Result) {
        val missing = requiredCirclePermissions().filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            result.success(
                mapOf(
                    "granted" to true,
                    "bluetoothEnabled" to plugin.isBluetoothEnabled()
                )
            )
            return
        }
        pendingPermissionResult = result
        ActivityCompat.requestPermissions(this, missing.toTypedArray(), PERMISSION_REQUEST_CODE)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == PERMISSION_REQUEST_CODE) {
            val callback = pendingPermissionResult
            pendingPermissionResult = null
            val blePermOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
            } else {
                ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            }
            callback?.success(
                mapOf(
                    "granted" to blePermOk,
                    "bluetoothEnabled" to (blePlugin?.isBluetoothEnabled() == true)
                )
            )
        }
    }

    override fun onPause() {
        super.onPause()
        // Regra do Prompt Mestre (§3.3): piloto restrito ao primeiro plano — interrompe BLE ao sair de foco
        blePlugin?.stopAllBleActivity()
    }

    override fun onDestroy() {
        blePlugin?.stopAllBleActivity()
        super.onDestroy()
    }

    private fun playFifiSoundNative() {
        try {
            val player = MediaPlayer.create(applicationContext, R.raw.napkin_fifi) ?: return
            player.setOnCompletionListener { mp ->
                mp.release()
            }
            player.start()
        } catch (_: Throwable) {
        }
    }

    private fun ensurePrivateNotificationChannelWithFifiSound() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val soundUri = Uri.parse(
            "${ContentResolver.SCHEME_ANDROID_RESOURCE}://$packageName/${R.raw.napkin_fifi}"
        )
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val channel = NotificationChannel(
            NOTIFICATION_CHANNEL_ID,
            "Recadinhos da Napkin Note",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Notificações privadas sem prévia de texto, distância ou menção religiosa."
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            setSound(soundUri, audioAttrs)
        }
        manager.createNotificationChannel(channel)
    }
}
