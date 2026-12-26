package com.visualclicker.clicker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import java.nio.charset.StandardCharsets

class ProxyVpnService : VpnService() {
    companion object {
        const val ACTION_START = "com.visualclicker.clicker.VPN_START"
        const val ACTION_STOP = "com.visualclicker.clicker.VPN_STOP"
        const val CHANNEL_ID = "proxy_vpn_channel"
        const val NOTIF_ID = 42
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var tunnelStarted = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { stopVpn(); return START_NOT_STICKY }
            ACTION_START -> {
                val type = intent.getStringExtra("type") ?: "A"
                val scheme = intent.getStringExtra("scheme") ?: "http"
                val host = intent.getStringExtra("host") ?: ""
                val port = intent.getIntExtra("port", 0)
                val username = intent.getStringExtra("username") ?: ""
                val password = intent.getStringExtra("password") ?: ""
                val packages = intent.getStringArrayListExtra("allowedPackages") ?: arrayListOf()
                startForeground(NOTIF_ID, buildNotification("[$type] ${packages.size} app(s) via $host:$port"))
                establishTunnel(host, port, scheme, username, password, packages)
            }
        }
        return START_STICKY
    }

    private fun establishTunnel(
        host: String, port: Int, scheme: String,
        username: String, password: String,
        allowedPackages: List<String>
    ) {
        stopTunnelOnly()
        val builder = Builder()
            .setSession("ProxyVPN")
            .addAddress("10.0.0.2", 32)
            .addRoute("0.0.0.0", 0)
            .addRoute("198.18.0.0", 15)
            .addDnsServer("198.18.0.1")
            .setMtu(1500)
        try { builder.addAddress("fd00:1:fd00:1::2", 128); builder.addRoute("::", 0) } catch (_: Exception) { }

        try {
            val valid = allowedPackages.filter { it.isNotBlank() }
            if (valid.isNotEmpty()) {
                for (pkg in valid) {
                    builder.addAllowedApplication(pkg)
                }
            } else {
                builder.addDisallowedApplication(packageName)
            }
        } catch (_: Exception) {
            stopSelf()
            return
        }

        val established = builder.establish() ?: run { stopSelf(); return }
        vpnInterface = established

        val proxyScheme = if (scheme.equals("socks5", ignoreCase = true)) "socks5" else "http"
        val credentials = if (username.isNotEmpty() || password.isNotEmpty())
            "${percentEncode(username)}:${percentEncode(password)}@" else ""
        val proxyUrl = "$proxyScheme://$credentials$host:$port"

        val result = try {
            Tun2ProxyBridge.start(proxyUrl, established.fd, 1500)
        } catch (_: Throwable) { -1 }

        if (result != 0) {
            stopTunnelOnly()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        } else {
            tunnelStarted = true
        }
    }

    private fun stopTunnelOnly() {
        if (tunnelStarted) {
            try { Tun2ProxyBridge.stop() } catch (_: Throwable) { }
            tunnelStarted = false
        }
        vpnInterface?.close()
        vpnInterface = null
    }

    private fun stopVpn() {
        stopTunnelOnly()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onRevoke() {
        stopTunnelOnly()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        super.onRevoke()
    }

    private fun percentEncode(value: String): String {
        val bytes = value.toByteArray(StandardCharsets.UTF_8)
        val out = StringBuilder()
        for (byte in bytes) {
            val c = byte.toInt() and 0xff
            val allowed = (c in 'a'.code..'z'.code) || (c in 'A'.code..'Z'.code) ||
                    (c in '0'.code..'9'.code) || c == '-'.code || c == '.'.code ||
                    c == '_'.code || c == '~'.code
            if (allowed) out.append(c.toChar())
            else out.append("%${"%02X".format(c)}")
        }
        return out.toString()
    }

    private fun buildNotification(text: String): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Proxy VPN", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            return Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Proxy VPN actif")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setOngoing(true)
                .build()
        }
        @Suppress("DEPRECATION")
        return Notification.Builder(this)
            .setContentTitle("Proxy VPN actif")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        stopTunnelOnly()
        super.onDestroy()
    }
}
