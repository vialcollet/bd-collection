# Ma collection BD

Site statique présentant une collection [bdovore](https://www.bdovore.com) : albums à compléter, wishlist, séries et albums.

## Mettre à jour

1. Une seule fois : copier `.env.example` en `.env` et y mettre ses identifiants bdovore (sinon ils sont demandés). `.env` est exclu du dépôt.
2. `node sync.mjs` (Node 22 ou plus) régénère `docs/data.js`.
3. `git add docs/data.js && git commit -m "Mise à jour de la collection" && git push` met le site en ligne.

Seules les données publiques des albums sont exportées : ni prix d'achat, ni prêts, ni commentaires.
API non officielle, d'après l'[app mobile bdovore](https://github.com/jpouderoux/bdovore).
