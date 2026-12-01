import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { InstalledAppItem } from '../native/localProxyVpn';

interface Props {
  visible: boolean;
  apps: InstalledAppItem[];
  selectedPackages: string[];
  onChangeSelected: (packages: string[]) => void;
  onClose: () => void;
}

export default function AppSelectorModal({
  visible,
  apps,
  selectedPackages,
  onChangeSelected,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selectedPackages), [selectedPackages]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.packageName.toLowerCase().includes(q)
    );
  }, [apps, query]);

  function togglePackage(pkg: string) {
    const next = new Set(selectedSet);
    if (next.has(pkg)) {
      next.delete(pkg);
    } else {
      next.add(pkg);
    }
    onChangeSelected(Array.from(next));
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.topBar}>
          <Text style={styles.title}>
            Applications ciblées ({selectedPackages.length})
          </Text>
          <TouchableOpacity onPress={onClose}>
            <Text style={styles.doneText}>Fermer</Text>
          </TouchableOpacity>
        </View>

        <TextInput
          style={styles.search}
          placeholder="Rechercher une app ou un package..."
          placeholderTextColor="#6b7280"
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />

        <View style={styles.quickRow}>
          <TouchableOpacity
            style={styles.quickBtn}
            onPress={() => onChangeSelected(apps.map((a) => a.packageName))}
          >
            <Text style={styles.quickBtnText}>Tout sélectionner</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.quickBtn}
            onPress={() => onChangeSelected([])}
          >
            <Text style={styles.quickBtnText}>Tout effacer</Text>
          </TouchableOpacity>
        </View>

        <FlatList
          data={filteredApps}
          keyExtractor={(item) => item.packageName}
          renderItem={({ item }) => {
            const checked = selectedSet.has(item.packageName);
            return (
              <TouchableOpacity
                style={[styles.row, checked && styles.rowActive]}
                onPress={() => togglePackage(item.packageName)}
              >
                <View style={styles.texts}>
                  <Text style={styles.appName}>{item.label}</Text>
                  <Text style={styles.pkgName}>{item.packageName}</Text>
                </View>
                <Text style={styles.check}>{checked ? '☑' : '☐'}</Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#14171f', padding: 16 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: { color: '#16e7fa', fontSize: 16, fontWeight: '700' },
  doneText: { color: '#16fa4c', fontSize: 14, fontWeight: '700' },
  search: {
    backgroundColor: '#1f2430',
    borderWidth: 1,
    borderColor: '#303746',
    borderRadius: 6,
    color: '#fff',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  quickRow: { flexDirection: 'row', gap: 10, marginVertical: 10 },
  quickBtn: {
    flex: 1,
    backgroundColor: '#2b3242',
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: 'center',
  },
  quickBtnText: { color: '#e6edf3', fontSize: 12, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#222836',
  },
  rowActive: { backgroundColor: '#1e2738' },
  texts: { flex: 1, paddingRight: 8 },
  appName: { color: '#fff', fontSize: 13, fontWeight: '600' },
  pkgName: { color: '#8b949e', fontSize: 11, fontFamily: 'monospace' },
  check: { color: '#16fa4c', fontSize: 18 },
});
