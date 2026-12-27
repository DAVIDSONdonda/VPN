package com.visualclicker.clicker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.IpPrefix
import android.net.Network
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.ResultReceiver
import android.system.OsConstants
import android.util.Log
import io.nekohasekai.libbox.AutoRedirectHandlerRef
import io.nekohasekai.libbox.AutoRedirectSession
import io.nekohasekai.libbox.BridgeOptions
import io.nekohasekai.libbox.BridgeSession
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.ConnectionOwner
import io.nekohasekai.libbox.DNSModeDisabled
import io.nekohasekai.libbox.InterfaceTypeCellular
import io.nekohasekai.libbox.InterfaceTypeEthernet
import io.nekohasekai.libbox.InterfaceTypeOther
import io.nekohasekai.libbox.InterfaceTypeWIFI
import io.nekohasekai.libbox.InterfaceUpdateListenerRef
import io.nekohasekai.libbox.LocalDNSTransport
import io.nekohasekai.libbox.NeighborUpdateListenerRef
import io.nekohasekai.libbox.NetworkInterface as LibboxNetworkInterface
import io.nekohasekai.libbox.Notification as LibboxNotification
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.PlatformUser
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.ShellSession
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import io.nekohasekai.libbox.WIFIState
import io.nekohasekai.libbox.newCommandServer
import io.nekohasekai.libbox.setup
import io.nekohasekai.libbox.findConnectionOwner as libboxFindConnectionOwner
import java.io.File
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface as JavaNetworkInterface
import java.util.concurrent.Executors

class ProxyVpnService : VpnService(), PlatformInterface, CommandServerHandler {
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
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java) }
    private var vpnInterface: ParcelFileDescriptor? = null
    private var commandServer: CommandServer? = null
    @Volatile private var lastConfigJson: String = ""
    @Volatile private var selectedPackages: List<String> = emptyList()
    @Volatile private var interfaceListener: InterfaceUpdateListenerRef? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val receiver = getResultReceiver(intent)
        startForeground(NOTIF_ID, buildNotification("Démarrage du tunnel sing-box"))
        when (intent?.action) {
            ACTION_STOP -> worker.execute {
                stopEngine()
                receiver?.send(RESULT_SUCCESS, Bundle())
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }
            ACTION_START -> {
                val configJson = intent.getStringExtra(EXTRA_CONFIG_JSON).orEmpty()
                val packages = intent.getStringArrayListExtra(EXTRA_ALLOWED_PACKAGES).orEmpty()
                if (configJson.isBlank() || packages.isEmpty()) {
                    receiver?.send(RESULT_FAILURE, Bundle().apply { putString("error", "Configuration sing-box ou liste d’applications vide") })
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf(startId)
                } else {
                    worker.execute {
                        try {
                            lastConfigJson = configJson
                            selectedPackages = packages.distinct()
                            startEngine(configJson, selectedPackages)
                            startForeground(NOTIF_ID, buildNotification("Tunnel actif pour ${selectedPackages.size} application(s)"))
                            receiver?.send(RESULT_SUCCESS, Bundle())
                        } catch (e: Throwable) {
                            Log.e(TAG, "Échec du démarrage libbox", e)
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

    private fun getResultReceiver(intent: Intent?): ResultReceiver? {
        if (intent == null) return null
        return if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(EXTRA_RESULT_RECEIVER, ResultReceiver::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_RESULT_RECEIVER) as? ResultReceiver
        }
    }

    @Synchronized
    private fun startEngine(configJson: String, packages: List<String>) {
        stopEngine()
        val workingPath = getExternalFilesDir(null)?.absolutePath ?: filesDir.absolutePath
        setup(SetupOptions(
            basePath = filesDir.absolutePath,
            workingPath = workingPath,
            tempPath = cacheDir.absolutePath,
            fixAndroidStack = false,
            commandServerListenPort = 0,
            commandServerSecret = "",
            logMaxLines = 1000,
            debug = false,
            crashReportSource = "ProxyVpn",
            appVersion = packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0",
            appMarketingVersion = packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0",
            oomKillerEnabled = false,
            oomKillerDisabled = true,
            oomMemoryLimit = 0,
            powerReportEnabled = false,
            platformMetadata = "{}",
        ))
        val server = checkNotNull(newCommandServer(this, this)) { "Impossible de créer CommandServer libbox" }
        commandServer = server
        try {
            server.start()
            server.startOrReloadService(configJson, OverrideOptions(false, packages, emptyList()))
            if (vpnInterface == null) error("sing-box n’a pas créé l’interface TUN Android")
        } catch (e: Throwable) {
            runCatching { server.closeService() }
            runCatching { server.goClose() }
            commandServer = null
            vpnInterface?.close()
            vpnInterface = null
            throw e
        }
    }

    @Synchronized
    private fun stopEngine() {
        stopDefaultInterfaceMonitor(interfaceListener)
        interfaceListener = null
        val server = commandServer
        commandServer = null
        if (server != null) {
            runCatching { server.closeService() }
                .onFailure { Log.w(TAG, "closeService libbox", it) }
        }
        runCatching { vpnInterface?.close() }
        vpnInterface = null
        if (server != null) {
            runCatching { server.goClose() }
                .onFailure { Log.w(TAG, "goClose libbox", it) }
        }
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

    // CommandServerHandler callbacks
    override fun serviceStop() {
        Log.i(TAG, "Commande d’arrêt libbox reçue")
        worker.execute { stopEngine(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
    }

    override fun serviceReload() {
        val server = commandServer ?: return
        val config = lastConfigJson
        if (config.isNotBlank()) {
            server.startOrReloadService(config, OverrideOptions(false, selectedPackages, emptyList()))
        }
    }

    override fun getSystemProxyStatus(): SystemProxyStatus = SystemProxyStatus(available = false, enabled = false)
    override fun setSystemProxyEnabled(enabled: Boolean) = Unit
    override fun triggerNativeCrash() { error("Crash natif demandé") }
    override fun writeDebugMessage(message: String) { Log.d(TAG, message) }
    override fun connectSSHAgent(): Int = -1

    // PlatformInterface callbacks
    override fun localDNSTransport(): LocalDNSTransport? = null
    override fun usePlatformAutoDetectInterfaceControl(): Boolean = true
    override fun autoDetectInterfaceControl(fd: Int) {
        check(protect(fd)) { "VpnService.protect($fd) a échoué" }
    }

    override fun openTun(options: TunOptions): Int {
        if (VpnService.prepare(this) != null) error("Autorisation VPN Android manquante")
        vpnInterface?.close()
        val builder = Builder()
            .setSession("Proxy VPN — sing-box")
            .setMtu(options.mtu.takeIf { it > 0 } ?: 1500)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setMetered(false)

        for (address in options.inet4Address) builder.addAddress(address.address, address.prefix)
        for (address in options.inet6Address) builder.addAddress(address.address, address.prefix)

        if (options.autoRoute) {
            if (options.dnsMode != DNSModeDisabled) {
                for (dnsServer in options.dnsServerAddress) builder.addDnsServer(dnsServer)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (options.inet4RouteAddress.isNotEmpty()) {
                    for (route in options.inet4RouteAddress) builder.addRoute(route.toIpPrefix())
                } else if (options.inet4Address.isNotEmpty()) {
                    builder.addRoute("0.0.0.0", 0)
                }
                if (options.inet6RouteAddress.isNotEmpty()) {
                    for (route in options.inet6RouteAddress) builder.addRoute(route.toIpPrefix())
                } else if (options.inet6Address.isNotEmpty()) {
                    builder.addRoute("::", 0)
                }
                for (route in options.inet4RouteExcludeAddress) builder.excludeRoute(route.toIpPrefix())
                for (route in options.inet6RouteExcludeAddress) builder.excludeRoute(route.toIpPrefix())
            } else {
                for (route in options.inet4RouteRange) builder.addRoute(route.address, route.prefix)
                for (route in options.inet6RouteRange) builder.addRoute(route.address, route.prefix)
            }
            for (pkg in options.includePackage) builder.addAllowedApplication(pkg)
            for (pkg in options.excludePackage) builder.addDisallowedApplication(pkg)
        }

        val established = builder.establish() ?: error("Android n’a pas pu établir l’interface VPN")
        vpnInterface = established
        Log.i(TAG, "Interface TUN libbox établie (fd=${established.fd})")
        return established.fd
    }

    override fun findConnectionOwner(
        ipProtocol: Int,
        sourceAddress: String,
        sourcePort: Int,
        destinationAddress: String,
        destinationPort: Int,
    ): ConnectionOwner {
        val uid = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val ownerUid = connectivity.getConnectionOwnerUid(
                ipProtocol,
                InetSocketAddress(sourceAddress, sourcePort),
                InetSocketAddress(destinationAddress, destinationPort),
            )
            if (ownerUid == Process.INVALID_UID) error("UID propriétaire de la connexion introuvable")
            ownerUid
        } else {
            libboxFindConnectionOwner(ipProtocol, sourceAddress, sourcePort, destinationAddress, destinationPort).userId
        }
        val packages = packageManager.getPackagesForUid(uid)?.toList().orEmpty()
        return ConnectionOwner(
            userId = uid,
            userName = packages.firstOrNull() ?: "",
            processPath = "",
            processPaths = emptyList(),
            androidPackageNames = packages,
        )
    }

    override fun startDefaultInterfaceMonitor(listener: InterfaceUpdateListenerRef?) {
        stopDefaultInterfaceMonitor(interfaceListener)
        if (listener == null) return
        interfaceListener = listener
        publishDefaultInterface(listener)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = publishDefaultInterface(listener)
                override fun onLost(network: Network) = publishDefaultInterface(listener)
                override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = publishDefaultInterface(listener)
            }
            networkCallback = callback
            runCatching { connectivity.registerDefaultNetworkCallback(callback) }
                .onFailure { Log.w(TAG, "Impossible de surveiller le réseau par défaut", it) }
        }
    }

    override fun closeDefaultInterfaceMonitor(listener: InterfaceUpdateListenerRef?) {
        stopDefaultInterfaceMonitor(listener)
    }

    private fun stopDefaultInterfaceMonitor(listener: InterfaceUpdateListenerRef?) {
        networkCallback?.let { callback -> runCatching { connectivity.unregisterNetworkCallback(callback) } }
        networkCallback = null
        if (listener != null) runCatching { listener.close() }
    }

    private fun publishDefaultInterface(listener: InterfaceUpdateListenerRef) {
        try {
            val network = connectivity.allNetworks.firstOrNull { candidate ->
                val caps = connectivity.getNetworkCapabilities(candidate)
                caps != null && !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            }
            val name = network?.let { connectivity.getLinkProperties(it)?.interfaceName }
            val index = name?.let { JavaNetworkInterface.getByName(it)?.index } ?: -1
            val capabilities = network?.let { connectivity.getNetworkCapabilities(it) }
            listener.updateDefaultInterface(name ?: "", index, capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == false, false)
        } catch (e: Exception) {
            Log.w(TAG, "Mise à jour d’interface par défaut échouée", e)
        }
    }

    override fun getInterfaces(): List<LibboxNetworkInterface> {
        return connectivity.allNetworks.mapNotNull { network ->
            try {
                val caps = connectivity.getNetworkCapabilities(network) ?: return@mapNotNull null
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return@mapNotNull null
                val props = connectivity.getLinkProperties(network) ?: return@mapNotNull null
                val name = props.interfaceName ?: return@mapNotNull null
                val iface = JavaNetworkInterface.getByName(name) ?: return@mapNotNull null
                val type = when {
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> InterfaceTypeWIFI
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> InterfaceTypeCellular
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> InterfaceTypeEthernet
                    else -> InterfaceTypeOther
                }
                val addresses = iface.interfaceAddresses.mapNotNull { item ->
                    val address = item.address
                    val text = if (address is Inet6Address) {
                        Inet6Address.getByAddress(address.address).hostAddress
                    } else {
                        address.hostAddress
                    }
                    if (text.isNullOrBlank()) null else "$text/${item.networkPrefixLength}"
                }
                val gateways = props.routes.mapNotNull { route -> route.gateway?.takeUnless { it.isAnyLocalAddress }?.hostAddress }
                val flags = if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    OsConstants.IFF_UP or OsConstants.IFF_RUNNING
                } else 0
                LibboxNetworkInterface(
                    index = iface.index,
                    mtu = runCatching { iface.mtu }.getOrDefault(0),
                    name = name,
                    addresses = addresses,
                    flags = flags,
                    type = type,
                    dnsServer = props.dnsServers.mapNotNull { it.hostAddress },
                    dnsSearchDomain = props.domains?.split(Regex("[,\\s]+")).orEmpty().filter { it.isNotBlank() },
                    gateway = gateways,
                    metered = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
                )
            } catch (e: Exception) {
                Log.w(TAG, "Lecture de l’interface réseau échouée", e)
                null
            }
        }
    }

    override fun underNetworkExtension(): Boolean = false
    override fun underAppStore(): Boolean = false
    override fun includeAllNetworks(): Boolean = false
    override fun readWIFIState(): WIFIState = WIFIState("", "")
    override fun clearDNSCache() = Unit
    override fun sendNotification(notification: LibboxNotification) = Unit
    override fun cancelNotification(identifier: String, typeID: Int) = Unit
    override fun startNeighborMonitor(listener: NeighborUpdateListenerRef?) = Unit
    override fun closeNeighborMonitor(listener: NeighborUpdateListenerRef?) { listener?.close() }
    override fun registerMyInterface(name: String) = Unit

    override fun usePlatformShell(): Boolean = false
    override fun checkPlatformShell() { error("Shell plateforme indisponible") }
    override fun openShellSession(user: PlatformUser, command: String, environ: List<String>, term: String, rows: Int, cols: Int): ShellSession {
        error("Shell plateforme indisponible")
    }
    override fun lookupUser(username: String): PlatformUser = error("Recherche utilisateur indisponible")
    override fun lookupSFTPServer(): String = ""
    override fun readSystemSSHHostKey(): String = error("Clé SSH système indisponible")
    override fun tailscaleHostname(): String = ""
    override fun usePlatformBridge(): Boolean = false
    override fun createBridge(options: BridgeOptions): BridgeSession = error("Bridge plateforme indisponible")
    override fun usePlatformAutoRedirect(): Boolean = false
    override fun createAutoRedirect(options: ByteArray, handler: AutoRedirectHandlerRef?): AutoRedirectSession = error("Redirection automatique plateforme indisponible")

    private fun io.nekohasekai.libbox.RoutePrefix.toIpPrefix() = IpPrefix(InetAddress.getByName(address), prefix)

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
