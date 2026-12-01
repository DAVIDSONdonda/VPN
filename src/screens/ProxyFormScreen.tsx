import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AppSelectorModal from '../components/AppSelectorModal';
import {
  applyNativeProxyVpn,
  getInstalledAndroidApps,
  InstalledAppItem,
  VpnAppFilterMode,
} from '../native/localProxyVpn';
import { ParsedProxy, parseProxyList } from '../utils/proxyParser';

const STORAGE_KEYS = {
  ENABLED: '@proxy_manager:enabled',
  RAW_LIST: '@proxy_manager:raw_list',
  SELECTED_INDEX: '@proxy_manager:selected_index',
  FILTER_MODE: '@proxy_manager:filter_mode',
  TARGET_PACKAGES: '@proxy_manager:target_packages',
};

export default function ProxyFormScreen() {
  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [proxyListRaw, setProxyListRaw] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const [filterMode, setFilterMode] = useState<VpnAppFilterMode>('allowed');
  const [targetPackages, setTargetPackages] = useState<string[]>([]);
  const [installedApps, setInstalledApps] = useState<InstalledAppItem[]>([]);
  const [appModalVisible, setAppModalVisible] = useState(false);
  const [loadingApps, setLoadingApps] = useState(false);

  const [statusText, setStatusText] = useState('');
  const [statusColor, setStatusColor] = useState('#16fa4c');
  const [loading, setLoading] = useState(false);

  const validProxies = useMemo(() => parseProxyList(proxyListRaw), [proxyListRaw]);

  const safeIndex = useMemo(() => {
    if (validProxies.length === 0) return 0;
    return Math.min(Math.max(0, selectedIndex), validProxies.length - 1);
  }, [selectedIndex, validProxies.length]);

  const currentProxy: ParsedProxy | null = validProxies[safeIndex] ?? null;

  useEffect(() => {
    (async () => {
      const [rawEnabled, rawList, rawIdx, rawMode, rawPkgs] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.ENABLED),
        AsyncStorage.getItem(STORAGE_KEYS.RAW_LIST),
        AsyncStorage.getItem(STORAGE_KEYS.SELECTED_INDEX),
        AsyncStorage.getItem(STORAGE_KEYS.FILTER_MODE),
        AsyncStorage.getItem(STORAGE_KEYS.TARGET_PACKAGES),
      ]);

      if (rawEnabled !== null) setProxyEnabled(rawEnabled === 'true');
      if (rawList !== null) setProxyListRaw(rawList);
      if (rawIdx !== null) {
        const parsedIdx = parseInt(rawIdx, 10);
        if (!Number.isNaN(parsedIdx)) setSelectedIndex(parsedIdx);
      }
      if (rawMode === 'allowed' || rawMode === 'disallowed') {
        setFilterMode(rawMode);
      }
      if (rawPkgs) {
        try {
          const parsedPkgs = JSON.parse(rawPkgs);
          if (Array.isArray(parsedPkgs)) setTargetPackages(parsedPkgs);
        } catch {}
      }
    })();
  }, []);

  async function openAppSelector() {
    setLoadingApps(true);
    const list = await getInstalledAndroidApps();
    setInstalledApps(list);
    setLoadingApps(false);
    setAppModalVisible(true);
  }

  async function saveAndApply(
    nextEnabled: boolean,
    nextIndex: number,
    nextMode: VpnAppFilterMode = filterMode,
    nextPkgs: string[] = targetPackages
  ) {
    setLoading(true);
    setDropdownOpen(false);

    const clampedIndex =
      validProxies.length === 0
        ? 0
        : Math.min(Math.max(0, nextIndex), validProxies.length - 1);
    const chosenProxy = validProxies[clampedIndex] ?? null;

    await AsyncStorage.multiSet([
      [STORAGE_KEYS.ENABLED, String(nextEnabled)],
      [STORAGE_KEYS.RAW_LIST, proxyListRaw],
      [STORAGE_KEYS.SELECTED_INDEX, String(clampedIndex)],
      [STORAGE_KEYS.FILTER_MODE, nextMode],
      [STORAGE_KEYS.TARGET_PACKAGES, JSON.stringify(nextPkgs)],
    ]);

    if (!nextEnabled) {
      const res = await applyNativeProxyVpn(false, null, {
        filterMode: nextMode,
        targetPackages: nextPkgs,
      });
      setLoading(false);
      if (res.ok) {
        setStatusColor('#16fa4c');
        setStatusText('Proxy désactivé (IP directe)');
      } else {
        setStatusColor('#ff5050');
        setStatusText(res.error || 'Erreur lors de la désactivation');
      }
      return;
    }

    if (!chosenProxy) {
      await applyNativeProxyVpn(false, null, {
        filterMode: nextMode,
        targetPackages: nextPkgs,
      });
      setLoading(false);
      setStatusColor('#ff5050');
      setStatusText('Aucun proxy valide trouvé');
      return;
    }

    const res = await applyNativeProxyVpn(true, chosenProxy, {
      filterMode: nextMode,
      targetPackages: nextPkgs,
    });
    setLoading(false);

    if (res.ok) {
      setStatusColor('#16fa4c');
      setStatusText(
        `Connecté : ${chosenProxy.label} (${nextPkgs.length} app${
          nextPkgs.length > 1 ? 's' : ''
        } ${nextMode === 'allowed' ? 'ciblée(s)' : 'exclue(s)'})`
      );
    } else {
      setStatusColor('#ff5050');
      setStatusText(res.error || 'Erreur de configuration VPN');
    }
  }

  async function handleNext() {
    const nextIdx =
      validProxies.length > 1 ? (safeIndex + 1) % validProxies.length : safeIndex;
    setSelectedIndex(nextIdx);
    setProxyEnabled(true);
    await saveAndApply(true, nextIdx, filterMode, targetPackages);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Proxy Manager</Text>
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Actif</Text>
          <Switch
            value={proxyEnabled}
            onValueChange={(val) => setProxyEnabled(val)}
            trackColor={{ false: '#303746', true: '#16fa4c' }}
            thumbColor="#ffffff"
          />
        </View>
      </View>

      <Text style={styles.label}>Liste des proxys (1 par ligne — format proxy.txt)</Text>
      <TextInput
        style={styles.textarea}
        multiline
        numberOfLines={5}
        textAlignVertical="top"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={'A-94.46.206.189:6962:user:pass\nB-isp.decodo.com:10001:user:pass\nsocks5://user:pass@host:port'}
        placeholderTextColor="#6b7280"
        value={proxyListRaw}
        onChangeText={(txt) => setProxyListRaw(txt)}
      />

      <Text style={styles.label}>Proxy sélectionné</Text>
      <TouchableOpacity
        style={styles.selectBox}
        onPress={() => {
          if (validProxies.length > 0) setDropdownOpen((prev) => !prev);
        }}
      >
        <Text style={styles.selectText}>
          {currentProxy ? currentProxy.label : 'Aucun proxy valide'}
        </Text>
        <Text style={styles.selectArrow}>{dropdownOpen ? '▲' : '▼'}</Text>
      </TouchableOpacity>

      {dropdownOpen && validProxies.length > 0 && (
        <View style={styles.dropdownMenu}>
          {validProxies.map((item, idx) => (
            <TouchableOpacity
              key={`${item.label}-${idx}`}
              style={[
                styles.dropdownItem,
                idx === safeIndex && styles.dropdownItemActive,
              ]}
              onPress={() => {
                setSelectedIndex(idx);
                setDropdownOpen(false);
              }}
            >
              <Text style={styles.dropdownItemText}>{item.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      <Text style={styles.label}>Mode de filtrage par application</Text>
      <View style={styles.modeRow}>
        <TouchableOpacity
          style={[
            styles.modeBtn,
            filterMode === 'allowed' && styles.modeBtnActive,
          ]}
          onPress={() => setFilterMode('allowed')}
        >
          <Text
            style={[
              styles.modeBtnText,
              filterMode === 'allowed' && styles.modeBtnTextActive,
            ]}
          >
            Apps sélectionnées uniquement
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.modeBtn,
            filterMode === 'disallowed' && styles.modeBtnActive,
          ]}
          onPress={() => setFilterMode('disallowed')}
        >
          <Text
            style={[
              styles.modeBtnText,
              filterMode === 'disallowed' && styles.modeBtnTextActive,
            ]}
          >
            Exclure ces apps
          </Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={styles.appPickerBtn}
        onPress={openAppSelector}
        disabled={loadingApps}
      >
        <Text style={styles.appPickerText}>
          {loadingApps
            ? 'Chargement des applications...'
            : `Choisir les applications (${targetPackages.length} sélectionnée(s))`}
        </Text>
      </TouchableOpacity>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.applyBtn, loading && styles.disabledBtn]}
          disabled={loading}
          onPress={() => saveAndApply(proxyEnabled, safeIndex, filterMode, targetPackages)}
        >
          {loading ? (
            <ActivityIndicator color="#0b130d" />
          ) : (
            <Text style={styles.applyBtnText}>Appliquer</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.nextBtn, loading && styles.disabledBtn]}
          disabled={loading}
          onPress={handleNext}
        >
          <Text style={styles.nextBtnText}>Suivant ↻</Text>
        </TouchableOpacity>
      </View>

      {!!statusText && (
        <Text style={[styles.status, { color: statusColor }]}>{statusText}</Text>
      )}

      <AppSelectorModal
        visible={appModalVisible}
        apps={installedApps}
        selectedPackages={targetPackages}
        onChangeSelected={(pkgs) => setTargetPackages(pkgs)}
        onClose={() => setAppModalVisible(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: '#14171f',
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#16e7fa',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  switchLabel: {
    fontSize: 13,
    color: '#9ba3b0',
  },
  label: {
    fontSize: 12,
    color: '#9ba3b0',
    marginTop: 10,
    marginBottom: 6,
  },
  textarea: {
    minHeight: 115,
    backgroundColor: '#1f2430',
    borderWidth: 1,
    borderColor: '#303746',
    borderRadius: 6,
    color: '#ffffff',
    padding: 10,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1f2430',
    borderWidth: 1,
    borderColor: '#303746',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  selectText: {
    color: '#ffffff',
    fontSize: 12,
    fontFamily: 'monospace',
  },
  selectArrow: {
    color: '#9ba3b0',
    fontSize: 11,
  },
  dropdownMenu: {
    backgroundColor: '#1f2430',
    borderWidth: 1,
    borderColor: '#303746',
    borderRadius: 6,
    marginTop: 4,
    overflow: 'hidden',
  },
  dropdownItem: {
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#282f3d',
  },
  dropdownItemActive: {
    backgroundColor: '#293244',
  },
  dropdownItemText: {
    color: '#e6edf3',
    fontSize: 12,
    fontFamily: 'monospace',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    backgroundColor: '#1f2430',
    borderWidth: 1,
    borderColor: '#303746',
    borderRadius: 6,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#1a2e38',
    borderColor: '#16e7fa',
  },
  modeBtnText: {
    color: '#9ba3b0',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  modeBtnTextActive: {
    color: '#16e7fa',
  },
  appPickerBtn: {
    marginTop: 10,
    backgroundColor: '#1f2430',
    borderWidth: 1,
    borderColor: '#303746',
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  appPickerText: {
    color: '#e6edf3',
    fontSize: 12,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  applyBtn: {
    flex: 1,
    backgroundColor: '#16fa4c',
    borderRadius: 6,
    paddingVertical: 11,
    alignItems: 'center',
  },
  applyBtnText: {
    color: '#0b130d',
    fontWeight: '700',
    fontSize: 13,
  },
  nextBtn: {
    flex: 1,
    backgroundColor: '#2b3242',
    borderRadius: 6,
    paddingVertical: 11,
    alignItems: 'center',
  },
  nextBtnText: {
    color: '#e6edf3',
    fontWeight: '700',
    fontSize: 13,
  },
  disabledBtn: {
    opacity: 0.6,
  },
  status: {
    marginTop: 12,
    fontSize: 12,
    textAlign: 'center',
    fontWeight: '600',
  },
});
