package com.visualclicker.clicker

/** JNI bridge for tun2proxy. The native runner blocks until stop() is called. */
object Tun2ProxyBridge {
    init {
        System.loadLibrary("tun2proxy")
        System.loadLibrary("tun2proxyjni")
    }

    external fun start(arguments: String, tunFd: Int, mtu: Int): Int
    external fun stop(): Int
}
