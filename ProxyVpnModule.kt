package com.visualclicker.clicker

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.VpnService
import com.facebook.react.bridge.*

class ProxyVpnModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    private var preparePromise: Promise? = null
    private val vpnRequestCode = 1001

    init { reactContext.addActivityEventListener(this) }
    override fun getName(): String = "ProxyVpnBridge"

    @ReactMethod
    fun getInstalledApps(promise: Promise) {
        try {
            val launcherIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_LAUNCHER)
            }
            val apps = reactContext.packageManager
                .queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)
                .asSequence()
                .map { info ->
                    Arguments.createMap().apply {
                        putString("packageName", info.activityInfo.packageName)
                        putString("label", info.loadLabel(reactContext.packageManager).toString())
                    }
                }
                .filter { it.getString("packageName") != reactContext.packageName }
                .distinctBy { it.getString("packageName") }
                .sortedBy { it.getString("label")?.lowercase() }
                .toList()
            val result = Arguments.createArray()
            apps.forEach { result.pushMap(it) }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("APP_LIST_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun isPackageInstalled(packageName: String, promise: Promise) {
        try {
            reactContext.packageManager.getApplicationInfo(packageName, 0)
            promise.resolve(true)
        } catch (_: PackageManager.NameNotFoundException) {
            promise.resolve(false)
        } catch (e: Exception) {
            promise.reject("PACKAGE_CHECK_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun prepareVpn(promise: Promise) {
        val activity = reactContext.currentActivity ?: run { promise.resolve(false); return }
        val intent = VpnService.prepare(activity)
        if (intent != null) {
            preparePromise = promise
            activity.startActivityForResult(intent, vpnRequestCode)
        } else {
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun startVpn(config: ReadableMap, promise: Promise) {
        try {
            val packagesArray = config.getArray("allowedPackages")
            val packages = ArrayList<String>()
            if (packagesArray != null) {
                for (i in 0 until packagesArray.size()) {
                    val pkg = packagesArray.getString(i)?.trim().orEmpty()
                    if (pkg.isNotEmpty()) packages.add(pkg)
                }
            }
            if (packages.isEmpty()) {
                promise.reject("VPN_CONFIG_ERROR", "allowedPackages est obligatoire (au moins un package)")
                return
            }

            val intent = Intent(reactContext, ProxyVpnService::class.java).apply {
                action = ProxyVpnService.ACTION_START
                putExtra("type", config.getString("type") ?: "A")
                putExtra("scheme", config.getString("scheme") ?: "http")
                putExtra("host", config.getString("host") ?: "")
                putExtra("port", config.getInt("port"))
                putExtra("username", config.getString("username") ?: "")
                putExtra("password", config.getString("password") ?: "")
                putStringArrayListExtra("allowedPackages", packages)
            }
            reactContext.startForegroundService(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("VPN_START_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun stopVpn(promise: Promise) {
        try {
            reactContext.startForegroundService(
                Intent(reactContext, ProxyVpnService::class.java).apply {
                    action = ProxyVpnService.ACTION_STOP
                }
            )
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("VPN_STOP_ERROR", e.message, e)
        }
    }

    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == vpnRequestCode) {
            preparePromise?.resolve(resultCode == Activity.RESULT_OK)
            preparePromise = null
        }
    }

    override fun onNewIntent(intent: Intent) {}
}
