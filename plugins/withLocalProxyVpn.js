const {
  withAndroidManifest,
  withDangerousMod,
} = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const VPN_SERVICE_KT = `package com.proxymanager.vpn

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

class LocalProxyVpnService : VpnService() {
    private var vpnInterface: ParcelFileDescriptor? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_START
        if (action == ACTION_STOP) {
            stopVpnInterface()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        createNotificationChannel()
        val notification = buildNotification(
            intent?.getStringExtra(EXTRA_LABEL) ?: "Proxy actif"
        )
        startForeground(NOTIFICATION_ID, notification)

        val filterMode = intent?.getStringExtra(EXTRA_FILTER_MODE) ?: "allowed"
        val targetPackages = intent?.getStringArrayListExtra(EXTRA_TARGET_PACKAGES) ?: arrayListOf()

        startVpnInterface(filterMode, targetPackages)
        return START_STICKY
    }

    private fun startVpnInterface(filterMode: String, targetPackages: List<String>) {
        stopVpnInterface()

        val builder = Builder()
            .setSession("ProxyManagerVPN")
            .addAddress("10.66.0.2", 32)
            .addRoute("0.0.0.0", 0)
            .addDnsServer("8.8.8.8")
            .setMtu(1400)

        if (filterMode == "allowed") {
            for (pkg in targetPackages) {
                if (pkg.isNotBlank()) {
                    try {
                        builder.addAllowedApplication(pkg.trim())
                    } catch (_: PackageManager.NameNotFoundException) {
                    }
                }
            }
        } else if (filterMode == "disallowed") {
            for (pkg in targetPackages) {
                if (pkg.isNotBlank()) {
                    try {
                        builder.addDisallowedApplication(pkg.trim())
                    } catch (_: PackageManager.NameNotFoundException) {
                    }
                }
            }
        }

        vpnInterface = builder.establish()
    }

    private fun stopVpnInterface() {
        try {
            vpnInterface?.close()
        } catch (_: Exception) {
        } finally {
            vpnInterface = null
        }
    }

    override fun onDestroy() {
        stopVpnInterface()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Proxy Manager VPN",
                NotificationManager.IMPORTANCE_LOW
            )
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        return builder
            .setContentTitle("Proxy Manager VPN")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .build()
    }

    companion object {
        const val ACTION_START = "com.proxymanager.vpn.START"
        const val ACTION_STOP = "com.proxymanager.vpn.STOP"
        const val EXTRA_LABEL = "extra_label"
        const val EXTRA_FILTER_MODE = "extra_filter_mode"
        const val EXTRA_TARGET_PACKAGES = "extra_target_packages"
        const val CHANNEL_ID = "proxy_manager_vpn_channel"
        const val NOTIFICATION_ID = 1042
    }
}
`;

const VPN_MODULE_KT = `package com.proxymanager.vpn

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.os.Build
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

class LocalProxyVpnModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    private var pendingPromise: Promise? = null
    private var pendingIntentExtras: BundleSnapshot? = null

    private data class BundleSnapshot(
        val label: String,
        val filterMode: String,
        val targetPackages: ArrayList<String>
    )

    init {
        reactContext.addActivityEventListener(this)
    }

    override fun getName(): String = "LocalProxyVpn"

    @ReactMethod
    fun startVpn(config: ReadableMap, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Aucune activité Android active")
            return
        }

        val label = if (config.hasKey("label") && !config.isNull("label")) {
            config.getString("label") ?: "Proxy actif"
        } else {
            "Proxy actif"
        }
        val filterMode = if (config.hasKey("filterMode") && !config.isNull("filterMode")) {
            config.getString("filterMode") ?: "allowed"
        } else {
            "allowed"
        }

        val targetList = arrayListOf<String>()
        if (config.hasKey("targetPackages") && !config.isNull("targetPackages")) {
            val arr = config.getArray("targetPackages")
            if (arr != null) {
                for (i in 0 until arr.size()) {
                    val pkg = arr.getString(i)
                    if (!pkg.isNullOrBlank()) {
                        targetList.add(pkg)
                    }
                }
            }
        }

        val prepareIntent = VpnService.prepare(activity)
        if (prepareIntent != null) {
            pendingPromise = promise
            pendingIntentExtras = BundleSnapshot(label, filterMode, targetList)
            try {
                activity.startActivityForResult(prepareIntent, VPN_REQUEST_CODE)
            } catch (e: Exception) {
                pendingPromise = null
                pendingIntentExtras = null
                promise.reject("VPN_PREPARE_FAILED", e.message, e)
            }
            return
        }

        launchService(label, filterMode, targetList, promise)
    }

    @ReactMethod
    fun stopVpn(promise: Promise) {
        try {
            val intent = Intent(reactContext, LocalProxyVpnService::class.java).apply {
                action = LocalProxyVpnService.ACTION_STOP
            }
            reactContext.startService(intent)
            val map = Arguments.createMap().apply { putBoolean("running", false) }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("VPN_STOP_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun getStatus(promise: Promise) {
        val map = Arguments.createMap().apply { putBoolean("running", false) }
        promise.resolve(map)
    }

    @ReactMethod
    fun getInstalledApps(promise: Promise) {
        try {
            val pm = reactContext.packageManager
            val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
                addCategory(Intent.CATEGORY_LAUNCHER)
            }
            val resolveInfos = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(mainIntent, PackageManager.ResolveInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(mainIntent, 0)
            }

            val seen = HashSet<String>()
            val items = mutableListOf<Pair<String, String>>()
            for (info in resolveInfos) {
                val pkg = info.activityInfo?.packageName ?: continue
                if (pkg == reactContext.packageName || !seen.add(pkg)) continue
                val appLabel = info.loadLabel(pm)?.toString() ?: pkg
                items.add(Pair(appLabel, pkg))
            }

            items.sortBy { it.first.lowercase() }

            val result = Arguments.createArray()
            for ((appLabel, pkg) in items) {
                val entry = Arguments.createMap().apply {
                    putString("label", appLabel)
                    putString("packageName", pkg)
                }
                result.pushMap(entry)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("APPS_QUERY_FAILED", e.message, e)
        }
    }

    private fun launchService(
        label: String,
        filterMode: String,
        targetPackages: ArrayList<String>,
        promise: Promise
    ) {
        try {
            val serviceIntent = Intent(reactContext, LocalProxyVpnService::class.java).apply {
                action = LocalProxyVpnService.ACTION_START
                putExtra(LocalProxyVpnService.EXTRA_LABEL, label)
                putExtra(LocalProxyVpnService.EXTRA_FILTER_MODE, filterMode)
                putStringArrayListExtra(LocalProxyVpnService.EXTRA_TARGET_PACKAGES, targetPackages)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(serviceIntent)
            } else {
                reactContext.startService(serviceIntent)
            }
            val map = Arguments.createMap().apply { putBoolean("running", true) }
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("VPN_START_FAILED", e.message, e)
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != VPN_REQUEST_CODE) return
        val promise = pendingPromise
        val snapshot = pendingIntentExtras
        pendingPromise = null
        pendingIntentExtras = null

        if (promise == null) return

        if (resultCode == Activity.RESULT_OK && snapshot != null) {
            launchService(snapshot.label, snapshot.filterMode, snapshot.targetPackages, promise)
        } else {
            promise.reject("VPN_PERMISSION_DENIED", "Autorisation VPN refusée par l'utilisateur")
        }
    }

    override fun onNewIntent(intent: Intent) {}

    companion object {
        private const val VPN_REQUEST_CODE = 2048
    }
}
`;

const VPN_PACKAGE_KT = `package com.proxymanager.vpn

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LocalProxyVpnPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(LocalProxyVpnModule(reactContext))
    }

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return emptyList()
    }
}
`;

function ensureQueriesInManifest(manifest) {
  if (!manifest.manifest.queries) {
    manifest.manifest.queries = [{ intent: [] }];
  }
  const queriesArr = Array.isArray(manifest.manifest.queries)
    ? manifest.manifest.queries
    : [manifest.manifest.queries];

  const firstQuery = queriesArr[0];
  if (!firstQuery.intent) firstQuery.intent = [];
  const hasLauncherQuery = firstQuery.intent.some((it) => {
    const actions = (it.action || []).map((a) => a.$ && a.$['android:name']);
    const cats = (it.category || []).map((c) => c.$ && c.$['android:name']);
    return (
      actions.includes('android.intent.action.MAIN') &&
      cats.includes('android.intent.category.LAUNCHER')
    );
  });

  if (!hasLauncherQuery) {
    firstQuery.intent.push({
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    });
  }
}

function ensureVpnServiceInManifest(manifest) {
  const app = manifest.manifest.application && manifest.manifest.application[0];
  if (!app) return;
  if (!app.service) app.service = [];

  const exists = app.service.some(
    (s) => s.$ && s.$['android:name'] === '.LocalProxyVpnService'
  );
  if (!exists) {
    app.service.push({
      $: {
        'android:name': '.LocalProxyVpnService',
        'android:permission': 'android.permission.BIND_VPN_SERVICE',
        'android:foregroundServiceType': 'specialUse',
        'android:exported': 'false',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.net.VpnService' } }],
        },
      ],
    });
  }
}

function withLocalProxyVpn(config) {
  config = withAndroidManifest(config, (mod) => {
    ensureQueriesInManifest(mod.modResults);
    ensureVpnServiceInManifest(mod.modResults);
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const pkgDir = path.join(
        projectRoot,
        'android',
        'app',
        'src',
        'main',
        'java',
        'com',
        'proxymanager',
        'vpn'
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'LocalProxyVpnService.kt'), VPN_SERVICE_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'LocalProxyVpnModule.kt'), VPN_MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'LocalProxyVpnPackage.kt'), VPN_PACKAGE_KT, 'utf8');

      const mainAppPath = path.join(
        projectRoot,
        'android',
        'app',
        'src',
        'main',
        'java',
        'com',
        'proxymanager',
        'vpn',
        'MainApplication.kt'
      );
      if (fs.existsSync(mainAppPath)) {
        let content = fs.readFileSync(mainAppPath, 'utf8');
        if (!content.includes('LocalProxyVpnPackage()')) {
          if (content.includes('PackageList(this).packages.apply')) {
            content = content.replace(
              'PackageList(this).packages.apply {',
              'PackageList(this).packages.apply {
              add(LocalProxyVpnPackage())'
            );
          } else if (content.includes('packages.add(new ReactPackage())') || content.includes('val packages = PackageList(this).packages')) {
            content = content.replace(
              'val packages = PackageList(this).packages',
              'val packages = PackageList(this).packages
            packages.add(LocalProxyVpnPackage())'
            );
          }
          fs.writeFileSync(mainAppPath, content, 'utf8');
        }
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withLocalProxyVpn;
