package com.visualclicker.clicker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.ConnectivityManager
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.util.Log
import com.github.kr328.clash.common.Global
import com.github.kr328.clash.core.Clash
import kotlinx.coroutines.runBlocking
import java.io.File
import java.net.InetSocketAddress
import java.util.concurrent.Executors

class ProxyVpnService : VpnService() {
    companion object {
        const val ACTION_START = "com.visualclicker.clicker.VPN_START"
        const val ACTION_STOP = "com.visualclicker.clicker.VPN_STOP"
        const val CHANNEL_ID = "proxy_vpn_channel"
        const val NOTIF_ID = 42
        const val EXTRA_RESULT_RECEIVER = "resultReceiver"
        private const val EXTRA_CONFIG_JSON = "configJson"
        private const val EXTRA_ALLOWED_PACKAGES = "allowedPackages"
        private const val RESULT_SUCCESS = 1
        private const val RESULT_FAILURE = 0
        private const val TAG = "ProxyVpnService"
        private const val VPN_GATEWAY = "172.19.0.1"
        private const val VPN_PORTAL = "172.19.0.2"
        private const val VPN_DNS = "172.19.0.2"
        private const val VPN_MTU = 9000
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java) }
    private var vpnInterface: ParcelFileDescriptor? = null
    @Volatile private var active = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val receiver = getResultReceiver(intent)
        startForeground(NOTIF_ID, buildNotification("Démarrage de Mihomo"))
        when (intent?.action) {
            ACTION_STOP -> worker.execute {
                stopEngine()
                receiver?.send(RESULT_SUCCESS, Bundle())
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }
            ACTION_START -> {
                val configJson = intent.getStringExtra(EXTRA_CONFIG_JSON).orEmpty()
                val packages = intent.getStringArrayListExtra(EXTRA_ALLOWED_PACKAGES).orEmpty().distinct()
                if (configJson.isBlank() || packages.isEmpty()) {
                    receiver?.send(RESULT_FAILURE, Bundle().apply { putString("error", "Profil Mihomo ou liste d’applications vide") })
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf(startId)
                } else {
                    worker.execute {
                        try {
                            startEngine(configJson, packages)
                            startForeground(NOTIF_ID, buildNotification("Mihomo actif pour ${packages.size} application(s)"))
                            receiver?.send(RESULT_SUCCESS, Bundle())
                        } catch (e: Throwable) {
                            Log.e(TAG, "Échec du démarrage Mihomo", e)
                            stopEngine()
                            receiver?.send(RESULT_FAILURE, Bundle().apply {
                                putString("error", e.message ?: e.javaClass.simpleName)
                            })
                            stopForeground(STOP_FOREGROUND_REMOVE)
                            stopSelf(startId)
                        }
                    }
                }
            }
            else -> {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }
        }
        return START_NOT_STICKY
    }

    private fun getResultReceiver(intent: Intent?): android.os.ResultReceiver? {
        if (intent == null) return null
        return if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(EXTRA_RESULT_RECEIVER, android.os.ResultReceiver::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_RESULT_RECEIVER) as? android.os.ResultReceiver
        }
    }

    @Synchronized
    private fun startEngine(configJson: String, packages: List<String>) {
        stopEngine()
        if (VpnService.prepare(this) != null) error("Autorisation VPN Android manquante")

        // Le module officiel expose Mihomo dans un AAR. Global doit être initialisé avant Clash/Bridge.
        Global.init(application)
        val mappings = packages.mapNotNull { packageName ->
            runCatching { packageManager.getApplicationInfo(packageName, 0).uid to packageName }.getOrNull()
        }.distinct()
        if (mappings.size != packages.size) error("Une application sélectionnée n’est plus installée")
        Clash.notifyInstalledAppsChanged(mappings)

        val profileDir = File(filesDir, "mihomo-profile").apply { mkdirs() }
        File(profileDir, "config.yaml").writeText(configJson, Charsets.UTF_8)
        runBlocking { Clash.load(profileDir).await() }

        val builder = Builder()
            .setSession("Proxy VPN — Mihomo")
            .setMtu(VPN_MTU)
            .addAddress(VPN_GATEWAY, 30)
            .addDnsServer(VPN_DNS)
            .addRoute("0.0.0.0", 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setMetered(false)
        for (packageName in packages) builder.addAllowedApplication(packageName)

        val established = builder.establish() ?: error("Android n’a pas pu établir l’interface VPN")
        vpnInterface = established
        val fd = established.detachFd()
        Clash.startTun(
            fd = fd,
            stack = "gvisor",
            gateway = "$VPN_GATEWAY/30",
            portal = VPN_PORTAL,
            dns = "0.0.0.0",
            markSocket = { socketFd ->
                if (!protect(socketFd)) error("VpnService.protect($socketFd) a échoué")
                true
            },
            querySocketUid = { protocol, source, target ->
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) -1
                else runCatching { connectivity.getConnectionOwnerUid(protocol, source, target) }.getOrDefault(-1)
            },
        )
        active = true
        Log.i(TAG, "Mihomo TUN prêt : ${packages.size} applications, ${mappings.size} mappings UID/package")
    }

    @Synchronized
    private fun stopEngine() {
        if (active) runCatching { Clash.stopTun() }
        active = false
        runCatching { vpnInterface?.close() }
        vpnInterface = null
    }

    override fun onBind(intent: Intent): IBinder? = super.onBind(intent)

    override fun onRevoke() {
        worker.execute {
            stopEngine()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        super.onRevoke()
    }

    override fun onDestroy() {
        stopEngine()
        worker.shutdownNow()
        super.onDestroy()
    }

    private fun buildNotification(text: String): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Proxy VPN", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            return Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Proxy VPN")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setOngoing(true)
                .build()
        }
        @Suppress("DEPRECATION")
        return Notification.Builder(this)
            .setContentTitle("Proxy VPN")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
    }
}
