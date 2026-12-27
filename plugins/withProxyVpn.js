const { withAndroidManifest, withAppBuildGradle, withProjectBuildGradle } = require('@expo/config-plugins');

module.exports = function withProxyVpn(config) {
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const app = manifest.application[0];

    // Les AAR Mihomo contiennent le pont JNI et le noyau Go partagé.
    app.$['android:extractNativeLibs'] = 'true';

    manifest.queries = manifest.queries || [];
    const launcherQuery = {
      intent: [
        {
          action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
          category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
        },
      ],
    };
    if (!manifest.queries.some((q) => JSON.stringify(q) === JSON.stringify(launcherQuery))) {
      manifest.queries.push(launcherQuery);
    }

    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const requiredPerms = [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
      'android.permission.POST_NOTIFICATIONS',
    ];
    for (const perm of requiredPerms) {
      if (!manifest['uses-permission'].some((p) => p.$['android:name'] === perm)) {
        manifest['uses-permission'].push({ $: { 'android:name': perm } });
      }
    }

    app.service = app.service || [];
    const serviceName = '.ProxyVpnService';
    if (!app.service.some((s) => s.$['android:name'] === serviceName)) {
      app.service.push({
        $: {
          'android:name': serviceName,
          'android:permission': 'android.permission.BIND_VPN_SERVICE',
          'android:exported': 'false',
          'android:foregroundServiceType': 'specialUse',
        },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.net.VpnService' } }] }],
        property: [{
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'VPN tunnel to route selected apps through user-configured proxy servers',
          },
        }],
      });
    }

    return config;
  });

  config = withAppBuildGradle(config, (config) => {
    const contents = config.modResults.contents;
    const dependencies = [
      "    implementation fileTree(dir: 'libs', include: ['*.aar'])",
      "    implementation 'androidx.core:core-ktx:1.8.0'",
      "    implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.1'",
      "    implementation 'org.jetbrains.kotlinx:kotlinx-serialization-json:1.3.3'",
    ].join('\n');
    if (!contents.includes("include: ['*.aar']")) {
      const updated = contents.replace(/dependencies\s*\{/, (match) => `${match}\n${dependencies}`);
      if (updated === contents) {
        throw new Error('Unable to add Mihomo dependencies: Gradle dependencies block not found');
      }
      config.modResults.contents = updated;
    }
    return config;
  });

  config = withProjectBuildGradle(config, (config) => {
    const contents = config.modResults.contents;
    if (!contents.includes("ext.kotlinVersion = '2.1.0'")) {
      const updated = contents.replace(/\nallprojects\s*\{/, "\next.kotlinVersion = '2.1.0'\n\nallprojects {");
      if (updated === contents) throw new Error('Unable to align Kotlin version for the Mihomo AAR');
      config.modResults.contents = updated;
    }
    return config;
  });

  return config;
};
