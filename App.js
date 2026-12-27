import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  NativeModules,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { ProxyVpnBridge } = NativeModules;
const STORAGE_KEY = '@proxy_vpn_profiles_v5';
const LEGACY_STORAGE_KEY = '@proxy_vpn_profiles_v4';

/* ------------------------------------------------------------------ */
/*  Parsing d'une ligne de proxy                                       */
/* ------------------------------------------------------------------ */
function parseProxyLine(rawLine) {
  if (!rawLine || typeof rawLine !== 'string') return null;
  let line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;

  let type = 'A';
  if (/^B-\s*/i.test(line)) {
    type = 'B';
    line = line.replace(/^B-\s*/i, '').trim();
  } else if (/^A-\s*/i.test(line)) {
    line = line.replace(/^A-\s*/i, '').trim();
  }

  let scheme = 'http';
  let body = line;
  const schemeMatch = body.match(/^(https?|socks5h?|socks4):\/\//i);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    if (scheme === 'socks5h') scheme = 'socks5';
    body = body.slice(schemeMatch[0].length).trim();
  }

  let host = '';
  let port = NaN;
  let username = '';
  let password = '';

  if (body.includes('@')) {
    const at = body.lastIndexOf('@');
    const auth = body.slice(0, at);
    const hp = body.slice(at + 1);
    const ca = auth.indexOf(':');
    if (ca >= 0) {
      username = auth.slice(0, ca).trim();
      password = auth.slice(ca + 1).trim();
    } else {
      username = auth.trim();
    }

    const v6 = hp.match(/^\[([^\]]+)\]:(\d+)$/);
    if (v6) {
      host = v6[1];
      port = parseInt(v6[2], 10);
    } else {
      const ch = hp.lastIndexOf(':');
      if (ch >= 0) {
        host = hp.slice(0, ch).trim();
        port = parseInt(hp.slice(ch + 1).trim(), 10);
      }
    }
  } else {
    const v6 = body.match(/^\[([^\]]+)\]:(\d+)(?::([^:]*)(?::(.*))?)?$/);
    if (v6) {
      host = v6[1];
      port = parseInt(v6[2], 10);
      username = v6[3] || '';
      password = v6[4] || '';
    } else {
      const p = body.split(':');
      if (p.length >= 4) {
        host = p[0].trim();
        port = parseInt(p[1].trim(), 10);
        username = p[2].trim();
        password = p.slice(3).join(':').trim();
      } else if (p.length === 2) {
        host = p[0].trim();
        port = parseInt(p[1].trim(), 10);
      }
    }
  }

  host = host.replace(/^\[|\]$/g, '');
  if (!host || Number.isNaN(port) || port < 1 || port > 65535) return null;
  return { type, scheme, host, port, username, password, raw: rawLine.trim() };
}

/* ------------------------------------------------------------------ */
/*  Génération du config sing-box                                      */
/* ------------------------------------------------------------------ */
function makeOutboundTag(pkg, proxy) {
  // Tag stable : package + host + port (évite les collisions si 2 apps partagent le même proxy)
  const safePkg = pkg.replace(/[^a-zA-Z0-9]/g, '_');
  return `out-${safePkg}-${proxy.host.replace(/[^a-zA-Z0-9]/g, '_')}-${proxy.port}`;
}

function buildSingBoxConfig(selectedPackages, assignments, parsedProxies) {
  const outbounds = [];
  const outboundTags = new Set();
  const rules = [];

  for (const pkg of selectedPackages) {
    const idx = Number(assignments[pkg] || 0);
    const proxy = parsedProxies.length
      ? parsedProxies[Math.min(Math.max(idx, 0), parsedProxies.length - 1)]
      : null;
    if (!proxy) continue;

    const tag = makeOutboundTag(pkg, proxy);
    if (!outboundTags.has(tag)) {
      outboundTags.add(tag);
      const base = {
        type: proxy.scheme === 'socks5' ? 'socks' : 'http',
        tag,
        server: proxy.host,
        server_port: proxy.port,
      };
      if (proxy.scheme === 'socks5') base.version = '5';
      if (proxy.username) base.username = proxy.username;
      if (proxy.password) base.password = proxy.password;
      outbounds.push(base);
    }

    rules.push({
      package_name: [pkg],
      outbound: tag,
    });
  }

  if (outbounds.length === 0) {
    return null; // rien à connecter
  }

  outbounds.push({ type: 'direct', tag: 'direct' });

  return {
    log: { level: 'warn', timestamp: true },
    inbounds: [
      {
        type: 'tun',
        tag: 'tun-in',
        interface_name: 'tun0',
        inet4_address: '10.0.0.2/32',
        mtu: 1500,
        auto_route: false,
        strict_route: false,
        stack: 'system',
        sniff: true,
      },
    ],
    outbounds,
    route: {
      rules,
      final: 'direct',
      auto_detect_interface: true,
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Composant principal                                                */
/* ------------------------------------------------------------------ */
export default function App() {
  const [apps, setApps] = useState([]);
  const [proxyListRaw, setProxyListRaw] = useState('');
  const [assignments, setAssignments] = useState({});
  const [selectedPackages, setSelectedPackages] = useState([]);
  const [vpnEnabled, setVpnEnabled] = useState(false);
  const [status, setStatus] = useState('Déconnecté');
  const [statusColor, setStatusColor] = useState('#9ba3b0');
  const [loading, setLoading] = useState(false);
  const persistTimer = useRef(null);

  const parsedProxies = useMemo(
    () => proxyListRaw.split(/\r?\n/).map(parseProxyLine).filter(Boolean),
    [proxyListRaw]
  );

  /* ---------------- Chargement initial ---------------- */
  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY);
        if (saved) {
          const v = JSON.parse(saved);
          setProxyListRaw(v.proxyListRaw || '');
          setAssignments(v.assignments || {});
          setSelectedPackages(Array.isArray(v.selectedPackages) ? v.selectedPackages : []);
        } else {
          // Migration depuis v4
          const legacy = await AsyncStorage.getItem(LEGACY_STORAGE_KEY);
          if (legacy) {
            const v = JSON.parse(legacy);
            setProxyListRaw(v.proxyListRaw || '');
            setAssignments(v.assignments || {});
            setSelectedPackages(Array.isArray(v.selectedPackages) ? v.selectedPackages : []);
          }
        }
      } catch (e) {
        console.warn('Lecture configuration:', e);
      }

      try {
        const list = ProxyVpnBridge?.getInstalledApps
          ? await ProxyVpnBridge.getInstalledApps()
          : [];
        setApps(Array.isArray(list) ? list : []);
      } catch (e) {
        setStatus(`Impossible de lister les applications : ${e?.message || e}`);
        setStatusColor('#ff5050');
      }
    })();
  }, []);

  /* ---------------- Persistance débouncée ---------------- */
  const persist = useCallback(
    (raw = proxyListRaw, map = assignments, selected = selectedPackages) => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(async () => {
        try {
          await AsyncStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              proxyListRaw: raw,
              assignments: map,
              selectedPackages: selected,
            })
          );
        } catch (e) {
          console.warn('Écriture configuration:', e);
        }
      }, 400);
    },
    [proxyListRaw, assignments, selectedPackages]
  );

  /* ---------------- Helpers ---------------- */
  function proxyFor(packageName) {
    const i = Number(assignments[packageName] || 0);
    return parsedProxies.length
      ? parsedProxies[Math.min(Math.max(i, 0), parsedProxies.length - 1)]
      : null;
  }

  function toggleSelection(packageName) {
    setSelectedPackages((prev) => {
      const next = prev.includes(packageName)
        ? prev.filter((p) => p !== packageName)
        : [...prev, packageName];
      persist(proxyListRaw, assignments, next);
      return next;
    });
  }

  function clearSelection() {
    setSelectedPackages([]);
    persist(proxyListRaw, assignments, []);
  }

  function selectAll() {
    const all = apps.map((a) => a.packageName);
    setSelectedPackages(all);
    persist(proxyListRaw, assignments, all);
  }

  /* ---------------- Connexion ---------------- */
  async function connectSelected() {
    if (selectedPackages.length === 0) {
      Alert.alert('Application', 'Sélectionne au moins une application.');
      return;
    }

    // Vérifie que chaque app sélectionnée a un proxy valide
    const missing = selectedPackages.filter((pkg) => !proxyFor(pkg));
    if (missing.length > 0) {
      Alert.alert(
        'Proxy manquant',
        `Ces applications n'ont pas de proxy valide :\n${missing.join('\n')}`
      );
      return;
    }

    const config = buildSingBoxConfig(selectedPackages, assignments, parsedProxies);
    if (!config) {
      setStatus('Aucun proxy valide pour les applications sélectionnées');
      setStatusColor('#ff5050');
      return;
    }

    setLoading(true);
    try {
      const granted = await ProxyVpnBridge.prepareVpn();
      if (!granted) throw new Error('Permission VPN refusée');

      await ProxyVpnBridge.startVpn({
        configJson: JSON.stringify(config),
        allowedPackages: selectedPackages,
      });

      await persist(proxyListRaw, assignments, selectedPackages);
      setVpnEnabled(true);

      // Résumé : chaque app → son proxy
      const summary = selectedPackages
        .map((pkg) => {
          const p = proxyFor(pkg);
          const label = apps.find((a) => a.packageName === pkg)?.label || pkg;
          return `${label} → ${p.host}:${p.port}`;
        })
        .join(' | ');
      setStatus(summary.length > 120 ? `${summary.slice(0, 117)}…` : summary);
      setStatusColor('#16fa4c');
    } catch (e) {
      setVpnEnabled(false);
      setStatus(`Erreur connexion : ${e?.message || e}`);
      setStatusColor('#ff5050');
    } finally {
      setLoading(false);
    }
  }

  async function toggleVpn(enabled) {
    if (enabled) return connectSelected();
    setLoading(true);
    try {
      await ProxyVpnBridge.stopVpn();
      setVpnEnabled(false);
      setStatus('VPN arrêté — connexion directe');
      setStatusColor('#9ba3b0');
    } catch (e) {
      setStatus(`Erreur arrêt : ${e?.message || e}`);
      setStatusColor('#ff5050');
    } finally {
      setLoading(false);
    }
  }

  function changeAssignment(packageName) {
    if (!parsedProxies.length) return;
    const next = {
      ...assignments,
      [packageName]:
        (Number(assignments[packageName] || 0) + 1) % parsedProxies.length,
    };
    setAssignments(next);
    persist(proxyListRaw, next, selectedPackages);
  }

  function updateProxyText(text) {
    setProxyListRaw(text);
    persist(text, assignments, selectedPackages);
  }

  /* ---------------- Rendu ---------------- */
  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#14171f" />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Proxy VPN Manager</Text>
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>
              {vpnEnabled ? 'Actif' : 'Inactif'}
            </Text>
            <Switch
              value={vpnEnabled}
              onValueChange={toggleVpn}
              trackColor={{ false: '#303746', true: '#16fa4c' }}
              thumbColor="#fff"
            />
          </View>
        </View>

        <Text style={styles.notice}>
          Sélectionne une ou plusieurs applications. Chacune utilise le proxy qui
          lui est assigné (bouton « Proxy N ») via un tunnel sing-box unique.
        </Text>

        {/* Proxies */}
        <Text style={styles.label}>Proxies (un par ligne)</Text>
        <TextInput
          style={styles.textarea}
          multiline
          textAlignVertical="top"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={'A-host:port:user:pass\nB-socks5://user:pass@host:port'}
          placeholderTextColor="#6b7280"
          value={proxyListRaw}
          onChangeText={updateProxyText}
        />

        {/* Liste apps */}
        <View style={styles.listHeader}>
          <Text style={styles.label}>
            Applications ({apps.length}) — {selectedPackages.length}{' '}
            sélectionnée(s)
          </Text>
          <View style={styles.headerActions}>
            <TouchableOpacity onPress={selectAll}>
              <Text style={styles.refresh}>Tout</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={clearSelection} style={{ marginLeft: 12 }}>
              <Text style={styles.refresh}>Aucun</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                const list = await ProxyVpnBridge.getInstalledApps();
                setApps(list);
              }}
              style={{ marginLeft: 12 }}
            >
              <Text style={styles.refresh}>Actualiser</Text>
            </TouchableOpacity>
          </View>
        </View>

        {apps.length === 0 ? (
          <Text style={styles.empty}>
            Aucune application lançable détectée.
          </Text>
        ) : (
          apps.map((app) => {
            const selected = selectedPackages.includes(app.packageName);
            const index = Number(assignments[app.packageName] || 0);
            const proxy = proxyFor(app.packageName);
            return (
              <View
                key={app.packageName}
                style={[styles.appRow, selected && styles.appRowSelected]}
              >
                <TouchableOpacity
                  style={styles.appInfo}
                  onPress={() => toggleSelection(app.packageName)}
                >
                  <View style={styles.checkRow}>
                    <View
                      style={[
                        styles.checkbox,
                        selected && styles.checkboxChecked,
                      ]}
                    >
                      {selected && <Text style={styles.checkmark}>✓</Text>}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.appName}>{app.label}</Text>
                      <Text style={styles.packageName}>{app.packageName}</Text>
                      <Text style={styles.selectedText}>
                        {selected
                          ? 'Sélectionnée'
                          : 'Appuyer pour sélectionner'}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.proxyChoice}
                  onPress={() => changeAssignment(app.packageName)}
                >
                  <Text style={styles.proxyChoiceText}>
                    {proxy
                      ? `Proxy ${index + 1}\n${proxy.host}:${proxy.port}`
                      : 'Aucun proxy'}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })
        )}

        {/* Bouton connexion */}
        <TouchableOpacity
          style={[styles.button, styles.applyButton]}
          onPress={connectSelected}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#0b130d" />
          ) : (
            <Text style={styles.applyButtonText}>
              Connecter {selectedPackages.length || ''} application(s)
            </Text>
          )}
        </TouchableOpacity>

        <Text style={[styles.status, { color: statusColor }]}>{status}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

/* ------------------------------------------------------------------ */
/*  Styles                                                             */
/* ------------------------------------------------------------------ */
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#14171f' },
  content: { padding: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: { fontSize: 20, fontWeight: '700', color: '#16e7fa' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  switchLabel: { fontSize: 13, color: '#9ba3b0' },
  notice: {
    color: '#d7dce5',
    backgroundColor: '#252b38',
    padding: 10,
    borderRadius: 8,
    fontSize: 12,
    lineHeight: 18,
  },
  label: { fontSize: 12, color: '#9ba3b0', marginTop: 14, marginBottom: 6 },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', marginTop: 14 },
  refresh: { color: '#16e7fa', fontSize: 12 },
  textarea: {
    minHeight: 120,
    backgroundColor: '#1f2430',
    borderColor: '#303746',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    color: '#fff',
    fontSize: 12,
    fontFamily: 'monospace',
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1f2430',
    borderColor: '#303746',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
  },
  appRowSelected: { borderColor: '#16e7fa', backgroundColor: '#252b38' },
  appInfo: { flex: 1 },
  checkRow: { flexDirection: 'row', alignItems: 'center' },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#4b5563',
    marginRight: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { borderColor: '#16e7fa', backgroundColor: '#16e7fa' },
  checkmark: {
    color: '#0b130d',
    fontWeight: '900',
    fontSize: 14,
    lineHeight: 16,
  },
  appName: { color: '#fff', fontWeight: '700', fontSize: 14 },
  packageName: { color: '#8993a5', fontSize: 10, marginTop: 3 },
  selectedText: { color: '#16e7fa', fontSize: 10, marginTop: 3 },
  proxyChoice: {
    width: 125,
    padding: 8,
    backgroundColor: '#2b3242',
    borderRadius: 6,
  },
  proxyChoiceText: { color: '#e6edf3', fontSize: 11, textAlign: 'center' },
  empty: { color: '#9ba3b0', padding: 14, textAlign: 'center' },
  button: {
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyButton: { backgroundColor: '#16fa4c' },
  applyButtonText: { color: '#0b130d', fontWeight: '700', fontSize: 13 },
  status: {
    marginTop: 14,
    fontSize: 13,
    textAlign: 'center',
    fontWeight: '600',
  },
});
