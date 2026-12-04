# المساعد المقتصد — Assistant Frugal

Un assistant intelligent qui répond en français, en arabe et en hassaniya, **sans connexion internet**.
Toutes les réponses viennent d'une base de connaissances embarquée dans l'application et d'un moteur de recherche local qui tolère les fautes de frappe.
L'application pèse environ 116 Ko à télécharger, répond en quelques millisecondes et fonctionne sur un ordinateur ou un téléphone modeste.

> Nuit de l'Info 2026 — Frugal AI Challenge. Sujet national : **[à compléter]**

---

## 1. Le problème

En Mauritanie, une grande partie de la population vit dans des zones où la connexion est faible, coûteuse ou absente (zones rurales, routes du désert, quartiers mal couverts). Les assistants d'IA courants dépendent entièrement du réseau : sans connexion, ils ne répondent plus du tout, et avec une connexion lente chaque question coûte du temps et des données.

Beaucoup d'habitants parlent le **hassaniya** au quotidien, une langue que les outils grand public ne prennent presque jamais en charge.

L'Assistant Frugal répond à ces trois contraintes : **pas de réseau obligatoire, peu de données, et les langues réellement parlées.**

## 2. Comment il fonctionne hors ligne

| Étape | Ce qui se passe |
|---|---|
| **Première visite (en ligne)** | La page est chargée une fois (~116 Ko compressés). Un *service worker* (`public/sw.js`) enregistre la page et tous ses fichiers dans le cache du navigateur. |
| **Visites suivantes, même sans réseau** | Le service worker sert la page depuis le cache. L'application s'ouvre normalement en mode avion. |
| **Question posée** | La recherche se fait entièrement dans le navigateur (`lib/search.ts`) : normalisation du texte (accents, lettres arabes, « ال »), suppression des mots vides, correspondance floue (distance de Levenshtein), score par mots-clés. Aucun appel réseau. |
| **Langue** | Détectée automatiquement : lettres arabes → arabe ; mots hassaniya (شنهو، اشحالك، يكان…) → hassaniya ; sinon → français. Choix manuel possible (Auto / FR / AR / حسانية). |
| **Question inconnue** | L'assistant n'invente rien : il affiche les 3 questions les plus proches et les catégories. |
| **Historique et réglages** | Stockés uniquement dans le `localStorage` de l'appareil. Bouton « Effacer tout l'historique » pour supprimer les données personnelles. |
| **Connexion disponible (optionnel)** | Si la base locale ne trouve rien **et** que l'appareil est en ligne, la question peut être envoyée à DeepSeek via le serveur de l'application. La réponse est clairement étiquetée « Réponse en ligne ». Sans clé API, sans réseau ou en mode économie de données, cette étape est simplement ignorée. |

Chaque réponse affiche sa source : **« Base de données locale »** ou **« Réponse en ligne (DeepSeek) »**.

### Fonctions de frugalité

- **Mode économie de données** : supprime animations, flous, ombres et dégradés, et désactive tout appel en ligne.
- **Tableau de bord Frugalité** (dans le panneau Historique) : taille de l'application, données téléchargées pendant la visite, dernier temps de réponse, état de la connexion, données économisées par rapport à une page web moyenne, nombre de réponses données sans réseau.
- **Aucune image, aucune police téléchargée** : polices du système, icônes en SVG intégré, CSS pur de 14,7 Ko.
- **Mode sombre**, qui suit le réglage de l'appareil.

## 3. Comparaison

| | **Assistant Frugal** | **ChatGPT (web)** |
|---|---|---|
| Taille au premier chargement | ~116 Ko (JavaScript compressé) | plusieurs Mo |
| Données par question | 0 octet (réponse locale) | une requête réseau par question |
| Besoin d'internet | Non, seulement pour la première visite | Oui, en permanence |
| Temps de réponse | 2,7 ms mesuré (recherche locale) | quelques secondes, selon le réseau |
| Hassaniya | Oui | Non pris en charge |
| Données personnelles | Gardées sur l'appareil et sauvegardées dans le compte de l'utilisateur, visibles par lui seul | Envoyées aux serveurs |
| Peut inventer une réponse | Non (réponses de la base uniquement) | Oui |

## 4. Lancer et tester en 3 étapes

Prérequis : [Node.js](https://nodejs.org) 20 ou plus récent.

```bash
# 1. Installer les dépendances
npm install

# 2. Construire et lancer l'application
npm run build
npm start

# 3. Ouvrir http://localhost:3000
```

Le mode hors ligne (service worker) n'est actif qu'avec `npm run build` + `npm start`, pas avec `npm run dev`.

**Optionnel — réponses en ligne :** copier `.env.example` en `.env.local` et y mettre une clé `DEEPSEEK_API_KEY`. La clé reste sur le serveur et n'est jamais envoyée au navigateur.

**Comptes et historique synchronisé (Supabase, obligatoire) :** renseigner `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` et `SUPABASE_DB_URL` dans `.env`, puis créer la table avec `npm run db:migrate` et vérifier l'isolation entre utilisateurs avec `npm run db:verify`. Connexion par lien e-mail, Google ou GitHub. La connexion est demandée une seule fois, en ligne ; la session reste ensuite enregistrée sur l'appareil et l'application fonctionne hors ligne. L'historique est gardé sur l'appareil et synchronisé avec le compte dès que le réseau revient. Les réponses en ligne (DeepSeek) ne sont accessibles qu'aux utilisateurs connectés.

**Modifier la base de connaissances :** `data/knowledge-base.json`. Chaque entrée contient la question, au moins 8 mots-clés (synonymes, fautes courantes, mots arabes et hassaniya) et la réponse dans les trois langues.

## 5. Scénario de démonstration

### Scénario 1 — avec internet
1. Ouvrir l'application et se connecter (Google, GitHub ou lien e-mail). Le badge affiche **« متصل / En ligne »**.
2. Cliquer sur une question fréquente : réponse immédiate, source **« Base de données locale »**.
3. Taper une question avec une faute : `comment suprimer l'historique` → la bonne réponse est trouvée.
4. Taper une question en hassaniya : `شنهو الذكاء الاصطناعي` → la langue est détectée et la réponse est donnée en hassaniya.
5. *(Si une clé est configurée)* Poser une question hors de la base : la réponse arrive avec l'étiquette **« Réponse en ligne (DeepSeek) »**.

### Scénario 2 — sans internet
1. Couper le réseau (mode avion, ou DevTools → Network → Offline).
2. **Recharger la page** : elle s'ouvre normalement, le badge passe à **« غير متصل / Hors ligne »**.
3. Poser des questions en français, en arabe et en hassaniya : les réponses arrivent instantanément.
4. Poser une question inconnue (`prix du pain`) : l'assistant propose les questions proches au lieu d'inventer.
5. Ouvrir le panneau **Historique** : le tableau de bord Frugalité montre « Hors ligne », le temps de réponse en millisecondes et les données économisées. Activer le **mode économie de données**.

## 6. Appareil de test et résultats

| Élément | Valeur |
|---|---|
| Ordinateur | Lenovo ThinkPad (modèle 20FC), Intel Core i5-6300U (2016), 2 cœurs, 8 Go de RAM |
| Système / navigateur | Windows 11 Pro, Microsoft Edge 158 |
| Téléphone | *à compléter après le test sur mobile* |

| Mesure | Résultat |
|---|---|
| JavaScript au premier chargement | 116 Ko (compressé) |
| CSS | 14,7 Ko (non compressé) |
| Taille totale de l'application en cache | ~406 Ko (non compressé) |
| Temps de réponse local | 2,7 ms |
| Rechargement de la page **sans réseau** | Fonctionne (vérifié) |
| Réponses sans réseau en FR / AR / hassaniya | Fonctionne (vérifié) |
| Erreurs dans la console | Aucune |

## Structure du projet

```
app/
  layout.tsx          page racine, thème appliqué avant l'affichage
  page.tsx            page unique
  style.css           tout le design (CSS pur, thème clair et sombre)
  manifest.ts         manifeste PWA (installation sur l'écran d'accueil)
  api/ask/route.ts    proxy optionnel vers DeepSeek (clé côté serveur)
components/
  Chat.tsx            état de l'application, historique, envoi des questions
  Header.tsx          en-tête : langue, thème, historique
  History.tsx         panneau Historique
  Frugality.tsx       tableau de bord Frugalité + mode économie de données
  Messages.tsx        affichage des messages et des suggestions
  Composer.tsx        zone de saisie, dictée vocale
lib/
  search.ts           moteur de recherche local et détection de langue
  i18n.ts             textes de l'interface (FR, AR, hassaniya)
data/
  knowledge-base.json base de connaissances
public/
  sw.js               service worker (mode hors ligne)
```

Technologies : Next.js 15, React 19, TypeScript, CSS pur. Aucune bibliothèque d'interface, aucune image, aucune police externe.
