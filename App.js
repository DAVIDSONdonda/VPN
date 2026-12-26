import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, NativeModules, SafeAreaView, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { ProxyVpnBridge } = NativeModules;
const STORAGE_KEY = '@proxy_vpn_profiles_v3';

function parseProxyLine(rawLine) {
  if (!rawLine || typeof rawLine !== 'string') return null;
  let line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;
  let type = 'A';
  if (/^B-\s*/i.test(line)) { type = 'B'; line = line.replace(/^B-\s*/i, '').trim(); }
  else if (/^A-\s*/i.test(line)) line = line.replace(/^A-\s*/i, '').trim();
  let scheme = 'http'; let body = line;
  const schemeMatch = body.match(/^(https?|socks5h?|socks4):\/\//i);
  if (schemeMatch) { scheme = schemeMatch[1].toLowerCase(); if (scheme === 'socks5h') scheme = 'socks5'; body = body.slice(schemeMatch[0].length).trim(); }
  let host = ''; let port = NaN; let username = ''; let password = '';
  if (body.includes('@')) {
    const at = body.lastIndexOf('@'); const auth = body.slice(0, at); const hp = body.slice(at + 1); const ca = auth.indexOf(':');
    if (ca >= 0) { username = auth.slice(0, ca).trim(); password = auth.slice(ca + 1).trim(); } else username = auth.trim();
    const ch = hp.lastIndexOf(':'); if (ch >= 0) { host = hp.slice(0, ch).trim(); port = parseInt(hp.slice(ch + 1).trim(), 10); }
  } else {
    const p = body.split(':');
    if (p.length >= 4) { host = p[0].trim(); port = parseInt(p[1].trim(), 10); username = p[2].trim(); password = p.slice(3).join(':').trim(); }
    else if (p.length === 2) { host = p[0].trim(); port = parseInt(p[1].trim(), 10); }
  }
  host = host.replace(/^\[|\]$/g, '');
  return !host || Number.isNaN(port) || port < 1 || port > 65535 ? null : { type, scheme, host, port, username, password, raw: rawLine.trim() };
}

export default function App() {
  const [apps, setApps] = useState([]);
  const [proxyListRaw, setProxyListRaw] = useState('');
  const [assignments, setAssignments] = useState({});
  const [activePackage, setActivePackage] = useState('');
  const [vpnEnabled, setVpnEnabled] = useState(false);
  const [status, setStatus] = useState('Déconnecté');
  const [statusColor, setStatusColor] = useState('#9ba3b0');
  const [loading, setLoading] = useState(false);
  const parsedProxies = useMemo(() => proxyListRaw.split(/\r?\n/).map(parseProxyLine).filter(Boolean), [proxyListRaw]);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY);
        if (saved) { const v = JSON.parse(saved); setProxyListRaw(v.proxyListRaw || ''); setAssignments(v.assignments || {}); setActivePackage(v.activePackage || ''); }
      } catch (e) { console.warn('Lecture configuration:', e); }
      try {
        const list = ProxyVpnBridge?.getInstalledApps ? await ProxyVpnBridge.getInstalledApps() : [];
        setApps(Array.isArray(list) ? list : []);
        if (list.length) setActivePackage((current) => current || list[0].packageName);
      } catch (e) { setStatus(`Impossible de lister les applications : ${e?.message || e}`); setStatusColor('#ff5050'); }
    })();
  }, []);

  async function persist(raw = proxyListRaw, map = assignments, active = activePackage) {
    try { await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ proxyListRaw: raw, assignments: map, activePackage: active })); } catch (e) { console.warn('Écriture configuration:', e); }
  }
  function proxyFor(packageName) { const i = Number(assignments[packageName] || 0); return parsedProxies.length ? parsedProxies[Math.min(Math.max(i, 0), parsedProxies.length - 1)] : null; }

  async function connectSelected() {
    const app = apps.find((x) => x.packageName === activePackage); const proxy = app && proxyFor(app.packageName);
    if (!app) { Alert.alert('Application', 'Sélectionne une application installée.'); return; }
    if (!proxy) { setStatus('Associe d’abord un proxy valide à cette application'); setStatusColor('#ff5050'); return; }
    setLoading(true);
    try {
      const granted = await ProxyVpnBridge.prepareVpn(); if (!granted) throw new Error('Permission VPN refusée');
      await ProxyVpnBridge.startVpn({ type: proxy.type, scheme: proxy.scheme, host: proxy.host, port: proxy.port, username: proxy.username, password: proxy.password, allowedPackage: app.packageName });
      await persist(proxyListRaw, assignments, app.packageName); setVpnEnabled(true); setStatus(`${app.label} → ${proxy.host}:${proxy.port}`); setStatusColor(proxy.type === 'B' ? '#a78bfa' : '#16fa4c');
    } catch (e) { setVpnEnabled(false); setStatus(`Erreur connexion : ${e?.message || e}`); setStatusColor('#ff5050'); }
    finally { setLoading(false); }
  }
  async function toggleVpn(enabled) {
    if (enabled) return connectSelected();
    setLoading(true); try { await ProxyVpnBridge.stopVpn(); setVpnEnabled(false); setStatus('VPN arrêté — connexion directe'); setStatusColor('#9ba3b0'); } catch (e) { setStatus(`Erreur arrêt : ${e?.message || e}`); setStatusColor('#ff5050'); } finally { setLoading(false); }
  }
  async function changeAssignment(packageName) {
    if (!parsedProxies.length) return;
    const next = { ...assignments, [packageName]: (Number(assignments[packageName] || 0) + 1) % parsedProxies.length };
    setAssignments(next); await persist(proxyListRaw, next, activePackage);
  }
  async function updateProxyText(text) { setProxyListRaw(text); await persist(text, assignments, activePackage); }

  return <SafeAreaView style={styles.container}><StatusBar barStyle="light-content" backgroundColor="#14171f" /><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.header}><Text style={styles.title}>Proxy VPN Manager</Text><View style={styles.switchRow}><Text style={styles.switchLabel}>{vpnEnabled ? 'Actif' : 'Inactif'}</Text><Switch value={vpnEnabled} onValueChange={toggleVpn} trackColor={{ false: '#303746', true: '#16fa4c' }} thumbColor="#fff" /></View></View>
    <Text style={styles.notice}>Toutes les applications listées ci-dessous sont installées et lançables. Seule l’application sélectionnée utilise le VPN ; les autres restent en connexion directe.</Text>
    <Text style={styles.label}>Proxies (un par ligne)</Text><TextInput style={styles.textarea} multiline textAlignVertical="top" autoCapitalize="none" autoCorrect={false} placeholder={'A-host:port:user:pass\nB-socks5://user:pass@host:port'} placeholderTextColor="#6b7280" value={proxyListRaw} onChangeText={updateProxyText} />
    <View style={styles.listHeader}><Text style={styles.label}>Applications installées ({apps.length})</Text><TouchableOpacity onPress={async () => { const list = await ProxyVpnBridge.getInstalledApps(); setApps(list); }}><Text style={styles.refresh}>Actualiser</Text></TouchableOpacity></View>
    {apps.length === 0 ? <Text style={styles.empty}>Aucune application lançable détectée.</Text> : apps.map((app) => { const selected = activePackage === app.packageName; const index = Number(assignments[app.packageName] || 0); const proxy = proxyFor(app.packageName); return <View key={app.packageName} style={[styles.appRow, selected && styles.appRowSelected]}><TouchableOpacity style={styles.appInfo} onPress={() => setActivePackage(app.packageName)}><Text style={styles.appName}>{app.label}</Text><Text style={styles.packageName}>{app.packageName}</Text><Text style={styles.selectedText}>{selected ? 'Sélectionnée' : 'Appuyer pour sélectionner'}</Text></TouchableOpacity><TouchableOpacity style={styles.proxyChoice} onPress={() => changeAssignment(app.packageName)}><Text style={styles.proxyChoiceText}>{proxy ? `Proxy ${index + 1}\n${proxy.host}:${proxy.port}` : 'Aucun proxy'}</Text></TouchableOpacity></View>; })}
    <TouchableOpacity style={[styles.button, styles.applyButton]} onPress={connectSelected} disabled={loading}>{loading ? <ActivityIndicator color="#0b130d" /> : <Text style={styles.applyButtonText}>Connecter l’application sélectionnée</Text>}</TouchableOpacity>
    <Text style={[styles.status, { color: statusColor }]}>{status}</Text>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: '#14171f' }, content: { padding: 16 }, header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }, title: { fontSize: 20, fontWeight: '700', color: '#16e7fa' }, switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 }, switchLabel: { fontSize: 13, color: '#9ba3b0' }, notice: { color: '#d7dce5', backgroundColor: '#252b38', padding: 10, borderRadius: 8, fontSize: 12, lineHeight: 18 }, label: { fontSize: 12, color: '#9ba3b0', marginTop: 14, marginBottom: 6 }, listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, refresh: { color: '#16e7fa', fontSize: 12, marginTop: 14 }, textarea: { minHeight: 120, backgroundColor: '#1f2430', borderColor: '#303746', borderWidth: 1, borderRadius: 8, padding: 10, color: '#fff', fontSize: 12, fontFamily: 'monospace' }, appRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1f2430', borderColor: '#303746', borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 8 }, appRowSelected: { borderColor: '#16e7fa', backgroundColor: '#252b38' }, appInfo: { flex: 1 }, appName: { color: '#fff', fontWeight: '700', fontSize: 14 }, packageName: { color: '#8993a5', fontSize: 10, marginTop: 3 }, selectedText: { color: '#16e7fa', fontSize: 10, marginTop: 3 }, proxyChoice: { width: 125, padding: 8, backgroundColor: '#2b3242', borderRadius: 6 }, proxyChoiceText: { color: '#e6edf3', fontSize: 11, textAlign: 'center' }, empty: { color: '#9ba3b0', padding: 14, textAlign: 'center' }, button: { marginTop: 14, paddingVertical: 12, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }, applyButton: { backgroundColor: '#16fa4c' }, applyButtonText: { color: '#0b130d', fontWeight: '700', fontSize: 13 }, status: { marginTop: 14, fontSize: 13, textAlign: 'center', fontWeight: '600' } });
