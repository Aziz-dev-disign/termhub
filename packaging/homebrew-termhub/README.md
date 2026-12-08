# homebrew-termhub

Tap Homebrew de [TermHub](https://github.com/Aziz-dev-disign/termhub),
application macOS qui organise des projets et des sessions de terminal
persistantes (tmux).

> Ce dossier est la source du dépôt `Aziz-dev-disign/homebrew-termhub`. Il est
> maintenu dans le dépôt TermHub (`packaging/homebrew-termhub/`) et copié dans
> le dépôt du tap à chaque version (voir `docs/RELEASING.md`). Tant que la
> première version n'est pas publiée, `Casks/termhub.rb` contient des sommes
> de contrôle nulles : `npm run release -- --publish` le régénère.

## Installer

```bash
brew install --cask aziz-dev-disign/termhub/termhub
```

Cette commande ajoute le tap, fait confiance **uniquement** à ce cask
(Homebrew 6 et plus exigent une confiance explicite pour les taps tiers) et
installe tmux s'il est absent. Mac Apple Silicon et Intel, macOS 13 Ventura ou
plus récent.

TermHub n'est pas notarisé par Apple : au premier lancement, macOS le bloque.
Ouvrez **Réglages Système → Confidentialité et sécurité** et cliquez sur
**Ouvrir quand même** (une seule fois). Détails :
[docs/INSTALL.md](https://github.com/Aziz-dev-disign/termhub/blob/main/docs/INSTALL.md).

## Mettre à jour

```bash
brew upgrade --cask termhub
```

Homebrew quitte TermHub pendant la mise à jour : vos sessions tmux continuent
de tourner et sont rattachées au prochain lancement. Chaque version est signée
avec la même identité : Homebrew reporte l'autorisation du premier lancement
sur la nouvelle version, et macOS reconnaît la même application pour les
autorisations d'accès aux dossiers.

## Désinstaller

```bash
brew uninstall --cask termhub          # l'application seulement
brew uninstall --zap --cask termhub    # + les données de TermHub (projets, historique)
```

Les sessions tmux ne sont jamais arrêtées par Homebrew. Pour les arrêter
(destructif : les programmes en cours sont interrompus) :
`tmux -L termhub kill-server`.
