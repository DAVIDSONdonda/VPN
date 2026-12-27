package com.visualclicker.clicker

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import com.facebook.react.bridge.*
import java.util.concurrent.atomic.AtomicBoolean

class ProxyVpnModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    private var preparePromise: Promise? = null
    private val vpnRequestCode = 1001
    private val mainHandler = Handler(Looper.getMainLooper())

    init { reactContext.addActivityEventListener(this) }
    override fun getName(): String = "ProxyVpnBridge"

    @ReactMethod
    fun getInstalledApps(promise: Promise) {
        try {
            val launcherIntent = Intent(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) }
            val apps = reactContext.packageManager.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)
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
        } catch (e: Exception) { promise.reject("APP_LIST_ERROR", e.message, e) }
    }

    @ReactMethod
    fun isPackageInstalled(packageName: String, promise: Promise) {
        try { reactContext.packageManager.getApplicationInfo(packageName, 0); promise.resolve(true) }
        catch (_: PackageManager.NameNotFoundException) { promise.resolve(false) }
        catch (e: Exception) { promise.reject("PACKAGE_CHECK_ERROR", e.message, e) }
    }

    @ReactMethod
    fun prepareVpn(promise: Promise) {
        val activity = reactContext.currentActivity ?: run { promise.resolve(false); return }
        val intent = VpnService.prepare(activity)
        if (intent != null) {
            preparePromise = promise
            activity.startActivityForResult(intent, vpnRequestCode)
        } else promise.resolve(true)
    }

    @ReactMethod
    fun startVpn(config: ReadableMap, promise: Promise) {
        try {
            val configJson = config.getString("configJson")?.trim().orEmpty()
            val packagesArray = config.getArray("allowedPackages")
            val packages = ArrayList<String>()
            if (packagesArray != null) {
                for (i in 0 until packagesArray.size()) {
                    packagesArray.getString(i)?.trim()?.takeIf { it.isNotEmpty() }?.let { packages.add(it) }
                }
            }
            if (configJson.isEmpty() || packages.isEmpty()) {
                promise.reject("VPN_CONFIG_ERROR", "configJson et allowedPackages sont obligatoires")
                return
            }
            val intent = Intent(reactContext, ProxyVpnService::class.java).apply {
                action = ProxyVpnService.ACTION_START
                putExtra("configJson", configJson)
                putStringArrayListExtra("allowedPackages", packages)
            }
            launchServiceAndWait(intent, promise, "VPN_START_ERROR")
        } catch (e: Exception) { promise.reject("VPN_START_ERROR", e.message, e) }
    }

    @ReactMethod
    fun stopVpn(promise: Promise) {
        val intent = Intent(reactContext, ProxyVpnService::class.java).apply { action = ProxyVpnService.ACTION_STOP }
        launchServiceAndWait(intent, promise, "VPN_STOP_ERROR")
    }

    private fun launchServiceAndWait(intent: Intent, promise: Promise, errorCode: String) {
        val settled = AtomicBoolean(false)
        val timeout = Runnable {
            if (settled.compareAndSet(false, true)) {
                promise.reject(errorCode, "Le service VPN n’a pas répondu dans les 60 secondes")
            }
        }
        val receiver = object : ResultReceiver(mainHandler) {
            override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                if (!settled.compareAndSet(false, true)) return
                mainHandler.removeCallbacks(timeout)
                if (resultCode == 1) {
                    promise.resolve(true)
                } else {
                    promise.reject(errorCode, resultData?.getString("error") ?: "Échec du service VPN")
                }
            }
        }
        intent.putExtra(ProxyVpnService.EXTRA_RESULT_RECEIVER, receiver)
        mainHandler.postDelayed(timeout, 60_000)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) reactContext.startForegroundService(intent)
            else reactContext.startService(intent)
        } catch (e: Exception) {
            mainHandler.removeCallbacks(timeout)
            if (settled.compareAndSet(false, true)) promise.reject(errorCode, e.message, e)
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
