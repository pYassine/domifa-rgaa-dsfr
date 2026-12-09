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
npm start              # http://127.0.0.1:4310 — le suivi s'enregistre dans data/suivi.json
npm run build          # site statique dans public/ (ce que publie GitLab Pages)
npm run refresh        # retélécharge les rapports Ara puis construit
npm run md             # briefs Markdown pour Claude dans exports/<espace>/ (non versionnés)
npm run analyse        # état en production d'après le code de ../domifa (git + déploiements, nécessite gh)
npm run sync:ultra11y  # recopie l'audit ultra11y depuis ../domifa/docs/audits/a11y-portail-usagers
```

## Publication (GitLab Pages)

`.gitlab-ci.yml` lance `node build.mjs` à chaque push sur `main` et publie `public/`.
La page publiée intègre le suivi de l'équipe (`data/suivi.json`) et le journal de recette au moment du build.
Une modification faite sur la page publiée reste dans le navigateur de la personne : pour la partager, la faire
avec `npm start`, puis committer `data/suivi.json` (et `data/recette-historique.jsonl`).

## Fichiers

| Fichier | Rôle |
|---|---|
| `app/template.html` | Interface (HTML DSFR + JS) — c'est lui qu'on édite |
| `lib/data.mjs` | Fusion des sources, classement automatique des remarques en chantiers |
| `serve.mjs` | Serveur local (127.0.0.1 uniquement) : interface + API `/api/suivi`, `/api/recette`, `/api/refresh`, `/md/` |
| `build.mjs` | Site statique pour GitLab Pages |
| `sources/ara/<id>/` | Import complet d'un rapport Ara (`node lib/ara-import.mjs`) : rapport, CSV, déclaration, captures |
| `sources/ultra11y/` | Copie de l'audit ultra11y de Mon DomiFa (`npm run sync:ultra11y`) |
| `data/suivi.json` | Suivi de l'équipe : statuts des remarques, chantiers non applicables, objectif, priorités |
| `data/recette-historique.jsonl` | Journal des notes de recette (une ligne par décision, jamais réécrit) |
| `data/tickets.json` | Tickets par critère (constats, à faire, acceptation, tests) |
| `data/chantiers-artefact.json` | Chantiers, charges, carte critères → chantiers (plan « Patates RGAA ») |
| `data/estimations.json`, `data/historique/` | État estimé de chaque remarque en production, et archives des analyses |
| `data/inventaire-pages.json` | Routes de l'application et rattachement aux échantillons d'audit (à maintenir à la main) |
| `data/rgaa-criteres.json` | Texte officiel RGAA 4.1.2 (tests et méthodologie des 106 critères) |
| `lib/notion.mjs` | Export des tickets vers Notion (CSV, ZIP ou API ; clé dans `NOTION_TOKEN`, jamais versionnée) |

Le code de DomiFa n'est jamais modifié depuis cet outil : les corrections se font dans le dépôt `domifa`.
