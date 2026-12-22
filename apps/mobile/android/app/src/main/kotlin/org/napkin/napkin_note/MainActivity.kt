package org.napkin.napkin_note

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentResolver
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.napkin.note.ble.NapkinBlePlugin

class MainActivity : FlutterActivity() {
    companion object {
        private const val BLE_CHANNEL = "org.napkin.note/ble_transport"
        private const val NOTIFICATION_CHANNEL_ID = "napkin_notes_channel"
    }

    private var blePlugin: NapkinBlePlugin? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ensurePrivateNotificationChannelWithFifiSound()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val plugin = NapkinBlePlugin(applicationContext)
        blePlugin = plugin

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, BLE_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "isPeripheralAdvertisingSupported" -> {
                        result.success(plugin.isPeripheralAdvertisingSupported())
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
                        // A transmissão GATT fragmentada física será instrumentada com 2 aparelhos na Etapa 2
                        result.success(
                            mapOf(
                                "state" to "UNCONFIRMED",
                                "reason" to "AWAITING_PHYSICAL_PAIR_GATT_HANDSHAKE"
                            )
                        )
                    }
                    else -> result.notImplemented()
                }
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
