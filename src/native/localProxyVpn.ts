import { NativeModules, Platform } from 'react-native';
import { ParsedProxy } from '../utils/proxyParser';

export type VpnAppFilterMode = 'allowed' | 'disallowed';

export interface InstalledAppItem {
  packageName: string;
  label: string;
}

export interface VpnStartPayload extends ParsedProxy {
  filterMode: VpnAppFilterMode;
  targetPackages: string[];
}

interface LocalProxyVpnModuleInterface {
  startVpn(config: VpnStartPayload): Promise<{ running: boolean }>;
  stopVpn(): Promise<{ running: boolean }>;
  getStatus(): Promise<{ running: boolean }>;
  getInstalledApps(): Promise<InstalledAppItem[]>;
}

const NativeVpn: LocalProxyVpnModuleInterface | undefined =
  Platform.OS === 'android' ? NativeModules.LocalProxyVpn : undefined;

export async function getInstalledAndroidApps(): Promise<InstalledAppItem[]> {
  if (Platform.OS !== 'android' || !NativeVpn?.getInstalledApps) {
    return [];
  }
  try {
    return await NativeVpn.getInstalledApps();
  } catch {
    return [];
  }
}

export async function applyNativeProxyVpn(
  enabled: boolean,
  proxy: ParsedProxy | null,
  options: { filterMode: VpnAppFilterMode; targetPackages: string[] } = {
    filterMode: 'allowed',
    targetPackages: [],
  }
): Promise<{ ok: boolean; error?: string }> {
  if (Platform.OS !== 'android') {
    return { ok: false, error: 'Service VPN disponible uniquement sur Android' };
  }

  if (!NativeVpn) {
    return {
      ok: false,
      error: 'Module natif LocalProxyVpn non enregistré (build natif requis)',
    };
  }

  try {
    if (!enabled || !proxy) {
      await NativeVpn.stopVpn();
      return { ok: true };
    }
    await NativeVpn.startVpn({
      ...proxy,
      filterMode: options.filterMode,
      targetPackages: options.targetPackages,
    });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur VPN native';
    return { ok: false, error: message };
  }
}
