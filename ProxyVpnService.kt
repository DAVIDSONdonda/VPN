package com.visualclicker.clicker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import java.io.File

class ProxyVpnService : VpnService() {
    companion object {
        const val ACTION_START = "com.visualclicker.clicker.VPN_START"
        const val ACTION_STOP = "com.visualclicker.clicker.VPN_STOP"
        const val CHANNEL_ID = "proxy_vpn_channel"
        const val NOTIF_ID = 42
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var singBoxProcess: Process? = null
    private var tunnelStarted = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { stopVpn(); return START_NOT_STICKY }
            ACTION_START -> {
                val configJson = intent.getStringExtra("configJson") ?: ""
                val packages = intent.getStringArrayListExtra("allowedPackages") ?: arrayListOf()
                startForeground(NOTIF_ID, buildNotification("${packages.size} app(s) via sing-box"))
                if (configJson.isEmpty() || packages.isEmpty()) { stopSelf(); return START_NOT_STICKY }
                establishTunnel(configJson, packages)
            }
        }
        return START_STICKY
    }

    private fun establishTunnel(configJson: String, allowedPackages: List<String>) {
        stopTunnelOnly()
        val builder = Builder()
            .setSession("ProxyVPN")
            .addAddress("10.0.0.2", 32)
            .addRoute("0.0.0.0", 0)
            .addDnsServer("10.0.0.1")
            .setMtu(1500)
        try { builder.addAddress("fd00:1:fd00:1::2", 128); builder.addRoute("::", 0) } catch (_: Exception) { }
        try { for (pkg in allowedPackages) builder.addAllowedApplication(pkg) }
        catch (_: Exception) { stopSelf(); return }
        val established = builder.establish() ?: run { stopSelf(); return }
        vpnInterface = established

        val configFile = File(filesDir, "singbox-config.json")
        configFile.writeText(configJson)

        val result = startSingBox(configFile.absolutePath, established.fd)
        if (result != 0) {
            stopTunnelOnly()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        } else tunnelStarted = true
    }

    private fun startSingBox(configPath: String, tunFd: Int): Int {
        return try {
            val binary = File(applicationInfo.nativeLibraryDir, "libsingbox.so")
            if (!binary.exists()) return -2
            val file = File(configPath)
            var json = file.readText()
            json = json.replaceFirst("\"type\": \"tun\"", "\"type\": \"tun\", \"fd\": $tunFd")
            file.writeText(json)

            val pb = ProcessBuilder(binary.absolutePath, "run", "-c", configPath)
            pb.redirectErrorStream(true)
            val process = pb.start()
            singBoxProcess = process

            Thread {
                try { process.inputStream.bufferedReader().useLines { lines -> lines.forEach { line -> android.util.Log.d("SingBox", line) } } }
                catch (_: Exception) { }
            }.start()

            Thread.sleep(300)
            if (!process.isAlive) { android.util.Log.e("SingBox", "sing-box exited: ${process.exitValue()}"); -3 } else 0
        } catch (e: Exception) { android.util.Log.e("SingBox", "start failed: ${e.message}"); -1 }
    }

    private fun stopTunnelOnly() {
        if (tunnelStarted) {
            try { singBoxProcess?.destroy(); singBoxProcess?.waitFor() } catch (_: Exception) { }
            singBoxProcess = null
            tunnelStarted = false
        }
        vpnInterface?.close()
        vpnInterface = null
    }
    private fun stopVpn() { stopTunnelOnly(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }

    override fun onRevoke() { stopTunnelOnly(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); super.onRevoke() }

    private fun buildNotification(text: String): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "Proxy VPN", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            return Notification.Builder(this, CHANNEL_ID).setContentTitle("Proxy VPN actif").setContentText(text).setSmallIcon(android.R.drawable.ic_lock_lock).setOngoing(true).build()
        }
        @Suppress("DEPRECATION")
        return Notification.Builder(this).setContentTitle("Proxy VPN actif").setContentText(text).setSmallIcon(android.R.drawable.ic_lock_lock).setOngoing(true).build()
    }
    override fun onDestroy() { stopTunnelOnly(); super.onDestroy() }
}
