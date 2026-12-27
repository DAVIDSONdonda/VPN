# Notices de licences tierces

Cette application intègre le noyau Mihomo via l'intégration Android officielle de MetaCubeX/ClashMetaForAndroid. L'adaptateur Android et les classes Kotlin/Golang du module `core` sont distribués sous GPL-3.0 ; le texte complet est fourni dans `LICENSES/ClashMetaForAndroid-GPL-3.0.txt` et la racine `LICENSE`.

Le noyau Mihomo est licencié sous MIT ; son texte complet est fourni dans `LICENSES/Mihomo-core-MIT.txt`. Le workflow construit les AAR depuis ClashMetaForAndroid au commit `1ab81ff2d57b75358ce18c8eaa179afbbf6428fc` et le sous-module Mihomo épinglé par ce commit, au lieu de distribuer des binaires précompilés.

Sources amont :
- https://github.com/MetaCubeX/ClashMetaForAndroid
- https://github.com/MetaCubeX/mihomo

Les dépendances transitives intégrées aux binaires conservent leurs propres avis et licences amont. Les AAR sont compilés à partir de leurs sources lors du workflow GitHub Actions.
