const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function withProxyVpn(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const app = manifest.application[0];

    // Permet l'extraction des .so exécutables (sing-box binaire)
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
};
