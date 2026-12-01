# Proxy Manager VPN (Expo + Codemagic)

Projet React Native / Expo prêt pour compiler un APK Android via `codemagic.yaml`.

## Contenu inclus
- `App.tsx` et `src/screens/ProxyFormScreen.tsx` : formulaire de gestion des proxys (`Actif`, liste multi-lignes `A-` / `B-`, sélection, `Appliquer`, `Suivant ↻`, mode `Apps sélectionnées uniquement` / `Exclure ces apps`).
- `src/utils/proxyParser.ts` : parseur de proxys (`A-` / `B-`, `host:port:user:pass`, `user:pass@host:port`, `socks5://...`).
- `src/components/AppSelectorModal.tsx` : sélecteur des applications installées sur l'appareil.
- `src/native/localProxyVpn.ts` et `plugins/withLocalProxyVpn.js` : module natif Android (`VpnService`, filtrage par package via `addAllowedApplication` / `addDisallowedApplication`, et liste des apps installées).
- `codemagic.yaml` : workflow Android exécutant `npm install`, `npx expo prebuild --platform android --non-interactive` et `./gradlew assembleRelease`.

## Note sur le transfert effectif des paquets vers le proxy distant
Le service `LocalProxyVpnService` établit l'interface `VpnService` et applique le filtrage par application (`addAllowedApplication` / `addDisallowedApplication`). Pour relayer réellement le trafic IP/TCP/UDP du `ParcelFileDescriptor` (`tun`) vers un proxy HTTP/HTTPS/SOCKS5 authentifié distant, il faut brancher un moteur `tun2socks` / relais socket dans `startVpnInterface`.
