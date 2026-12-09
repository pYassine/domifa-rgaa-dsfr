# Suivi RGAA — DomiFa et Mon DomiFa

Outil de pilotage de la mise en conformité RGAA 4.1.2 de DomiFa (`packages/frontend`) et de Mon DomiFa
(`packages/portail-usagers`). Page unique au DSFR, Node sans dépendance.

Sources : rapports Ara DomiFa (`pB1YPgPNy5lyZEjhQUOHH`) et Mon DomiFa (`ZX0P55eVBZ2BJweJXBtGO`, Temesis),
audit ultra11y de Mon DomiFa (copie dans `sources/ultra11y/`), plan « Patates RGAA » (chantiers et charges).

## Pages

| Onglet | Pour |
|---|---|
| **Critères** | Les 106 critères en cercles par thématique (à corriger, en cours, à recetter, validé, conforme, non applicable). Un clic : pages non conformes et ticket. Taux à l'audit, estimé, validé, objectif. |
| **Objectif & plan** | Taux visé et chemin le plus court pour l'atteindre, chantier par chantier. Chantiers prioritaires (placés dans les 5 premiers), chantiers complexes signalés, décisions de périmètre (non applicable, plus d'actualité). |
| **Tickets** | Un ticket par critère et par espace : problème, où vérifier, vérifications de recette, remarques de l'audit (avec leur statut), partie code pour les devs. |
| **Suivi des livraisons** | Ce que chaque mise en production a corrigé et l'effet sur le taux. |

## Utilisation

```bash
npm start              # http://127.0.0.1:4310 — le suivi s'enregistre dans data/suivi.json et part vers Grist
npm run grist          # synchronise data/suivi.json avec Grist (deux sens) ; grist:pull / grist:push pour un seul sens
npm run build          # site statique dans public/ (ce que publie GitLab Pages)
npm run refresh        # retélécharge les rapports Ara puis construit
npm run md             # briefs Markdown pour Claude dans exports/<espace>/ (non versionnés)
npm run analyse        # état en production d'après le code de ../domifa-pic (git + mises en prod GitHub puis GitLab : gh et glab)
npm run sync:ultra11y  # recopie l'audit ultra11y depuis ../domifa/docs/audits/a11y-portail-usagers
```

## Suivi partagé : un JSON synchronisé avec Grist

Tout le suivi de l'équipe tient dans `data/suivi.json` : statuts des remarques, état des chantiers, tests et recette
des tickets, journal des notes de recette, objectif, liens Notion. Ce fichier est synchronisé avec un document Grist :

| Table Grist | Contenu |
|---|---|
| `Remarques` | statut et chantier de chaque remarque |
| `Tickets` | à faire et vérifications cochées (JSON) |
| `Recette` | état de recette par ticket |
| `Chantiers` | chantier non applicable / plus d'actualité, par espace (`mon:phone`) |
| `Parametres` | objectif, chantiers épinglés, liens Notion (`obj:domifa` → `80`) |
| `Journal_recette` | notes de recette (on ajoute, on ne modifie pas) |

Les tables sont créées à la première synchronisation. Règle : pour chaque ligne, la version la plus récente
(colonne `Maj`) gagne ; à égalité, Grist gagne, donc une cellule modifiée dans Grist est reprise telle quelle.

Configuration : copier `.env.example` en `.env` (non versionné) et renseigner `GRIST_DOC_ID` et `GRIST_API_KEY`.
`npm start` synchronise au démarrage, quelques secondes après chaque modification, et via le bouton
« Synchroniser maintenant » (Objectif & plan → réglages).

## Publication (GitHub Pages)

Le site est en ligne sur <https://pyassine.github.io/domifa-rgaa-dsfr/>, servi par GitHub Pages depuis la branche
`gh-pages` du dépôt public `pYassine/domifa-rgaa-dsfr` (compte personnel ; l’ancien dépôt `SocialGouv/domifa-rgaa-dsfr`
a été verrouillé par l’organisation en décembre 2026). Le site est construit sur le poste, pas par GitHub Actions. Pour publier : commiter, puis `npm run publier` (ou
`./publier-github.sh --grist` pour relire Grist avant de construire). Le script pousse un instantané de `HEAD` sur `main`
et le site construit sur `gh-pages`, sans l’historique ni les emails du dépôt GitLab.
Le dépôt étant public, ne rien y versionner de personnel : `lib/ara-import.mjs` retire l’email des auditrices, et une
capture Ara qui montre un compte réel doit être masquée avant publication. La page porte une balise `noindex`.

## Publication (GitLab Pages)

`.gitlab-ci.yml` lance `node build.mjs` à chaque push sur `main` et publie `public/` : `index.html` (l'interface, sans
données), `data.json` (audits, tickets) et `suivi.json`. La page affiche un écran de chargement le temps de lire les
deux JSON. Si les variables CI `GRIST_DOC_ID` et `GRIST_API_KEY` (masquée) sont définies, la CI relit d'abord Grist :
la page publiée montre l'état de Grist au moment du déploiement. Une modification faite sur la page publiée reste
dans le navigateur de la personne : la faire dans Grist (ou avec `npm start`) pour la partager.

## Fichiers

| Fichier | Rôle |
|---|---|
| `app/template.html` | Interface (HTML DSFR + JS) — c'est lui qu'on édite |
| `lib/data.mjs` | Fusion des sources, classement automatique des remarques en chantiers |
| `serve.mjs` | Serveur local (127.0.0.1 uniquement) : interface, `/data.json` + API `/api/suivi`, `/api/recette`, `/api/grist`, `/api/refresh`, `/md/` |
| `build.mjs` | Site statique pour GitLab Pages |
| `sources/ara/<id>/` | Import complet d'un rapport Ara (`node lib/ara-import.mjs`) : rapport, CSV, déclaration, captures |
| `sources/ultra11y/` | Copie de l'audit ultra11y de Mon DomiFa (`npm run sync:ultra11y`) |
| `data/suivi.json` | Tout le suivi de l'équipe, journal de recette compris, synchronisé avec Grist |
| `lib/suivi.mjs` | Lecture / écriture de `data/suivi.json` (format décrit en tête du fichier) |
| `lib/grist.mjs` | Synchronisation avec Grist (`npm run grist`, `grist:pull`, `grist:push`) |
| `data/tickets.json` | Tickets par critère (constats, à faire, acceptation, tests) |
| `data/chantiers-artefact.json` | Chantiers, charges, carte critères → chantiers (plan « Patates RGAA ») |
| `data/estimations.json`, `data/historique/` | État estimé de chaque remarque en production, et archives des analyses |
| `data/inventaire-pages.json` | Routes de l'application et rattachement aux échantillons d'audit (à maintenir à la main) |
| `data/rgaa-criteres.json` | Texte officiel RGAA 4.1.2 (tests et méthodologie des 106 critères) |
| `lib/notion.mjs` | Export des tickets vers Notion (CSV, ZIP ou API ; clé dans `NOTION_TOKEN`, jamais versionnée) |

Le code de DomiFa n'est jamais modifié depuis cet outil : les corrections se font dans le dépôt `domifa` (GitLab, cloné dans `../domifa-pic` ; `DOMIFA_DIR` pour un autre emplacement).
