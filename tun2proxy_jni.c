#include <jni.h>
#include <dlfcn.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef int (*run_fn)(const char *, unsigned short, _Bool);
typedef int (*stop_fn)(void);

static void *tun2proxy_handle = NULL;
static run_fn run_tunnel = NULL;
static stop_fn stop_tunnel = NULL;
static pthread_t tunnel_thread;
static int tunnel_running = 0;

struct tunnel_args {
    char *arguments;
    int mtu;
};

static void *run_thread(void *opaque) {
    struct tunnel_args *args = (struct tunnel_args *)opaque;
    run_tunnel(args->arguments, (unsigned short)args->mtu, 0);
    free(args->arguments);
    free(args);
    tunnel_running = 0;
    return NULL;
}

JNIEXPORT jint JNICALL
Java_com_visualclicker_clicker_Tun2ProxyBridge_start(
        JNIEnv *env, jclass clazz, jstring arguments, jint tun_fd, jint mtu) {
    (void)clazz;
    if (tunnel_running) return -1;
    if (!tun2proxy_handle) {
        tun2proxy_handle = dlopen("libtun2proxy.so", RTLD_NOW | RTLD_LOCAL);
        if (!tun2proxy_handle) return -2;
        run_tunnel = (run_fn)dlsym(tun2proxy_handle, "tun2proxy_run_with_cli_args");
        stop_tunnel = (stop_fn)dlsym(tun2proxy_handle, "tun2proxy_stop");
        if (!run_tunnel || !stop_tunnel) return -3;
    }

    const char *input = (*env)->GetStringUTFChars(env, arguments, NULL);
    if (!input) return -4;
    struct tunnel_args *args = (struct tunnel_args *)calloc(1, sizeof(*args));
    if (!args) {
        (*env)->ReleaseStringUTFChars(env, arguments, input);
        return -5;
    }
    size_t len = strlen(input) + 160;
    args->arguments = (char *)calloc(1, len);
    if (!args->arguments) {
        free(args);
        (*env)->ReleaseStringUTFChars(env, arguments, input);
        return -6;
    }
    snprintf(args->arguments, len,
             "tun2proxy --tun-fd %d --close-fd-on-drop false --proxy %s --dns virtual --ipv6-enabled --verbosity error",
             (int)tun_fd, input);
    args->mtu = (int)mtu;
    (*env)->ReleaseStringUTFChars(env, arguments, input);

    tunnel_running = 1;
    if (pthread_create(&tunnel_thread, NULL, run_thread, args) != 0) {
        tunnel_running = 0;
        free(args->arguments);
        free(args);
        return -7;
    }
    pthread_detach(tunnel_thread);
    return 0;
}

JNIEXPORT jint JNICALL
Java_com_visualclicker_clicker_Tun2ProxyBridge_stop(
        JNIEnv *env, jclass clazz) {
    (void)env;
    (void)clazz;
    if (!stop_tunnel) return 0;
    return stop_tunnel();
}
