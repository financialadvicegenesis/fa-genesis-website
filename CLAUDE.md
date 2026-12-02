# FA GENESIS — Règles critiques pour tout changement de code

Ce fichier documente des pièges déjà rencontrés dans ce projet. Avant de toucher aux zones
listées ci-dessous, relire la règle correspondante — elle existe parce que le bug s'est déjà
produit une fois (parfois plusieurs).

## Notifications push : `notifyUser()` uniquement pour un client/partenaire

`sendPushToUser(email, payload)` et `sendPushToRole(role, payload)` (server.js) envoient du
**Web Push uniquement** (navigateur/PWA) et n'ont **aucun lien avec Firebase/FCM** — un client ou
un partenaire utilisant l'application Android/iOS native ne recevra donc **rien du tout** sur son
téléphone si on les appelle directement, même avec un token FCM valide enregistré.

Pour notifier un **client** ou un **partenaire**, toujours passer par :

```js
notifyUser(email, role, type, title, body, link);
```

Elle persiste la notification (historique/cloche) ET déclenche Web Push + FCM en un seul appel.

`sendPushToUser`/`sendPushToRole` ne doivent être appelées directement que :
- pour le rôle `'admin'` (espace web uniquement — `sendFcmToRole` exclut ce rôle exprès, l'équipe
  n'utilise pas l'app native) ;
- pour un cas où l'absence de notification native est un choix assumé et documenté en commentaire
  sur place.

**Historique** : trouvé et corrigé le 2026-09-21 sur `/api/admin/support/:id/reply` (réponse du
support jamais notifiée sur Android), le statut des réservations coworking, et le chat "COM VISA".
Avant tout nouvel appel à `sendPushToUser`/`sendPushToRole`, vérifier si `notifyUser()` ne devrait
pas être utilisée à la place.

### Pas de notification inutile (ménage du 2026-11-05)

Avant d'ajouter un `notifyUser()`, vérifier que la personne a quelque chose à apprendre ou à faire :
- **Jamais pour une action qu'elle vient de faire elle-même** dans l'app (boost activé, retrait
  demandé…) : la réponse de l'API + le toast suffisent. Le retrait renvoie `sent` + un message exact.
- **Une seule notification par événement.** Si un même événement touche plusieurs choses (gains
  crédités + prestation validée, récompense de parrainage + mission + classement), on fait UN
  message. `processDispatchPayout(d, stage, { silent: true })` quand l'appelant annonce lui-même les
  gains (validate-delivery, libération à 7 jours). Une notif pour le client à l'acompte d'une
  prestation (`payment_success`), pas aussi « Paiement confirmé ».
- **Vagues** (plusieurs livrables publiés à la suite) : `_mergeIntoRecentNotif()` met à jour la
  notification non lue au lieu d'en créer une nouvelle — un seul push.
- **Rien d'invérifiable** (« votre prestataire travaille toujours… ») et **aucune relance
  marketing** hors du circuit d'offres opt-in (« Palier en vue », alerte nouveau prestataire :
  supprimées). Pas de bandeau qui explique le mécanisme des notifications.
- Niveau client : annoncé seulement quand il monte.
- **Annonces GENESIS** (nouvelle fonctionnalité, événement à places limitées, et leur envoi
  différé de 24 h) : `notifyAnnouncement()` — tout le monde la voit dans l'app, mais le push ne part
  qu'avec « Nouveautés et promos » accepté (`offers_push === true`), dans les plafonds et le journal
  des notifications d'offres (kind `annonce`). `notifyUser(..., { push: false })` = liste seulement.
- **Réponse de FA GENESIS depuis la messagerie admin** (`/api/admin/inbox/reply`) : notifie le client
  (`message-admin`, lien `#open-messages-admin`). Côté app, la conversation « FA GENESIS » apparaît
  dans la liste Messages (clé `__admin__`, lue via `/api/messages/conversation/read`) et compte dans
  le badge — avant, le client ne voyait jamais la réponse.

## AOS (Animate on Scroll) peut cacher tout le contenu

Le CSS d'AOS met `opacity: 0` sur tout élément `data-aos`. Si `AOS.js`/`AOS.init()` échoue à
charger, le contenu reste invisible. Ne jamais utiliser AOS sur une page fonctionnelle (dashboard,
formulaire) — uniquement sur les pages marketing/vitrine.

## Un seul routeur de liens de notification : `_handleNotifHash()`

Toute nouvelle destination de notification (nouveau format de `link` passé à `notifyUser()`) doit
être ajoutée **uniquement** dans `_handleNotifHash(hash)` (app.html). C'est le seul routeur —
`openNotifItem()` (clic dans le panneau cloche) et le tap sur une notification système/push
délèguent tous les deux à cette même fonction. Ne jamais réintroduire de logique de routage
directement dans `openNotifItem()` : un second routeur qui se désynchronise du premier a déjà
provoqué un bug réel (2026-09-21, commit 403bdf2) où la plupart des clics sur une notification
dans la cloche ne redirigeaient nulle part, faute d'écouteur `hashchange` derrière le
`window.location.href` utilisé en repli.

## `persistToCloud()` : toute nouvelle collection doit être ajoutée à la liste de sauvegarde

Toute nouvelle donnée persistée via `persistToCloud('nom-collection', data)` doit avoir son nom
exact ajouté à `COLLECTIONS` dans `server/persistent-store.js`, **dans le même commit**. Une
collection oubliée ici est invisible à la restauration MongoDB après un déploiement — bug déjà
rencontré plusieurs fois (wallets, partner_requests, chat, etc.), avec une perte de données réelle
à chaque fois.

## Modifier `mobile-bridge.js` sans changer `?v=` dans `app.html` = correctif invisible

`app.html` charge `mobile-bridge.js` via `<script src="mobile-bridge.js?v=DATE" defer>`. Comme
`ios/`/`android/` sont régénérés à chaque build mais que `mobile-bridge.js` est servi en direct
depuis le serveur (comme `app.html`), toute édition de ce fichier doit s'accompagner d'un bump du
paramètre `?v=` dans `app.html` **dans le même commit** — sinon le cache HTTP (téléphone/CDN
GitHub Pages) continue de servir l'ancienne version indéfiniment, malgré des pushs répétés. Bug
réel le 2026-09-30 : 3 commits successifs sur `mobile-bridge.js` (pont Firebase iOS, retry
getToken, instrumentation diagnostique) n'ont eu strictement aucun effet observable pendant des
heures, jusqu'à ce que ce bump manquant soit identifié comme cause racine.

## Même règle pour TOUTE image/asset remplacé plusieurs fois (pas que `mobile-bridge.js`)

Bug réel le 2026-10-13 : l'avatar de Jérémie (`assets/images/jeremie-avatar.png`) a été remplacé
3 fois de suite sans jamais changer son URL — un prestataire a continué à voir l'ancienne icône/
l'ancien bug de clignement bien après le push et la confirmation que le fichier était à jour côté
serveur, simplement parce que son téléphone avait déjà l'ancienne image en cache HTTP. Dès qu'un
fichier binaire (image, police...) référencé par une URL fixe est modifié, ajouter/bumper un
`?v=DATE` sur CETTE URL précise, dans le même commit — sinon aucune confirmation serveur ne reflète
ce que l'appareil affiche réellement.

## Ne jamais appeler `location.reload()` sur `controllerchange` du Service Worker

Bug réel le 2026-10-16 : `pwa-init.js` rechargeait automatiquement la page dès qu'un nouveau
Service Worker prenait le contrôle (`navigator.serviceWorker.addEventListener('controllerchange',
() => location.reload())`). Comme `sw.js` utilise `skipWaiting()` + `clients.claim()`, CHAQUE
activation d'un SW (y compris sa toute première, pas seulement une mise à jour) prend
immédiatement le contrôle de toute page déjà ouverte et déclenche ce reload — sur un projet qui
déploie aussi souvent que celui-ci, ça veut dire qu'un visiteur peut se faire recharger sa page
en pleine interaction (formulaire, sélecteur de langue...) à peu près n'importe quand. Confirmé
par test réel : `login.html` se rechargeait seul ~2-3s après son chargement, sans aucune action
utilisateur. Le SW reste actif et sert les ressources à jour sans ce reload forcé — le JS déjà en
mémoire continue simplement de tourner jusqu'à la prochaine navigation naturelle. Ne jamais
réintroduire ce pattern sans un garde-fou explicite (ex: ignorer le tout premier événement, ou ne
reload que si aucune interaction n'est en cours).

## Ce dépôt GitHub est PUBLIC — aucun identifiant, mot de passe ou clé dans le code

Incident réel le 2026-10-27 : l'e-mail et le mot de passe admin étaient écrits en clair dans
`server/server.js` (connexion admin via `/api/partner/auth/login`, et mot de passe de secours de
`ADMIN_ACCOUNTS` pour `admin.html`), lisibles par n'importe qui sur GitHub. Retirés ; les accès
admin passent uniquement par les variables d'environnement Render (`ADMIN_PARTNER_EMAIL` /
`ADMIN_PARTNER_PASSWORD` pour l'admin dans l'app, `ADMIN_PASSWORD` pour `admin.html`). Jamais de
valeur de repli écrite en dur (`process.env.X || 'motdepasse'`) : sans la variable, l'accès doit
être refusé, pas retomber sur un secret public. L'ancien mot de passe reste dans l'historique git
et ne doit plus jamais être réutilisé.

## Build local de l'AAB Android signé pour Google Play Console

Le keystore de production et ses identifiants ne sont PAS dans ce repo (`android/` est
entièrement gitignored) : ils vivent dans `GENESIS - Google Play package/` (dossier sibling de
`fa-genesis-landing/`, un niveau au-dessus), avec `signing.keystore` + `signing-key-info.txt`
(mot de passe magasin/clé, alias `genesis-key`) et l'archive de tous les `.aab` déjà livrés
depuis versioncode11. Avant de rebuild :
1. Bumper `versionCode`/`versionName` dans `android/app/build.gradle` (Play Console exige un
   versionCode strictement croissant à chaque upload).
2. Charger les 4 variables d'environnement (`RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`,
   `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD`) depuis `signing-key-info.txt` — ne jamais taper
   le mot de passe en clair dans une commande (bloqué par le classificateur de sécurité de toute
   façon), le lire par script (`grep`/`sed`) dans le même appel shell qui lance `./gradlew`
   (l'état d'environnement ne survit pas entre deux appels shell séparés).
3. `cd android && ./gradlew bundleRelease` → `android/app/build/outputs/bundle/release/app-release.aab`.

Piège vécu le 2026-10-22 : `./gradlew bundleRelease` échouait avec "Cannot mutate the
dependencies of configuration ':app:releaseCompileClasspath' after the configuration was
resolved" — l'AGP pinné (`com.android.tools.build:gradle:8.2.1` dans `android/build.gradle`)
n'est pas compatible avec Gradle 9.7.1, pourtant devenu la valeur de
`android/gradle/wrapper/gradle-wrapper.properties` (très probablement réécrit par un `npx cap
sync android` après une mise à jour npm de `@capacitor/android`/`@capacitor/cli` — ce fichier
n'est pas versionné, rien dans git n'aurait montré ce changement). Remettre
`distributionUrl=...gradle-8.2.1-all.zip` (déjà en cache local, aucun téléchargement) a
immédiatement résolu le problème — ignorer le message d'erreur qui pointe vers google-services,
ce n'est pas la vraie cause malgré les apparences.

## App native hors-ligne : app.html doit s'ouvrir même sans réseau (données mobiles + wifi off)

Bug réel le 2026-10-22 : données mobiles ET wifi désactivés, l'app Android/iOS restait bloquée
indéfiniment sur l'écran de démarrage natif, contrairement à Facebook/Instagram qui s'ouvrent
hors-ligne (juste sans données à jour). Trois faits à connaître ENSEMBLE avant de retoucher ce
mécanisme, sinon le correctif de l'un casse l'autre :

1. **Le Service Worker est désactivé en natif, par choix assumé** (`pwa-init.js`, `_isNative`) —
   incident écran noir déjà vécu sur un appareil réel. `sw.js` ne protège donc QUE le web/PWA, jamais
   l'app native. Ne jamais compter sur `sw.js` pour un correctif natif.
2. **app.html ajoute un paramètre `_cb=<timestamp>` unique à chaque lancement natif** (voir le
   script en tête de `app.html`) pour forcer un cache-miss garanti sur GitHub Pages/Fastly et éviter
   qu'un correctif mette jusqu'à 10 min à atteindre un téléphone. Ce `_cb=` est TOUJOURS une URL
   jamais vue — donc incompatible par nature avec un repli cache natif si on ne le neutralise pas :
   repli cache + `_cb=` actif = l'app retente une URL qui n'a jamais pu être mise en cache, et reste
   bloquée quand même. Le garde-fou : ce script ne redirige vers `_cb=` que si `navigator.onLine !==
   false` — hors-ligne, il garde la page telle que resservie par le cache natif, sans re-rediriger.
3. **Le vrai repli hors-ligne passe par le cache HTTP natif de la WebView elle-même**, pas par un
   mécanisme JS : `MainActivity.setupOfflineCacheFallback()` (Android, sous-classe
   `BridgeWebViewClient`, `LOAD_CACHE_ONLY`) et l'étape `codemagic.yaml` "Add offline launch fallback"
   (iOS). Côté iOS, `CAPBridgeViewController` n'est PAS lui-même le `WKNavigationDelegate` — il
   délègue à un objet interne (`WebViewDelegationHandler`, voir `node_modules/@capacitor/ios`)
   instancié dans une méthode `final`, sans aucun point d'extension officiel (première tentative de
   sous-classer `CAPBridgeViewController` : échec de compilation, "method does not override any
   method from its superclass"). La vraie approche : réassigner `webView.navigationDelegate` (depuis
   `applicationDidBecomeActive`) à un wrapper `NSObject` qui n'intercepte que
   `didFailProvisionalNavigation` et transfère tout le reste (`NSObject.forwardingTarget`) au vrai
   `WebViewDelegationHandler` de Capacitor (`bridge.webViewDelegationHandler`, exposé public).
4. **`WebView.loadUrl()` est ASYNCHRONE côté Android — un piège vécu en vrai** (2026-10-23, signalé
   par un prestataire sur la 2.5.9 : le correctif ne marchait PAS malgré un code qui semblait correct
   à la lecture et qui COMPILAIT sans erreur). `settings.setCacheMode(LOAD_CACHE_ONLY);
   view.loadUrl(url); settings.setCacheMode(LOAD_DEFAULT);` annule la contrainte "cache uniquement"
   AVANT qu'elle n'ait eu la moindre chance de s'appliquer, puisque `loadUrl()` ne fait que poster la
   navigation et revient immédiatement — la requête réelle démarre plus tard, après le reset. Le mode
   cache doit rester sur `LOAD_CACHE_ONLY` jusqu'à `onPageFinished` (succès) ou le prochain
   `onReceivedError` (échec), jamais remis à `LOAD_DEFAULT` entre les deux. Un bug de ce type est
   invisible à la simple lecture du code — seul un test réel hors-ligne sur un vrai appareil l'a
   révélé ; toujours redemander une confirmation terrain après un correctif de ce genre plutôt que de
   le déclarer résolu sur la seule base d'une compilation réussie.

Conséquence pratique : un changement natif Android nécessite un nouveau build+publish local
(`android/` gitignored, jamais poussé) ; un changement iOS nécessite un nouveau build Codemagic
(`ios/` régénéré à chaque build, jamais local) — aucun des deux n'est un simple push `app.html`.

## iOS : signature du pont push notifications Firebase

Contrairement à Android (jeton FCM direct via `@capacitor/push-notifications`), iOS nécessite
`@capacitor-firebase/messaging` (jeton APNs → FCM). Trois pièces natives sont obligatoires et
**aucune n'est générée automatiquement** par Capacitor ni par ce plugin — toutes régénérées à
chaque build (`ios/` gitignored), donc injectées via des étapes `codemagic.yaml` :
1. `GoogleService-Info.plist` enregistré dans `project.pbxproj` (pas juste copié sur le disque —
   Xcode ne l'inclut pas dans le bundle sinon, et `FirebaseApp.configure()` plante au lancement).
2. 3 méthodes ajoutées à `AppDelegate.swift` (`didRegisterForRemoteNotificationsWithDeviceToken`
   etc.) pour transmettre l'enregistrement APNs au SDK Firebase.
3. `App.entitlements` avec `aps-environment: production` (TestFlight utilise l'environnement
   APNs **production**, pas sandbox) référencé via `CODE_SIGN_ENTITLEMENTS`. Sans lui,
   `getToken()` échoue en boucle avec "No APNS token specified" — aucune erreur ailleurs, symptôme
   identique à un simple problème de timing, à ne pas confondre avec lui.

Voir `project_ios_push_notifications_firebase_bridge.md` pour l'historique complet du diagnostic.

## AppI18n ne traduit QUE du texte statique — contenu dynamique (base de données) = mécanisme séparé

Le dictionnaire `app-i18n-<lang>.js` fait un **match exact** sur des chaînes françaises connues au
moment de la traduction manuelle. Tout texte rédigé après coup par un admin (actualités, avis,
descriptions de profil...) et stocké en base ne peut **jamais** matcher une clé du dictionnaire —
il reste silencieusement en français quelle que soit la langue choisie, sans erreur visible.

Pour ce cas (voir `/api/actualites` et `_translateActualite()` dans `server.js`), le bon pattern est
une traduction à la demande via l'API Anthropic (`claude-haiku-4-5`, même pattern que
`/api/admin/linkedin/generate-message`), mise en cache dans un champ `translations[lang]` sur
l'enregistrement et persistée (`saveActualites()`/`persistToCloud`) — traduit une seule fois par
texte/langue, pas à chaque visite. **Piège associé** : toute route d'édition de ce contenu doit
invalider (`translations = {}`) le cache si le texte source français change, sinon les traductions
affichées restent désynchronisées du français indéfiniment.

## Anti-liens externes dans les profils prestataires : `server/link-guard.js` est partagé app + serveur

Un seul fichier décide de ce qui est un lien de redirection / une coordonnée dans les textes
PUBLICS des prestataires (bio, prestations, légendes du portfolio, promotions) : `server/link-guard.js`,
chargé par `server.js` (`require('./link-guard')`) ET par `app.html` (`<script src="server/link-guard.js?v=...">`).
- Le modifier = bumper son `?v=` dans `app.html` (sinon l'app garde l'ancienne règle, voir plus haut).
- ES5 sans lookbehind : les WebView iOS < 16.4 plantent sur toute la page sinon.
- Ne PAS le confondre avec `CONTOURNEMENT_PATTERNS` (messagerie) : ici les simples mots
  « Instagram », « YouTube » sont autorisés, seuls les vrais liens/comptes/coordonnées sont bloqués.
- Règle des anciens contenus : un texte identique à celui déjà en base est accepté (sinon le
  prestataire ne peut plus rien enregistrer) ; il est masqué aux clients via `publicText()` et les
  liens de portfolio (`type:'video'`) via `isPortfolioExternalLink()`. Toute NOUVELLE route qui
  renvoie bio/prestations/portfolio/promotions à un client doit passer par ces deux helpers. Audit :
  `GET /api/admin/external-links-audit` (admin.html › Modération). Tests de référence dans le
  commit qui a introduit ce fichier.

## Modération des images prestataires : `server/image-moderation.js` (OCR local, fail-closed)

Photos de portfolio (`type:'photo'`) et photo de prestation (`service.image`) sont analysées sur
NOTRE serveur (tesseract.js + modèles `server/tessdata/` embarqués, jsQR, sharp) — aucun service
tiers. Verdicts : `blocked` (refus 400 `image_blocked`), `review` → stocké `moderation.status:'pending'`
(ou `service.image_moderation`), `approved`.
- Toute route qui renvoie un portfolio ou une photo de prestation à un CLIENT doit filtrer avec
  `imageIsPublic()` (une image `pending`/`rejected` ne doit jamais sortir). Absence de champ
  `moderation` = ancienne image d'avant la modération = publique.
- Le statut n'est JAMAIS lu depuis la requête : recopié du serveur si l'image est inchangée,
  recalculé sinon. `/api/partner/media/check` n'est qu'un confort UX (cache du verdict).
- Fail-closed : OCR en erreur/indisponible → `pending`, jamais `approved`. Coupe-circuit d'urgence
  (mémoire Render saturée) : variable `IMAGE_MODERATION_DISABLED=1` → plus d'analyse.
- File humaine : `GET /api/admin/image-moderation` + `POST .../decide` (admin.html › Modération).
- Les vidéos (`video_upload`) ne sont PAS analysées (pas d'ffmpeg sur le serveur).

## Sécurité serveur (audit du 2026-10-30) — ne pas défaire

- **Aucun secret dans le code** (dépôt public) : `JWT_SECRET` doit être défini sur Render. Sans
  lui, secret aléatoire par démarrage. Tout jeton signé avec l'ancien secret public
  `'fa-genesis-secret-key'` est refusé, même enregistré sur le compte (`_storedTokenAllowed`).
- **Anti-injection à l'entrée** : middleware `sanitizeBody` juste après `express.json` — tout texte
  saisi par un client/prestataire perd `< > \` et voit `" '` remplacés par `” ’`. Une nouvelle
  route qui a besoin du texte brut (mot de passe, fichier, identifiant…) doit avoir une clé
  couverte par `_SANITIZE_SKIP_KEYS`, sinon sa valeur sera modifiée.
- **Connexions limitées** (8 échecs / e-mail, 30 / IP, 15 min) : `_AUTH_LIMITED_PATHS`.
- **Ne jamais renvoyer `client_email` / téléphone du client à un prestataire** avant paiement.

## Métiers multiples d'un prestataire : UN compte, jamais un compte par métier
- `partner_type` = métier principal (inchangé, fixé à l'inscription). `secondary_types` = 2 métiers
  secondaires max (pas `coworking`), modifiables dans Profil → « Mes métiers ».
- Secondaire `other` = « Autre métier » écrit par le prestataire dans `secondary_type_other`
  (2–40 car., contrôlé comme la bio par `rejectExternalLink`). Sans texte, `cleanSecondaryTypes(list,
  primary, otherText)` l'écarte ; impossible si le principal est déjà `other`. Libellés :
  `partnerTypeLabelFor` (serveur) / `partnerTypeLabelOf` (app) — jamais `PARTNER_TYPE_LABELS['other']`.
  Pour l'instant proposé seulement dans « Mes métiers » (pas à l'inscription).
- Chaque prestation a `category` (un des métiers du prestataire, sinon métier principal —
  `serviceCategoryOf`). Retirer un métier ramène ses prestations au métier principal.
- Filtrer une catégorie de l'annuaire avec `partnerListedInType(p, cat)`, JAMAIS
  `p.partner_type === cat` : métier principal toujours listé, secondaire seulement avec au moins une
  prestation active dans ce métier (anti « je coche tout »).
- `partnerDirectoryShape(p, promos, category)` renvoie `partner_types`, `matched_type` (libellé de
  la carte côté app via `partnerTypeLabel`) et le prix « à partir de » du métier parcouru.
- Les usages internes de `partner_type` (dispatch/kickoff, densité par catégorie, pairs) restent sur
  le métier principal, volontairement.
- Saisie des métiers secondaires : inscription app (`_ptnrRegSecondary`) ET site
  (`partner-register.html`, `selectedSecondaryTypes`), Profil → « Mes métiers », admin (fiche
  prestataire → « Métiers », PUT `/api/admin/partners/:id` avec `partner_type`/`secondary_types`).
  Toujours passer par `cleanSecondaryTypes` côté serveur.

## Messagerie client ↔ prestataire : texte seulement, photos via un appel séparé
- Aucune pièce jointe entre client et prestataire (`PEER_ATTACHMENTS_MESSAGE`, refus 400
  `attachments_not_allowed` dans `POST /api/messages` vers un prestataire et
  `POST /api/partner/inbox/reply`) : un PDF/une image contourne le filtre anti-coordonnées. Les
  fichiers de travail passent par les livrables. Ne pas remettre de trombone dans ces conversations.
- Photos des interlocuteurs : `POST /api/messages/avatars` (client) et
  `POST /api/partner/inbox/avatars` (prestataire), limités aux personnes avec qui l'appelant a
  échangé. Côté app : `_msgAvatarSlot` / `_msgLoadAvatars` (cache par email). Ne JAMAIS mettre les
  photos dans `GET /api/messages` ou `/api/partner/inbox` (pollés en continu, photos en data URI).

## Étudiants : tarifs réservés aux étudiants VÉRIFIÉS + justificatifs persistés
- `studentPriceBlocked(service, user)` : un compte `etudiant` dont `student_status !== 'verified'`
  voit les offres étudiants mais ne peut pas les commander (`/api/partner-requests` et
  `/api/orders/create` → 403 `student_not_verified`). Promotions ouvertes à tous. Tout nouveau
  chemin de commande doit appeler ce contrôle.
- `student_certificates` est un OBJET `{ userId: {data, submitted_at} }` en mémoire, persisté dans
  MongoDB en TABLEAU `[{userId, ...}]` (collection `student_certificates`, dans COLLECTIONS de
  persistent-store.js). `loadCertificates` accepte les deux formats. Avant le 2026-11-02 rien
  n'était persisté : les justificatifs disparaissaient à chaque redéploiement.
- Admin → Étudiants : `reject` sert aussi à « Demander un nouveau justificatif » et « Retirer la
  vérification » (motif envoyé à l'étudiant).

## Admin → Prospects = recrutement de PRESTATAIRES (plus d'entreprises clientes)
- Recherche Google Places par métier GENESIS (`PROSPECT_TYPE_QUERIES`, clés = PARTNER_TYPES),
  score de recrutement /9 (`prospectRecruitScore`), établissements fermés ignorés.
- `findPartnerForProspect` (e-mail, téléphone, site) : un prospect inscrit passe en `converted`
  (« Inscrit sur GENESIS ») à chaque GET. `prospects` est persisté dans MongoDB.
- Messages d'invitation (e-mail + message court à copier pour Instagram/TikTok) : 5 %, sans
  abonnement, inscription gratuite, lien partner-register.html, mention « STOP ».

## Notifications d'offres (nouveaux prestataires + promos) — accord obligatoire, plafonds
- `runDiscoveryPushes` (server.js) : 1 passage/jour entre 18 h 30 et 21 h (heure de Paris), verrou
  `last_run_date` persisté AVANT envoi. Par destinataire : 1/jour, 3/7 jours glissants, jamais deux
  fois le même prestataire ni la même promo, filtré par catégorie client (`scopePartnerForAudience`).
- N'envoyer QU'aux personnes ayant accepté : `users[].offers_push === true`, ou jeton visiteur
  `fcm_tokens[].guest && offers` (`/api/push/register-guest`). Exigence Apple 4.5.4 + CNIL : ne jamais
  ajouter de notification promotionnelle hors de ce circuit.
- Canal Android : `genesis_general` (un nouveau canal exige une nouvelle version native, sinon la
  notification est perdue sans erreur — voir GenesisMessagingService.ensureChannelExists).
- Textes traduits par fragments dans app-i18n-dict-*.js (métiers entre parenthèses « (Photographe) »).
- Lien `#decouverte:OFR-xxx:<partnerId>` → `/api/push/opened` (mesure) + fiche du prestataire.

## Remise sur une prestation : prix facturé = `serviceCurrentPrice(service)`, jamais `service.price`
Un prestataire peut mettre une remise (5 à 90 %, date de fin facultative) sur une prestation à prix fixe étudiant/particulier/entreprise, sans passer par la catégorie « Promo » (2026-11-06). Toute commande, demande ou affichage client doit utiliser `serviceCurrentPrice(s)` / `serviceDiscountPct(s)` (server.js) : un `parseFloat(service.price)` ajouté dans un nouveau chemin de paiement facturerait le prix plein pendant qu'on affiche le prix remisé. Le versement au prestataire se calcule sur le prix remisé (il finance sa remise) ; l'avantage bienvenue s'applique ensuite. Côté app, le serveur envoie `price` = prix remisé et `price_before_discount` = prix d'origine : le panier et les totaux n'ont rien à recalculer. `_ptnrCollectServiceItems()` reconstruit TOUTES les prestations depuis le DOM : un champ de prestation non relu là est effacé au prochain enregistrement.

## Devis non pris en charge : transfert automatique par Jérémie (2026-11-06)
Refus du prestataire, ou pas de réponse dans son temps de réponse annoncé (24 h par défaut, borné 6 h–48 h) → `startQuoteTransfer()` transmet la demande à 3 prestataires max du même secteur, classés surtout par réactivité (`findQuoteTransferCandidates`). Tout est dans `partner_requests` : demande d'origine = `transfer {status, candidates, ...}`, demandes transmises = `transferred_from` + `jeremie_brief`. Statuts propres : `transfer_accepted` (accepté, attend le choix du client), `transfer_closed`, `transfer_refused`, `expired`. Une demande transmise n'est visible du client qu'une fois choisie (filtre de `/api/my-requests`) ; avant, elle apparaît dans la carte « Jérémie IA » de la demande d'origine (Mes réservations). Tâche `processQuoteRequestDeadlines` toutes les 10 min. `QUOTE_TRANSFER_START` : les demandes plus anciennes ne sont jamais transmises (pas de vague de transferts au déploiement). Choix des prestataires par règles déterministes ; résumé de la demande rédigé par Claude (`aiService.summarizeQuoteRequest`, SDK officiel, `claude-opus-5-5`, effort low, `fallbacks: 'default'`) en tâche de fond, une fois par langue de prestataire, nettoyé par `publicText` ; jamais bloquant (sans clé ou en échec, la carte garde l'analyse par règles ; échec temporaire réessayé 3 fois). « Explorer GENESIS » côté prestataire (liste et messagerie entre concurrents) est retiré : ne pas le réintroduire, les routes `/api/partner/peer*` répondent 410.

## Devis filtrés par statut client (2026-11-07) — contrôle serveur à chaque accès
Chaque demande de devis (`partner_requests`) porte `audience` (etudiant | particulier | entreprise | promo), fixée par le serveur à la création depuis la prestation (`audienceForServiceRequest`) — jamais lue depuis l'app ; une demande transmise par Jérémie hérite de celle d'origine ; une ancienne demande la retrouve via `requestAudience()`. Toute nouvelle route client qui lit ou fait avancer un devis doit appeler `rejectRequestAudience(res, r, user)` (403 `audience_mismatch`), et toute route prestataire qui notifie le client `rejectPartnerRequestAudience`. Promo = visible de tous. Compte client sans statut = Particulier (`clientAudienceOfUser`, aussi `_clientAudience()` côté app). Un devis déjà payé reste toujours accessible (commande sous contrat). Une prestation sans catégorie valide est refusée (400), plus de « Particulier » par défaut.

## Messages de Jérémie (bulle près de l'avatar) ≠ notifications système (2026-11-07)
Deux mécanismes complémentaires. `notifyUser()` = cloche + push (registre des événements). `jeremieSay(role, email, {text, action_label, link, important, dedupe_key})` = bulle près de l'avatar (collection `jeremie_messages`, persistée MongoDB : sert à la diffusion, à l'anti-doublon et à la relecture au retour dans l'app), JAMAIS de push. Pas d'historique dans la fenêtre de Jérémie ni de pastille sur l'avatar (retirés le 2026-11-07 à la demande : doublon de la cloche) — l'historique, c'est la cloche. Pour qu'un événement ait aussi sa bulle : `notifyUser(..., { jeremie: { text, action_label } })` au point exact de l'événement, ou une règle par type dans `JEREMIE_COMPANION_RULES` ; `{ jeremie: false }` pour l'empêcher. La bulle est liée à la notification (`notif_id`) : la lire marque la notification lue (jamais deux fois la même nouvelle). Texte = état RÉEL (jamais « accepté » avant l'acceptation, jamais « payé » avant confirmation). Le lien doit viser la ressource exacte (routeur `_handleNotifHash`). Temps réel par le WebSocket existant (`sendToChatSocket`, types `jeremie_message` et `notification`), relecture au démarrage/reconnexion/retour au premier plan (`_jerFetchMessages`). Jérémie fonctionne aussi pour les prestataires (`_jerChatToken()` = session affichée, jamais `USER._token` en dur). La conversation (`jeremie_memory`) est maintenant persistée. Forme de la bulle : un SEUL tracé SVG continu (pointe incluse) recalculé par `_jerDrawBubbleShape` à chaque affichage/redimensionnement/déplacement de l'avatar — ne pas revenir à une bordure CSS + triangle séparé.

## Notifications au prestataire : prénom du client seulement (2026-11-07)
Toute notification/push envoyée à un prestataire nomme le client avec `_clientFirstName(client_name, 'Le client')` : jamais son nom complet, jamais son e-mail (`client_name` vaut l'e-mail quand le client n'a pas de nom). Côté client, jamais l'e-mail du prestataire à la place de son nom (`_partnerDisplayName`). Textes de notification traduits via `translateNotifText` (guillemets anglais remis en “…”), pas `translateServerText` — réservé aux contrats HTML.

## Découverte interactive des prestataires (cartes à glisser, 2026-11-07)
`#jer-discover` (app.html, module `_jd*`) présente en cartes les prestataires RÉELLEMENT trouvés par Jérémie : glisser à gauche / ✕ = passer, à droite / ★ = ajouter aux favoris (la « sélection » = `toggleFavorite`, rien de neuf côté serveur), ↶ = profil précédent, 👤 = fiche complète (`openPartnerDetail`, la pile reprend à la fermeture). Deux sources seulement : (1) conversation Jérémie — `/api/jeremie/chat` renvoie `discovery {partner_ids, label}` UNIQUEMENT si un métier est reconnu dans le message et que des prestataires de ce métier existent (`buildPartnerContextForJeremie(..., out)`, `out.matched`) ; un classement général n'est jamais présenté comme « correspondant à votre besoin » ; (2) transfert de devis — `#client:discover:<id>` lit `/api/my-requests` (`transfer.accepted` + `transfer.waiting_partner_ids`). États distincts, jamais confondus : en sélection (favori) ≠ contacté/en attente (`waiting`) ≠ a accepté (`accepted`, bouton « Choisir ce prestataire » = `_transferChoose`, même demande réutilisée) ≠ choisi. Ajouter à la sélection n'envoie AUCUNE demande (le toast le dit). Ne pas reprendre l'identité visuelle d'une appli de rencontre (couleurs GENESIS, pas de cœur/flamme).

## Apostrophes dans le texte JS : toujours ’ (typographique), jamais ' dans une chaîne entre '…'
Le 2026-11-08, « de l'app » dans une chaîne `'…'` d'admin.html (7096eef) a cassé TOUT le gros bloc `<script>` : plus de gestionnaire sur le formulaire, « Se connecter » rechargeait la page sans rien faire. Une erreur de syntaxe dans un bloc inline ne s'affiche nulle part pour l'utilisateur. Après toute modification de texte dans app.html / admin.html, vérifier chaque bloc `<script>` inline avec `node --check` (extraire le contenu de chaque bloc, ignorer les `<script>` cités dans des commentaires HTML).

## Visites invitées (admin → « Invités », 2026-11-09) — mesure d'audience ANONYME
L'app enregistre les appareils entrés sans compte (`goGuest` / `goPartner`) via `POST /api/guest/visit` (module `_gv*` d'app.html, collection `guest_visits`, synthèse `GET /api/admin/guests`). Identifiant aléatoire local `fa_guest_device` ; écrans et actions sur listes fermées (`GUEST_SCREENS`, `GUEST_ACTIONS`). Pour rester dans le cadre CNIL des mesures d'audience dispensées de consentement : NE JAMAIS y ajouter IP, navigateur complet, e-mail, nom, ni relier l'appareil au compte créé (l'issue `outcome` = seulement « compte client / prestataire créé » ou « connexion »). Conservation 13 mois après la dernière visite. Toute nouvelle donnée collectée doit aussi être décrite dans confidentialite.html et cookies.html. Sauvegarde groupée (30 s), pas une écriture par écran.

## Vidéos du portfolio prestataire : fichier brut à part, JAMAIS de base64 dans la fiche (2026-11-09)
Avant : vidéo lue en base64 et envoyée dans le JSON du portfolio → au-delà de la limite JSON (50 Mo) le serveur répondait 413 en HTML, l'app affichait « Erreur de connexion au serveur » ; une fiche MongoDB est limitée à 16 Mo ; une vidéo en data: ne se lit pas sur iPhone. Maintenant : `POST /api/partner/portfolio/video` (corps = le fichier, signature MP4/MOV/WebM vérifiée, 95 Mo max = sous la limite Cloudflare de 100 Mo) → `server/media-store.js` (GridFS « portfolio_media » si MongoDB, sinon data/media) → l'élément du portfolio garde seulement `https://…/api/media/VID-…` (adresse réécrite par le serveur, vidéo propriété du prestataire vérifiée) + `thumb` (aperçu JPEG créé sur le téléphone). `GET /api/media/:id` sert par morceaux (Range, 206) : obligatoire pour iPhone. Vidéos retirées supprimées ; envois jamais enregistrés supprimés après 24 h ; anciennes vidéos base64 déplacées au démarrage. `httpServer.requestTimeout` = 30 min (envoi en 4G). Champs `_…` de l'app (envoi en cours) jamais envoyés au serveur. Compression (2026-11-09, paquet `ffmpeg-static` autorisé par l'utilisateur) : après l'envoi, file d'attente d'UNE compression à la fois (`queueVideoTranscode`) → H.264/AAC, 1280 px max, faststart ; la version compressée remplace l'original à la MÊME adresse (`mediaStore.put` range la nouvelle version avant de supprimer l'ancienne ; `processed:true` = cache long, sinon `no-cache`). Échec ffmpeg = original gardé. Au démarrage, les vidéos non compressées sont remises en file. Ne pas compresser de façon synchrone dans la requête (délai Cloudflare de 100 s). PANNE DU 2026-11-09 (API entière en 502 ~40 min) : une compression a saturé la mémoire de l'instance Render, et la reprise au démarrage relançait la même vidéo → boucle de plantages. Règles depuis (5564346) : `markAttempt` AVANT toute compression (une vidéo tentée n'est JAMAIS relancée automatiquement), ffmpeg en 1 fil / superfast, source > 1080p laissée telle quelle si la limite mémoire du conteneur (cgroup) < 1,5 Go, reprise différée de 3 min, interrupteur `VIDEO_TRANSCODE=off`. Toute tâche lourde lancée au démarrage doit être protégée de la même façon contre la boucle de redémarrage. Garde-fou mémoire (2026-11-10, après l'alerte Render « exceeded its memory limit » du 9/11) : `_runVideoQueue` ne lance une compression que s'il reste `VIDEO_TRANSCODE_MIN_FREE_MB` (200 Mo par défaut ; 300 Mo bloquait tout : le serveur occupe jusqu’à ~50 % de ses 512 Mo au repos) de libre (`_serverMemoryUsed` = cgroup moins le cache inactif) ; sinon report de 2 min, 15 fois max, puis abandon SANS `markAttempt` (reprise au prochain démarrage). Une compression 1080p consomme ~120 Mo (mesuré). `[MEMOIRE]` dans les journaux Render = serveur au-delà de 80 % de sa limite (relevé toutes les 5 min).

## admin.html : jamais `color:black` / `#000` / `text-black` hors fond doré
Le thème sombre de l'admin (CSS « CORRECTION TOTALE VISIBILITÉ ») repeint automatiquement tout `color:black`, `color:#000`, `#111` et la classe `text-black` en gris clair (#e0e0e0), sauf sur fond doré (#FFD700 / #ffd43b / var(--genesis-yellow)). Un texte noir sur fond blanc, vert ou bleu devient donc illisible (badges des métiers secondaires, onglet « Uploads », pastilles, signalé le 2026-11-10). Pour un texte foncé sur fond coloré, écrire `color:#0a0a0a` (non visé par la règle) ; préférer sinon un badge à contour doré sur fond transparent. Depuis le 2026-11-10 (règle « 13bis »), un `color:black`/`#000` accompagné d'un `background:` explicite en ligne (hors transparent/white/#f8f9fa/#eee), ou `text-black` + `bg-[#…]`/`bg-gray-400`, reste foncé ; mais la fenêtre `.modal-content` est HORS `#adminPanel` et a ses propres règles (`p` → #ccc) : y donner des couleurs explicites.

## Textes saisis par le public : toujours échappés dans l'admin
Le formulaire de contact est public. Dans admin.html, tout champ venant d'un utilisateur (nom, e-mail, objet, message, téléphone…) passe par `_escHtml` (texte) ou `_studEsc` (attributs) avant `innerHTML`. Le serveur neutralise aussi à l'entrée (`sanitizeBody`) ; FAILLE CORRIGÉE 2026-11-10 : les champs e-mail en étaient exclus et « <svg onload=…>@x.io » passait le contrôle « a@b.c » → `sanitizeEmailValue` + `antiAbuse.isStrictEmail` (server/anti-abuse.js) partout où un e-mail est créé.

## Anti-abus (server/anti-abuse.js, 2026-11-10)
- Inscriptions client ET prestataire : `antiAbuse.checkSignupEmail` (format strict, adresses jetables refusées, domaine sans serveur de courrier refusé ; panne DNS = on laisse passer). `example.com` est refusé (null MX) : les fixtures de test doivent utiliser un vrai domaine (gmail.com).
- Contact : `scoreContactMessage` → statut `spam` (onglet « Indésirables » de l'admin, exclu de « Tous »), AUCUN e-mail envoyé (sinon le formulaire sert à faire envoyer nos e-mails à n'importe qui), réponse identique pour ne pas renseigner les robots. Messages déjà reçus triés une fois au démarrage (`spam_checked`), jamais ceux répondus/archivés.
- Admin : `risk_flags` calculés à chaque lecture de `/api/admin/users` et `/api/admin/partners` (adresse jetable/peu fiable, même téléphone que d'autres comptes) → pastille au libellé PRÉCIS (« TÉLÉPHONE PARTAGÉ », « E-MAIL JETABLE », « E-MAIL DOUTEUX » — plus « À VÉRIFIER », confondu avec la vérification étudiante, 2026-11-14). Informatif, jamais bloquant. Bouton « C'est normal » → `POST /api/admin/accounts/risk-ack` (signaux recalculés côté serveur, stockés dans `risk_ack.flags`) : masqués tant qu'ils restent identiques ; un nouveau compte sur le même téléphone change le texte et fait réapparaître le signal.

## Vérification des prestataires (justificatifs, 2026-11-10) — `server/partner-verification.js`
- Inscription app en 4 étapes (2026-11-11, demandé par FA GENESIS) : 1 profil (indépendant / freelance ou entreprise) → 2 pays → 3 informations (+ SIRET en France, immatriculation à l'étranger ; entreprise = raison sociale + représentant, et forcément immatriculée) → compte créé → 4 justificatifs dans la foulée (`_pvSignupMode`, même rendu que « Vérifier mon compte »), puis biométrie, profil, contrat. Hors de France le profil choisi est gardé dans `business_kind`.
- Statut légal choisi à l'inscription (app ; le site `partner-register.html` et les anciennes versions de l'app s'inscrivent encore sans, le prestataire choisit alors dans « Vérifier mon compte ») : `micro` / `company` en France (pays de `SIRET_COUNTRIES`, SIRET obligatoire, clé de Luhn), `foreign` ailleurs (`registered` + numéro local, sinon preuve d'activité). PAS de profil « étudiant » prestataire : un étudiant doit être micro-entrepreneur ; le public visé se règle prestation par prestation.
- SIRET contrôlé dans l'annuaire officiel `recherche-entreprises.api.gouv.fr` (gratuit, sans clé) : établissement fermé = refus ; introuvable / API en panne = accepté et signalé à l'admin (jamais bloquant).
- Pièces (2026-11-11, option A validée par FA GENESIS) : type de pièce (`id_doc_type` : carte / titre de séjour → recto `identity` + verso `identity_back` ; passeport → une page) + `face_video` (3 à 5 s, tête à gauche puis à droite, caméra de face ; convertie en H.264 sans son par la file de compression avec `store: privateDocStore`, lisible dans l'admin ; vue « Comparer la pièce et le visage ») pour TOUS. Un dossier commencé avec l'ancien `selfie` garde l'ancienne liste (`requiredFor`, rien à refaire). Toujours utiliser `PartnerVerif.requiredFor(v)`, jamais une liste en dur. Avant : + immatriculation (avis SIRENE / RNE / URSSAF, Kbis < 3 mois, document local) ou preuve d'activité. Fichiers bruts (jamais base64) dans `privateDocStore` = `media-store.js` avec bucket GridFS `partner_documents` / dossier `data/private_documents` : JAMAIS servis par `/api/media`, lus seulement par `/api/admin/partners/:id/verification/document/:kind`, supprimés à la validation (`_removeVerificationDocs`), au refus pour les pièces « à refaire », et à la suppression du compte. Ne jamais renvoyer les identifiants `DOC-…` au client (`partnerView`).
- Un compte `pending` ne s'active QUE par « Valider le dossier » (`/verification/approve`), contrat de partenariat signé obligatoire ; `PUT /api/admin/partners/:id` refuse `active` sans dossier validé (et sans contrat). Statuts acceptés : active / pending / deactivated.
- Prestataires déjà actifs : l'admin envoie la demande (carte « Vérification des prestataires », textes validés par FA GENESIS) → `verification_deadline` = J+30, une seule fois. Délai dépassé sans dossier envoyé ou validé = masqué des clients : utiliser `partnerIsListed(p)` pour TOUT ce qui montre un prestataire à un client ou crée une nouvelle demande/commande. NE PAS l'utiliser pour les missions en cours, paiements et remboursements (`accountStatus` seul) : un prestataire masqué n'est pas « inactif » (sinon ses clients en cours pourraient être remboursés à tort). Dossier envoyé = visible pendant l'examen.
- Badge client : `verified` + `verification_level` (`business` = « Entreprise vérifiée », `identity` = « Identité vérifiée », le seul possible sans immatriculation) dans l'annuaire et la fiche. Avant, `verified: true` était codé en dur.
- Un SIRET vérifié ne se remplace pas par « Coordonnées de versement » (409) : il passe par l'assistance.
- Contrat de partenariat v4 (article 13 : obligations légales et fiscales du prestataire), traduit dans `app-i18n-dict-*.js`. Les contrats déjà signés restent en v3.
- Écrans : app « Vérifier mon compte » (`_ptnrLoadVerification`, sous-écran `verification`, lien de notification `partner:verification`), bandeau d'accueil `ptnr-verif-bar` ; admin fiche prestataire → « Vérification ». Données décrites dans confidentialite.html.
- Inscription « Entreprise » : mêmes catégories d'annuaire que les indépendants, mais libellés d'entreprise (`PARTNER_TYPE_LABELS_COMPANY` : Studio photo, Agence web…), aussi pour les « autres activités ». Aucune mention « étudiant » dans l'inscription ni la vérification (demande de FA GENESIS, 2026-11-11).
- Caméra iPhone : l'app iOS < 1.0.4 n'a pas `NSCameraUsageDescription` → iOS FERME l'app dès que la caméra s'ouvre (« Prendre une photo » du menu, ou `capture`). `_pvCheckCamera()` (Capacitor App.getInfo) : sur ces versions, jamais de `capture`, avis + confirmation qui guident vers « Photothèque ». Le même risque existe pour tout `<input type=file>` image/vidéo de l'app tant que la 1.0.4 n'est pas installée.
- PRESTATAIRES HISTORIQUES (décision de FA GENESIS, 2026-11-11) : les comptes approuvés (active/deactivated) créés avant le 10/11/2026 sont marqués une fois au démarrage (`grandfatherHistoricalPartners`, `verification_grandfathered`) : vérification FACULTATIVE, jamais de date limite ni de masquage (`isHiddenForVerification`), exclus de la demande de justificatifs, réactivation sans délai. Tout nouveau compte, y compris supprimé puis recréé, passe par la vérification. La demande envoyée par erreur le 2026-11-11 : date annulée (`verification_deadline_cancelled`), message d'annulation envoyé une seule fois depuis la carte admin (`/api/admin/partner-verification/historical/notice`).

## Clients entreprise et étudiants (2026-11-11) — `server/client-company.js`
- Décision FA GENESIS : particuliers = AUCUN justificatif (rien à gagner à tricher, le paiement vérifie déjà le payeur, RGPD). Entreprises = SIRET, PAS de Kbis. Étudiants = certificat de scolarité (déjà en place) valable une année scolaire.
- Entreprise : `user.company` {country, name, siret, siren, registration_number, declared_name, check}. France + outre-mer (`usesSiret`) : SIRET obligatoire, Luhn puis répertoire officiel (même `checkSiret` que les prestataires) ; fermé = refusé, introuvable/indisponible = accepté + nom exigé + signalé à l'admin (« SIRET À VÉRIFIER »). Ailleurs : nom obligatoire, immatriculation facultative. Exigé à l'inscription (app.html étape 4 ET register.html) ; comptes antérieurs jamais bloqués : `POST /api/client/company` depuis le profil (+ rappel discret sur les fiches). Nom + SIREN sur les factures (`generateInvoiceForOrder(..., clientCompany)`).
- Étudiant : `student_verified_until` = 31 octobre (Paris) de l'année scolaire (validé juil.–déc. → année suivante). `ClientCo.isStudentVerified(user)` (jamais `student_status === 'verified'` seul) pour les tarifs. `runStudentRenewalSweep()` au démarrage + toutes les 6 h : rappel 45 j avant (≈16 sept.), puis `student_status = 'expired'` + certificat supprimé. Nouveau certificat envoyé par un étudiant encore vérifié = `student_renewal_pending` (garde ses tarifs ; refus = garde l'année en cours ; « Retirer la vérification » envoie `revoke:true`). Étudiants vérifiés avant la règle : valables au moins jusqu'au 31/10/2027 (aucun message avant sept. 2027). Le PREMIER certificat (inscription app + register.html, profil non vérifié/refusé) est celui de l'année scolaire EN COURS (`_currentSchoolYear()` côté client, `ClientCo.currentSchoolYear()` côté serveur : à partir de juillet, l'année qui commence). Chaque demande de renouvellement PRÉCISE l'année scolaire attendue (« certificat de scolarité 2027-2028 », décision FA GENESIS) : `ClientCo.renewalSchoolYear(until)` = année de `until`–année+1 ; app (`student_renewal_school_year`), messages, admin (`expected_school_year`, confirmation de validation et motif de refus par défaut).
- DÉCONNEXION (`_showRoleChoiceAfterDelete`, tous les chemins : prestataire, client, suppression) : les fenêtres sont fermées en retirant leur classe on/open ; `display:none` inline n'est posé QUE si la feuille de style ne les cache pas déjà (2026-11-11 : sinon « S'inscrire » ouvrait une fenêtre invisible après une déconnexion prestataire, jusqu'au redémarrage de l'app — même chose pour les notifications). Toute fonction d'ouverture d'un overlay doit quand même remettre `style.display=''` avant d'ajouter sa classe.
- RÉDUCTIONS : AUCUNE réduction financée par GENESIS (décision 2026-11-11, pas de trésorerie) : `WELCOME_DISCOUNT_ENABLED = false` (bienvenue -15 %/-10 % coupée, même pour les `referral_discount` déjà enregistrés), étiquette Cercle « -5 % fidélité » retirée (`cercleDiscountPct: 0`). Parrainage = points QG seulement : +40 QG de bienvenue pour TOUS (`clientWelcomeBonusQG`), +50 QG au filleul DÈS L'INSCRIPTION (`clientFilleulBonusQG` = tout compte parrainé). Parrain : QG UNIQUEMENT via les missions Communauté ref1 +100 / ref5 +300 / ref10 +500 / ref25 +1000 / ref50 +2000, débloquées quand les filleuls terminent leur 1re prestation (`referral_parrain_rewarded`, `clientReferralValidated`) — JAMAIS de +100 par filleul en plus (doublon supprimé le 2026-11-11 à la demande de FA GENESIS). Ne jamais réintroduire de réduction ni la promettre (Jérémie compris) sans accord explicite.
- MISSIONS CLIENT : toute mission qui affiche une récompense DOIT la créditer dans `getClientGenesisPoints` (+ drapeau `missionBonuses.<id>` posé dans `checkReferralAndMissionRewards`, appelé après paiement et à `/api/client/level-progress`, + `_claimedKeys` de `/api/genesis/missions`). Depuis 2026-11-11 : `ten_orders` +150 (« Souscrivez et finalisez 10 prestations sur la plateforme »), `alliance_circle` +100 — mission RETIRÉE pour l'instant (`MISSION_ALLIANCE_ENABLED = false`, décision 2026-11-11 ; la ligne « Découverte/Alliance avec ce partenaire » de la fiche est retirée aussi : `cercleGenesis` n'est plus envoyé). Une collaboration compte quand la commande est finalisée = `balance_paid` OU `client_validated` (paiement unique) — même règle que `getClientCompletedOrders`.
- PRESTATAIRES : progression = BADGES uniquement (Bronze/Argent/Or/Élite/Fondateur, boosts, distinctions). Ni points QG ni missions prestataire (retirés le 2026-11-11 : jamais affichés). Jérémie a des paliers réels des deux côtés (`buildJeremieSystemPrompt`) : client Explorateur → Créateur (suggestions de vrais prestataires) → Bâtisseur (IA Plus, habitudes) → Visionnaire (IA Pro) → Générateur (IA Expert) ; prestataire Argent (IA Plus, avis) → Or (IA Pro, devis/revenus/offres) → Élite/Fondateur (IA Expert, revenus 6 mois). Tout avantage Jérémie affiché dans l'app doit exister dans ce prompt.
- SUPPRESSION DE COMPTE CLIENT (`_purgeAccountData`) : tout ce qui alimente les points QG doit être détaché de l'e-mail, sinon un compte recréé avec la même adresse « hérite » de l'ancien (2026-11-11 : 100 QG retrouvés). Avis = champ `userEmail` (anonymisés, la note reste au prestataire) ; commandes = `client_info.email`/`email`/`user_email` (anonymisées). Rattrapage au démarrage : `anonymizeOrphanReviews()`. Toute NOUVELLE source de points liée à l'e-mail doit être ajoutée à la purge le même jour.
- ADMIN — CLASSEMENT (2026-11-11) : clients = Étudiants / Particuliers / Entreprises (`clientCategory`, sans statut = particulier) ; prestataires = Particuliers (indépendants) / Entreprises (`partnerAdminCategory` côté serveur → `partner_category` dans /api/admin/partners : choix admin `admin_category` > statut déclaré `verification.legal_profile` micro/company/foreign+business_kind ; sinon « À classer »). Menu groupé avec compteurs, tuiles filtrantes dans chaque section, carte « Répartition » au tableau de bord. Toute nouvelle catégorie doit passer par ces deux fonctions.
- OFFRES PROMOTIONNELLES (promotions.json, « Mes promotions » côté prestataire) : visibles par TOUS les clients dès l'inscription (écran Profil → Mon espace → Offres promotionnelles, fiches, notifications d'offres) — ce n'est plus un avantage Bâtisseur (2026-11-13). Depuis 2026-11-13 elles sont APPLIQUÉES AU PAIEMENT : `partnerServicePricing(partner, service)` = SEUL calcul du prix d'une prestation à prix fixe (fiche, commande simple, panier, demande) — promo % / € financée par le prestataire, pas de cumul avec la remise par prestation (meilleur prix), plancher 0,50 €, `min_amount` respecté, devis exclus ; champs `promotion_*` / `promo_discount_amount` / `promotion_perks` sur la commande ; usage compté au 1er paiement dans `updateOrder` (`promotion_counted`). Commission et versement sur `total_amount` (prix remisé) — ne JAMAIS rajouter la remise comme pour `welcome_discount_amount`. Offres non chiffrées (`PROMO_PERK_LABELS`) = engagements du prestataire, affichés au client (fiche + fenêtre de paiement).
- Prix « à partir de » de l'annuaire (`getPartnerFromPrice`) et liste des promos de l'Explorer (`/api/partners/promo-services`) : promotion du prestataire comprise via `partnerServicePricing` (cache 3 s `_promosForPricing`).
- PAS de prestation « Gratuit » (essayée puis retirée le 2026-11-13 à la demande de FA GENESIS) : seuls « € » et « Devis » existent. Ne pas la réintroduire sans accord.
- HALL OF FAME CLIENTS (2026-11-13) : `buildClientHallOfFame(viewer, 'month'|'all')` + GET /api/hall-of-fame/clients (client connecté uniquement). Segmenté par `clientHofCategory` (sans statut = particulier) : un client ne voit QUE sa catégorie (ambassadeurs compris). Compte = `_hofOrderCounted` (balance_paid OU client_validated, ni cancelled ni refunded). Mois = heure de Paris (`_hofMonthKey`). Départage : premier à atteindre le nombre, puis ancienneté. Évolution : général vs 1er du mois, mensuel vs mois précédent. Affichage : `hofDisplayName` (prénom + initiale), photo, rang, nombre — rien d'autre ; `hof_visible === false` → « Membre GENESIS » sans photo (POST /api/client/hall-of-fame/visibility).
- PRESTATION TERMINÉE CÔTÉ CLIENT = `clientOrderCompleted(o)` (balance_paid OU client_validated, ni annulée ni remboursée) — vaut pour TOUS les modes de paiement (paiement unique validé ou auto-validé à 7 j, acompte + solde, mensualités, Stripe, PayPal). Points QG, missions, filleuls actifs, Top Ambassadeurs, Hall of Fame, palmarès : ne jamais retester `balance_paid` seul (bug du 2026-11-13 : les paiements uniques étaient oubliés). Récompenses déclenchées par `updateOrder` (balance_paid/client_validated) et les webhooks via `_scheduleClientRewards`.
- PARRAINAGE et MISSIONS : ouverts dès l'inscription, sans niveau (décision FA GENESIS, 2026-11-13) — code de parrainage visible pour tout client connecté (profil + écran Parrainage), missions sans verrou « Créateur requis ». Ce ne sont plus des avantages du niveau Créateur (retirés des listes de niveaux). Restent réservés à Créateur : personnalisation du profil, suggestions ENRICHIES de Jérémie. SUGGESTIONS DE PRESTATAIRES PAR JÉRÉMIE dès l'inscription (2026-11-15) : Explorateur = 3 prestataires adaptés à la demande (`buildPartnerContextForJeremie(..., { limit: 3 })`), sans favoris/habitudes ni cartes ; Créateur+ = 8 prestataires, catégories préférées si aucun métier n'est reconnu, favoris en tête, cartes à faire glisser (`_jerCards`). ÉCHELLE JÉRÉMIE CLIENT (textes, 2026-11-15) : un verbe par palier, sans recoupement — inscription « répond et propose des prestataires adaptés à votre demande » ; Créateur « IA personnalisé : sélectionne à partir de vos favoris, en cartes » (PAS « catégories préférées » : un Créateur ne peut pas les choisir, l'écran Alertes est Bâtisseur) ; Bâtisseur « IA Plus : historique de commandes, anticipe » ; Visionnaire « IA Pro : compare et construit le cahier des charges » ; Générateur « IA Expert : pilote plusieurs projets, feuille de route ». Garder serveur (`clientLevelAdvantages`), app (`_luAdvMap`), prompt et texte de présentation alignés. CAPACITÉS RÉELLES (2026-11-15) : tous les métiers GENESIS reconnus (`detectPartnerSearchIntent` + `categoryMatches`/`catToTypes` : drone, événementiel, influence, coworking, conseil, média…) ; sans métier reconnu, Jérémie est prévenu que la liste n'est qu'un classement (« ATTENTION ») ; prestataires cités par leur nom fournis en tête (comparaison) ; délai moyen de livraison CONSTATÉ par prestataire (dispatch accepted_at → delivered_at) ; IA Plus = historique sans commandes annulées/remboursées + date probable de la prochaine prestation + consigne d'anticipation ; IA Expert = projets réels `buildClientActiveProjects` (commandes payées non terminées + devis ouverts). Tout nouveau texte de capacité doit avoir sa donnée réelle dans le prompt. PATRIMOINE GENESIS : ouvert dès l'inscription aussi (2026-11-14), retiré des avantages Créateur.
- AVANTAGES DE NIVEAU CLIENT (2026-11-14) : chaque avantage affiché doit être RÉEL et vérifié côté serveur (`clientCurrentBadge`, `clientLevelAtLeast`). Événements : `access_level` ('' | argent | or | elite) contrôlé au RSVP (403 `level_required`), invitations à la publication via `notifyEventInvitations` / `eventInvitationTiming` (Générateur = tous ; réservé = niveau ; Visionnaire = soirées + places limitées ; Bâtisseur+ = webinaires/ateliers/workshops/masterclasses ; places limitées = les autres 24 h plus tard). Avant-première = Visionnaire+ immédiat, autres 24 h. Campagnes : GET /api/campagnes réservé Bâtisseur+, notification à l'ouverture (`notifyCampagneBatisseurs`). Alertes prioritaires : `runPriorityCategoryAlerts` (Bâtisseur+, catégories choisies, alerte in-app immédiate, push dans le circuit d'annonces ; entrées `pushed:false` ignorées par les plafonds). Cadeau annuel Générateur : outil admin `/api/admin/loyalty-gifts` + rappel 14 j avant. Jérémie reçoit la liste RÉELLE des événements à venir avec le droit d'inscription du client. Tout push reste dans le circuit opt-in « Nouveautés et promos ».
- E-MAILS PROMOTIONNELS (décision FA GENESIS, 2026-11-14) : aucun e-mail d'événement / d'annonce n'est envoyé à un client qui n'a pas accepté « Nouveautés et promos » (`offers_push === true`), y compris les e-mails différés de 24 h (consentement revérifié à l'envoi dans `processScheduledNotifs`). Les e-mails transactionnels (commande, paiement, sécurité, compte) ne sont pas concernés.

## Agent IA de réponse aux messages de contact (admin, 2026-11-14)
`POST /api/admin/messages/:id/ai-draft` (admin uniquement) → `aiService.draftContactReply` (SDK officiel, `claude-opus-5-5`, effort medium, sortie structurée JSON : catégorie, note, langue, brouillon, `to_complete`, `recommend_no_reply` ; `fallbacks: 'default'`). L'IA RÉDIGE seulement : l'envoi reste le bouton ENVOYER (`/reply`), bloqué tant qu'un « [à compléter : …] » reste dans le texte. Le message reçu est balisé `<message_contact>` et traité comme donnée (jamais comme consigne) ; seule la consigne de l'équipe (hors balises) change ton/longueur. Pas d'appel pour un message `spam`. Faits GENESIS du prompt dans `buildContactDraftSystemPrompt()` : à tenir à jour (commission, réductions, inscription…) — l'IA ne doit rien promettre. Pas de « Bonjour » ni de signature dans le brouillon : `sendAdminReply` les ajoute. Dernier brouillon gardé dans `messages[].ai_draft`.
- BADGES PRESTATAIRES — avantages réels (audit 2026-11-15) : bonus de classement `PARTNER_BADGE_SCORE_BONUS` (bronze 5, argent 10, or 20, élite 30 → affichés « ×2 / ×4 / ×6 par rapport au Bronze » ; tri par défaut de l'annuaire via `getPartnerCategoryScore`) ; badge visible (`tierBadgeHtml`) ; événements : place garantie même complet pour Or/Élite/Fondateur (RSVP) ; Jérémie dès l'inscription (PAS un avantage Bronze), IA Plus = avis (Argent), IA Pro = devis/revenus/prix (Or), IA Expert = revenus mois par mois + prévision + plan (Élite/Fondateur). Un verbe par palier, pas de « conseils prioritaires » (n'existe pas). Textes : `_ptnrBadgeDefs` (app), légende des badges, `badgeAdvantages` (serveur) alignés.
- AVIS CLIENTS / NOTE MOYENNE (2026-11-15) : UN avis par mission (POST /api/partner-reviews refuse un 2e avis, 409) et seulement une fois la prestation TERMINÉE (`clientOrderCompleted`). Tout comptage d'avis passe par `publishedPartnerReviews(partnerId)` / `uniqueReviewsPerMission` (doublons historiques ignorés : note, satisfaction, Jérémie, QG client « avis laissé »). Sans avis, l'app affiche « — » et non 0,0. Plus de « +QG » prestataire sur un avis 5★ (message « Nouvel avis 5★ » seulement). RÈGLE CONFIRMÉE PAR FA GENESIS (2026-11-15) : un badge exige missions ET note minimale ; sans aucun avis (moyenne 0), pas de badge, même Bronze — un badge doit refléter des clients satisfaits. Ne pas assouplir sans accord.
- AFFICHAGE DE LA NOTE (2026-11-15) : le serveur renvoie `rating.average` en NOMBRE (4.0 arrive en 4). Côté app, toujours `_fmtAvg(v)` (une décimale : « 4.0 »), jamais `+p.rating.average+` brut. Badge prestataire affiché = `data.badge` / `founderBadge` du serveur, jamais recalculé dans l’app.
- LIENS DE PARRAINAGE (2026-11-15) : l’app partage `https://fagenesis.com/ref/<CODE>`. Il n’existe pas de page /ref/ : c’est `404.html` (servie par GitHub Pages pour toute adresse inconnue) qui redirige PTR-… → partner-register.html?ref=, sinon register.html?ref= (code pré-rempli). Avant, TOUS les liens menaient à « Page not found ». Ne pas supprimer 404.html ni changer le format du lien sans adapter ce relais. BOOSTS / DISTINCTIONS prestataire : boosts 48 h = 2/4/8 par mois (Argent/Or/Élite, `GENESIS_TIER_BENEFITS.monthlyBoosts`), mise en avant = +15 au score (« remonte », jamais « en tête ») ; Nouveau Talent +4 j, Ambassadeur +7 j (`_handleFirstMissionCompleted`).
- PARRAINAGE PRESTATAIRE (2026-11-16) : prestataire → prestataire uniquement (code = `PTR-…`). Un filleul compte À SA PREMIÈRE PRESTATION TERMINÉE (`first_mission_completed_at`) — distinction Ambassadeur, +7 j, compteur « Prestataires parrainés » (`referred_active_count`) — jamais à la simple activation du compte. Pas de palier de parrain (« batisseur/architecte » supprimés : jamais affichés). Case « Mon code de parrainage » dans Profil › MON RÉSEAU.
- HALL OF FAME = CLIENTS SEULEMENT (2026-11-16, décision FA GENESIS) : l’ancien Hall of Fame mensuel (meilleurs prestataires / client / parrain / Top QG / plus productif du mois : `computeHallOfFameForMonth`, `/api/hall-of-fame`, `hall_of_fame.json`, `loadHallOfFame`/`hofPremiumCard` côté app) n’était affiché nulle part et a été supprimé. Pas de classement public entre prestataires (concurrents) ; leur reconnaissance = badges, distinctions, place dans l’annuaire. Pour remettre des prestataires à l’honneur, le refaire à un endroit VISIBLE, avec accord.
- COWORKING = RÉSERVATION DE CRÉNEAUX (2026-11-16, décisions FA GENESIS) : logique pure dans `server/coworking.js`, routes « COWORKING » dans server.js (`/api/coworking/...`), UI `openCoworkingBooking` / `_cwpOpen` / `_cwBookingCard` dans app.html. Une réservation = commande `partner_service` + objet `order.coworking` (GENESIS SAFE™, Wallet, 5 % inchangés), créée par `POST /api/coworking/:partnerId/bookings` (jamais par le panier : `/api/orders/create` refuse une prestation `cw_unit`). Règles anti-fraude NON négociables : annulation libre seulement jusqu’à 24 h avant (`free_cancel_until`, aussi appliqué dans `/cancel-refund`) ; code d’arrivée 4 chiffres saisi par l’espace = preuve de présence (sans lui : pas d’avis possible ni de demande d’avis, `/api/partner-reviews` + `requestPartnerReviews`) ; fin du créneau → `checkCoworkingBookings` marque terminé + `auto_payment_release_at` = fin + 24 h ; litige ouvert → `checkAutoPaymentRelease` ne verse rien. Réservation instantanée (dispatch créé `accepted`), place bloquée 15 min pendant le paiement et revérifiée par `cwPrePaymentCheck` dans stripe-direct / create-intent / paypal create-order. Paiement capturé tout de suite si le versement est à plus de 6 jours (autorisation carte = 7 jours). Adresse, accès et code visibles seulement après paiement ; accès passé au link-guard. Fuseau = pays de l’espace (`CW.tzFor`). Interrupteur : `COWORKING_BOOKING_ENABLED=false` sur Render. Test : scratchpad `cw_test.js` (50 vérifs). Modes de paiement (décision 2026-11-18 « comme les autres prestations ») : seul le « Format 4h » (`cw_unit: 'half_day'`, Événement / soirée) garde `payment_mode` (1 fois / acompte + reste / plusieurs fois, mêmes `generatePartnerSplit` / `generateUserInstallmentPlan` que les commandes classiques, reste payé depuis le Wallet client) ; « Par poste / journée » et « Par journée » sont forcés en 1 fois. Annulation coworking après versement de l’acompte → reprise sur le Wallet de l’espace dans `cwCancelAndRefund`. Ne PAS ajouter de règles spéciales (48 h, avoir 6 mois, 30 jours) sans nouvelle décision. Test : `cw_pay_test.js`. ARRIVÉE VALIDÉE = VERSEMENT IMMÉDIAT (décision 2026-11-18, anti-remboursement abusif) : le checkin déclenche `checkAutoPaymentRelease` (encaissement + Wallet de l’espace crédité), le client ne peut plus signaler de problème (`can_report` false, `/api/disputes` refuse `coworking_checked_in`). Sans code validé, la règle fin + 24 h + signalement reste. `checkAutoPaymentRelease` est protégé contre deux passages simultanés (`_arRunning`) — ne pas retirer. Test : `cw_checkin_test.js`.
- JÉRÉMIE CONNAÎT TOUT L’ESPACE PRESTATAIRE (2026-11-17, demande FA GENESIS) : `buildPartnerSpaceGuide()` (server.js, juste avant `buildJeremieSystemPrompt`) décrit chaque onglet/section/bouton prestataire avec les libellés exacts de app.html, injecté pour TOUS les prestataires (badge ou pas ; les badges ne débloquent que les analyses Plus/Pro/Expert). Toute modification d’un écran ou d’une règle côté prestataire DOIT mettre ce guide à jour dans le même commit, sinon Jérémie explique un écran qui n’existe plus. Consigne : réponses pas à pas (chemin exact + étapes numérotées), jamais de bouton inventé, sinon Profil > Assistance. max_tokens Jérémie = 1600. Test : scratchpad `jer_guide_test.js`.
- VILLE / ZONE D’UN PRESTATAIRE = JAMAIS DE COORDONNÉES (2026-11-18) : une prestataire avait son e-mail dans « Ville », affiché sur sa fiche publique. `cityHasContact()` refuse e-mail/téléphone/lien à l’inscription et dans update-profile, `partnerPublicCity()` filtre TOUTES les sorties client (fiche, annuaire, favoris, devis, transfert), `cleanupPartnerContactCities()` vide et prévient au démarrage. Toute nouvelle sortie de p.city côté client passe par partnerPublicCity.
- AUCUNE ADRESSE E-MAIL PERSONNELLE DANS LE CODE (2026-11-18, dépôt public) : les comptes admin supplémentaires viennent de la variable Render `ADMIN_EXTRA_EMAILS` (virgules), avec `ADMIN_PASSWORD`. Ne jamais réécrire une adresse réelle dans server.js ni dans les tests (utiliser example.com). Un outil de confidentialité bloque d’ailleurs toute commande qui lit un fichier contenant une adresse personnelle.
- JAMAIS `innerHTML = <document HTML du serveur>` (2026-11-18) : les contrats (server/contracts.js) sont des pages complètes avec un `<style>` d’impression (`body{color:#1a1a1a;background:#f8f8f6}`, `.section-title`…). Injectés tels quels, ce style s’appliquait à TOUTE l’app jusqu’au redémarrage (cloche et « Badge prestataire » noirs juste après l’inscription d’un prestataire, qui signe le contrat de partenariat). Toujours passer par `_scopeContractHtml(html, '#conteneur')` (styles limités au conteneur).
- JÉRÉMIE : CONSERVATION ET EFFACEMENT (2026-11-17, façon ChatGPT/Claude) : historique par personne (client ou prestataire) dans `jeremie_memory`, 200 messages max (`JEREMIE_HISTORY_MAX`), Jérémie relit les 20 derniers. Chaque échange = question + réponse avec le même `pair` (`JX-...`, renvoyé par POST /api/jeremie/chat ; anciens messages rattachés par `_jeremieEnsurePairs` au GET). `DELETE /api/jeremie/chat` efface tout, `DELETE /api/jeremie/chat/exchanges/:pair` efface un échange : suppression RÉELLE (fichier + Mongo, persistToCloud remplace la collection), jamais un simple masquage. Le POST relit la mémoire APRÈS la réponse de l’IA (sinon un effacement pendant la réflexion était annulé). UI : corbeille sous chaque réponse + bouton en-tête « Effacer la conversation » ; pas d’appui long (réservé à la sélection/copie du texte). Test : scratchpad `jer_delete_test.js`.
- « MES AVIS » PRESTATAIRE (2026-11-18) : `GET /api/partner/reviews` (avis publiés via `publishedPartnerReviews`, prénom du client seulement via `_clientFirstName`, jamais d'e-mail) + écran `_prvOpen` (menu Mon activité, route `#partner:reviews`). Chaque nouvel avis notifie le prestataire (`new_review`, dans `POST /api/partner-reviews`). Coworking : demande d'avis à la fin du créneau, jamais à l'arrivée (`requestPartnerReviews` + `checkCoworkingBookings`).
- RAPPELS DE VÉRIFICATION PRESTATAIRE (2026-11-23) : `checkPartnerVerificationReminders` (toutes les heures) envoie push + notification `verification-rappel` → `#partner:verification` aux prestataires NON historiques dont le dossier est `none` ou `rejected` (comptes `pending`/`active` seulement). 4 rappels max par cycle (J+1, +2 j, +4 j, +7 j, `VERIF_REMINDER_GAPS_MS`), uniquement 10 h–20 h heure locale (`CW.tzFor`) ; un refus démarre un nouveau cycle ; état dans `partner.verif_reminders`, visible dans le dossier admin. Jamais pour `verification_grandfathered`. Test : scratchpad `verifrem_test.js`.
- DÉCONNEXION = PAS DE RECHARGEMENT DE PAGE (2026-11-24) : `_showRoleChoiceAfterDelete` remet l'affichage sur Accueil (`_resetNavToHome`, DOM seulement) et `_restoreNavSession` force Accueil (`_ensureHome`) quand aucun onglet n'est sauvegardé. Sinon l'écran de la session précédente (ex. profil prestataire) reste affiché à la connexion suivante. Tout nouvel état d'écran « en mémoire » doit être remis à zéro dans `_showRoleChoiceAfterDelete`. Test : scratchpad `smoke_switch.js` (compte client existant, tutoriel déjà vu — sinon le tutoriel force Accueil et masque le bug).
- JÉRÉMIE CONNAÎT L’ESPACE CLIENT (2026-11-24) : `buildClientSpaceGuide()` (server.js, juste avant `buildPartnerSpaceGuide`) est injecté pour les clients ET les invités ; le guide prestataire seulement pour les prestataires. Chaque prompt porte une consigne « ESPACE ADAPTÉ » (client : jamais les écrans prestataire, sauf Profil > Espace partenaire ; prestataire : jamais les écrans client). Toute évolution d’un écran client (onglets, Profil, boutons, règles) DOIT mettre à jour ce guide, comme pour le guide prestataire. Ne jamais y utiliser une variable locale d’une autre fonction (ex. AUTO_RELEASE_DAYS) : l’erreur serait avalée par le try/catch du contexte client et Jérémie perdrait tout le contexte. Test : scratchpad `jer_client_guide_test.js` (vérifie que les ~28 entrées réelles du Profil client lues dans app.html sont toutes dans le guide).
- INSCRIPTION PRESTATAIRE SANS SIRET (2026-11-26, décision FA GENESIS « variante A ») : en France, un INDÉPENDANT (jamais une société) peut toucher « Je n’ai pas encore de numéro SIRET » sous le champ SIRET (étape 3) → fiche explicative (texte validé mot pour mot par FA GENESIS : guichet unique formalites.entreprises.gouv.fr de l’INPI, SIRET envoyé par l’INSEE, étudiant = micro-entrepreneur possible) → « Continuer sans SIRET pour l’instant ». Le serveur crée le compte `pending` avec `verification.siret_pending` (+ `siret_pending_at`), SANS `legal_profile` : profil invisible des clients jusqu’à l’ajout du SIRET dans « Vérifier mon compte » (`/verification/profile` retire `siret_pending`, pose `siret_received_at`) puis la validation du dossier. Rappels propres : « Avez-vous reçu votre SIRET ? » à J+3, J+7, J+14, J+21 (`VERIF_REMINDER_SIRET_GAPS_MS`) ; ensuite le cycle « justificatifs » repart de `siret_received_at`. Admin : classé Particuliers, mention dans le dossier. Mesure invités : actions `siret_help` / `siret_later`. Jérémie : `buildBecomePartnerGuide()` pour les invités (inscription prestataire + SIRET, aucun conseil juridique/fiscal, jamais de délai promis) et ligne « SITUATION » pour un prestataire inscrit sans SIRET. Fiche `#siret-help-ov` au-dessus du bandeau d’installation web (z-index 100001). Tests : scratchpad `nosiret_test.js` (25 vérifs) + `smoke_nosiret.js`.
- INSCRIPTION PRESTATAIRE PAR LE SITE (`partner-register.html`) — PANNE DU 2026-11-18 AU 2026-11-26 : la ville est devenue obligatoire côté serveur (`city_required`) mais le formulaire du site ne la demandait qu’à l’étape 4, APRÈS la création du compte → toute inscription par le site échouait. Corrigé : « Ville * » à l’étape 1 (même contrôle anti-coordonnées que l’app), reprise à l’étape 4. RÈGLE : tout nouveau champ rendu obligatoire dans `/api/partner/auth/register` (ou `/api/auth/register`) doit être ajouté LE MÊME JOUR à l’app ET aux formulaires du site (`partner-register.html`, `register.html`). Le site a aussi le lien « Je n’ai pas encore de numéro SIRET » (France), qui envoie `legal_profile:'micro'` + `siret_pending:true`. Test : scratchpad `smoke_sitereg.js` (lancé sur partner-register.html).
- LIENS EXTERNES DANS L’APP NATIVE : `openInBrowser(url)` ne fait RIEN en natif quand elle est appelée depuis un `<button>` (elle renvoie `true` pour laisser un lien s’ouvrir lui-même). Toujours un vrai lien : `<a href="…" target="_blank" rel="noopener noreferrer" onclick="return openInBrowser(this.href)">` (bug du 2026-11-26 : « Ouvrir le guichet unique » et « Obtenir mon avis de situation SIRENE » inertes sur iPhone/Android). Le bouton de la fiche SIRET mène à la page INPI « créer son entreprise individuelle » (choix FA GENESIS).
- LIENS DES E-MAILS → APP (2026-12-01) : Brevo réécrit TOUS les liens des e-mails (suivi des clics, non désactivable par lien ni par message) → un lien `https://fagenesis.com/app.html#…` n'arrive jamais tel quel au téléphone, les liens universels iOS / App Links Android ne se déclenchent pas et le navigateur s'ouvre. Au moment de l'envoi, `appLinksToRelay()` (email-service.js, appliquée à Brevo ET au SMTP) transforme chaque `href` vers app.html (sans paramètres) en `https://<serveur>/o/<écran>`. `GET /o/:dest` (server.js) : Android → `intent://…;package=com.fagenesis.genesis;S.genesis_deep_link=<écran>;S.browser_fallback_url=…` (ouvre l'app installée SANS mise à jour, même extra que les notifications, lu par MainActivity) ; iPhone → page « Ouvrir l’application GENESIS » (lien universel au toucher ; avec l'app ≥ 1.0.5 qui déclare `fagenesis://` dans codemagic.yaml et la variable Render `IOS_APP_SCHEME=on`, ouverture automatique) ; ordinateur → app web. Dans l'app, `appUrlOpen` / `getLaunchUrl` (@capacitor/app) → `_deliverIncomingLink` → `_handleNotifHash` (ou `_pendingDeepLinkHash` si la session n'est pas prête). Ne JAMAIS remettre un lien app.html direct qui contournerait ce relais ; un nouvel écran d'e-mail = un hash géré par `_handleNotifHash`. NE PAS activer `IOS_APP_SCHEME` avant que la 1.0.5 soit publiée et installée (sinon Safari affiche « adresse non valide »). Les tests ne doivent JAMAIS appeler Brevo : email-service.js utilise `node-fetch` (pas le fetch global) → le remplacer dans `require.cache`. Tests : scratchpad `openapp_test.js` (19 vérifs) + `smoke_deeplink.js`.
- IDENTITÉ CLIENT MODIFIÉE → ACCUEIL À JOUR (2026-12-01) : l'accueil (`#greetName`) et l'initiale de l'en-tête (`#hdrAvatar`) ne sont dessinés qu'à l'ouverture (`initApp`) / la connexion. Tout enregistrement du prénom/nom/photo client (`saveProfilEdits`, `_pcSaveProfil`, et tout futur écran) doit appeler `_refreshClientIdentity()` après la mise à jour de `USER`, sinon l'ancien prénom reste affiché jusqu'au redémarrage. Test : scratchpad `smoke_rename.js`.
- ADMIN → « CROISSANCE » (2026-12-01) : `GET /api/admin/growth?days=7|30|90|365|0` → `server/growth.js` (logique pure, testable) : indicateurs vs période précédente, parcours clients (inscrits → 1re commande payée → terminée → 2e commande) et prestataires (inscrits → justificatifs → validé → prestation publiée → 1re mission), métiers à recruter (offre visible vs demande + demandes sans prestataire), recherches sans résultat, origine des inscrits, 12 semaines. ORIGINE : `acquisition.js` (index, register, partner-register, app.html) retient utm_source / `?src=` / site d'origine (nom de domaine seulement) 90 j dans `fa_acq`, respecte `fa_cookie_prefs.analytiques === false`, et les 4 formulaires d'inscription envoient `acquisition` → `Growth.sanitizeAcquisition` → `user.acquisition` / `partner.acquisition` (canal recalculé à la lecture par `channelOf`, parrainage prioritaire). Tout NOUVEAU formulaire d'inscription doit envoyer `acquisition: window.faAcquisition()`. Les liens d'invitation des Prospects portent `?src=invitation`. DEMANDE NON SATISFAITE : collection `demand_signals` (comptage PAR JOUR, jamais d'IP / appareil / compte ; texte réduit par `normDemandText`) alimentée par l'annuaire (`noteDirectorySearch` : une seule recherche comptée quand on tape lettre par lettre, empreinte éphémère en mémoire seulement ; ignoré avec promo/prix/note/à distance et sans q ni catégorie) et par Jérémie (métier demandé sans aucun prestataire visible, le métier seulement). Devis sans prestataire lus dans `partner_requests` (`no_transfer_candidates_at`, transfert `no_candidates` / `none_accepted`). Décrit dans confidentialite.html et cookies.html. Test : scratchpad `growth_test.js` (33 vérifs) + aperçu `growth_preview.js`.
- AGENT « ANALYSE DE LA SEMAINE » (admin → Croissance, 2026-12-01) : `POST /api/admin/growth/analysis {days}` lance en TÂCHE DE FOND (202 ; 409 si une analyse tourne déjà ; 503 `no_api_key` sans `ANTHROPIC_API_KEY`) `aiService.analyzeGrowth` (SDK officiel, `claude-opus-5-5`, effort high, réflexion adaptative, sortie structurée `Growth.ANALYSIS_SCHEMA`, `fallbacks: 'default'`, délai 10 min) ; `GET /api/admin/growth/analysis[?id=]` = dernière analyse + historique (20, collection `growth_analyses`) ; « en cours » depuis 30 min = interrompue. Jamais dans la requête HTTP (délai Cloudflare 100 s). L'IA reçoit UNIQUEMENT le rapport agrégé (`_compactForAnalysis` : aucun nom, e-mail ni identifiant) balisé `<donnees_croissance>` (mots tapés par le public = données, jamais consignes) + les actions de l'analyse précédente. Elle RÉDIGE seulement (3 actions + brouillons à copier) ; règles du prompt `buildAnalysisSystemPrompt()` : aucune réduction / gratuité / argent promis, push et e-mails promo seulement dans le circuit opt-in, prospection avec « STOP », aucun chiffre interne dans un brouillon public, liens avec `?src=`. Tenir ces faits à jour comme pour l'agent de contact. `cleanAnalysis` ramène toute valeur hors liste. Tests : scratchpad `analysis_test.js` (16 vérifs, faux appel IA) ; aperçu `growth_preview.js`.
- OUTILS MARKETING (admin → Croissance, 2026-12-01) : une carte regroupe Messages LinkedIn, Réponses aux contacts (pastille = messages `unread`, ouvre Messages sur « Non lus »), Prospects, Événements, Annonces dans l'app, Notifications d'offres, Campagnes. MESSAGES LINKEDIN : `linkedin-prospecting.html` n'est plus qu'un renvoi vers `admin.html#linkedin` (lien direct géré dans le routeur de hash d'admin.html, comme `#croissance`). L'ancien assistant décrivait l'ANCIENNE activité (coaching financier en 2-4 jours, production média) et appelait un modèle daté en HTTP direct : `POST /api/admin/linkedin/generate-message` passe maintenant par `Growth.buildLinkedInRequest` (objectifs `connexion` ≤ 200 caractères, `entreprise_cliente`, `prestataire`, `partenariat`, `relance` ; profil balisé `<profil_prospect>` = donnée) + `aiService.draftLinkedInMessage` (SDK, `claude-opus-5-5`, effort low). Les faits GENESIS des agents marketing sont dans UNE fonction : `Growth.genesisFacts()` — la mettre à jour à chaque changement d'offre (commission, inscription, parrainage…). Test : scratchpad `linkedin_test.js` (11 vérifs).
- EXPERT MARKETING (admin → Croissance, 2026-12-01, demande FA GENESIS) : la carte d'analyse a 3 onglets = 3 `kind` de `POST /api/admin/growth/analysis` : `weekly` (3 actions), `content` (plan de contenu : 5 contenus scénarisés — carrousel slide par slide, reel motion design / vidéo scène par scène, voix off, légende, direction visuelle, production, créneau, indicateur ; 90 jours de besoins par défaut ; `focus` = public privilégié ; les titres du plan précédent sont fournis pour ne pas se répéter), `question` (conseil sur une question libre balisée `<question_equipe>`, effort medium). `GET ?kind=` = historique par onglet ; une seule demande à la fois, tous onglets confondus. Rôle commun `Growth.expertPersona()` (directeur marketing Harvard / HEC — rôle INTERNE, jamais revendiqué dans un contenu public) + `genesisFacts()` + `contentRules()` (vrais besoins avec preuve, sinon `evidence: 'hypothese'` ; ni réduction ni chiffre interne ; ni faux avis ni faux témoignage ; médias de prestataires seulement avec accord ; musique libre de droits ; pas d'événement ou de date inventés ; pas de compte « association » dans l'app). BESOINS RÉELS : `Growth.buildNeedsDigest` / `buildGrowthNeeds(days)` = clients par public, demandes (commandes payées + devis) par public × métier, prestations les plus demandées (intitulé du prestataire seulement, JAMAIS la description d'une demande), matière visuelle par métier (portfolio public via `isPortfolioExternalLink` + `imageIsPublic`, avis ≥ 4★). `aiService.analyzeGrowth` est en STREAMING (`beta.messages.stream(...).finalMessage()`, 32 000 jetons max) : sans streaming, le SDK refuse un max_tokens élevé. Tests : scratchpad `expert_test.js` (20) + `sdk_stream_test.js` (vrai SDK contre une fausse API).
- COMPTES DE TEST (2026-12-01) : FA GENESIS a créé des comptes clients/prestataires pour tester les parcours ; sans exclusion, l'expert marketing prenait ces essais pour de « vrais besoins » (« 2 devis Marketeur (DP) - Standard »). `is_test: true` (+ `test_marked_at`) sur `users[]` / `partners[]`, posé UNIQUEMENT par l'admin (Croissance › Comptes de test ; `GET/POST /api/admin/test-accounts`). `Growth.excludeTestAccounts` (via `_growthSource()`) retire de TOUT Croissance et de l'expert ces comptes, leurs commandes (client OU prestataire de test), devis et avis (`reviewsOf` filtré sur userEmail/client_email/reviewer_email) ; le rapport renvoie `test_accounts` (nombre d'exclusions) et l'expert le reçoit. Jérémie ne compte pas de « demande non satisfaite » pour un compte de test (`opts.noDemandSignal`). Les recherches de l'annuaire sont anonymes : impossible de les filtrer. `Growth.suggestTestAccounts` = SUGGESTIONS seulement (même adresse e-mail de base ou qui se prolonge, même téléphone, même nom), jamais de marquage automatique. Le tableau de bord (`/api/admin/stats`) et l'annuaire ne sont PAS concernés : un prestataire de test actif reste visible des clients (à désactiver). Toute NOUVELLE statistique de Croissance doit partir de `_growthSource()`. Test : scratchpad `testacc_test.js` (15).
- PARCOURS DES VISITEURS SANS COMPTE + LIENS DE SUIVI (2026-12-01) : `Growth.buildGuestJourney` (dans `buildReport` → `guest_journey`) transforme `guest_visits` en entonnoir par ÉTAPE LA PLUS AVANCÉE atteinte (aucun ordre d'écrans n'est enregistré) : clients = entrés → prestataires regardés (explorer/prestataires/Jérémie) → fiche ouverte (`provider_profile`) → devis/contact tenté → inscription ouverte → compte créé ; prestataires (entrée « Je propose mes services ») = entrés → espace prestataire → inscription ouverte → compte. Les appareils `outcome: 'login'` (compte existant) sont exclus. Carte « Parcours des visiteurs sans compte » dans Croissance ; transmis à l'expert (`parcours_des_visiteurs_sans_compte`) avec la consigne `GUEST_CTA_RULE` : l'appel à l'action des contenus s'adapte au `biggest_drop`. Tout nouvel événement invité (`_gvAction`) qui marque une étape doit être ajouté à `_gvDepthClient` / `_gvDepthPartner`. Outil « Liens de suivi » (Croissance › Outils marketing) : liens `fagenesis.com/?src=<canal>` et `partner-register.html?src=<canal>` à copier ; canal `flyer` (flyer, affiche, qr…) ajouté à `channelOf`. Test : scratchpad `journey_test.js` (8).
- « COMMENT AVEZ-VOUS CONNU GENESIS ? » (2026-12-01, texte validé par FA GENESIS, cases à cocher demandées) : composant partagé `heard-from.js` (`<div data-heard-from id>` → rendu auto ; `HeardFrom.read(id)` / `HeardFrom.attach(body, id)`), facultatif, plusieurs cases possibles, « Autre » ouvre un champ OBLIGATOIRE dès qu'il est coché (message « Précisez comment vous avez connu GENESIS. »). Présent dans les 4 inscriptions : app client (`#reg-heard`, contrôlé dans `regStepIdentity`), app prestataire (`#ptnr-reg-heard`, `_ptnrRegSubmit`), `register.html` (`#f-heard`, `goStep2`), `partner-register.html` (`#heardFrom` en fin d'étape 1, `goFromStep1`). Corps : `heard_from` (valeurs `Growth.DECLARED_VALUES`) + `heard_from_other` (80 car.). Serveur : `Growth.acquisitionFromSignup` → `acquisition.declared` / `declared_other` (e-mails, liens, numéros retirés). Canal : un `?src=` mesuré ou le site d'origine priment ; sinon la 1re case dans l'ordre affiché (canaux « … (déclaré) »). Croissance affiche les réponses case par case + les textes « Autre » (admin seulement) ; l'expert ne reçoit QUE les comptages. Libellés traduits dans les 9 `app-i18n-<lang>.js` (« Autre » existait déjà) : tout nouveau libellé = nouvelles clés + bump `?v=` des dictionnaires dans app.html, register.html, partner-register.html. Tests : scratchpad `heard_test.js` (14) + `smoke_heard.js` / `smoke_heardapp.js` (navigateur, vrai serveur).
- SIRET « VÉRIFICATION INDISPONIBLE » (2026-12-02) : à l'inscription, l'annuaire officiel peut ne pas répondre (délai de 6 s, quota) → `siret_check.status = 'unavailable'`, qui n'était revérifié que si le prestataire réenregistrait son statut (jamais s'il abandonne). `GET /api/admin/partners/:id/verification` relance `PartnerVerif.checkSiret` quand le résultat est absent ou « unavailable » (au plus une fois toutes les 2 min, relecture des prestataires avant sauvegarde). Test : scratchpad `siret_recheck_test.js`.
- E-MAIL « FINALISEZ VOTRE INSCRIPTION SUR GENESIS » (2026-12-02, texte validé par FA GENESIS) : les rappels de vérification n'étaient que push + in-app, invisibles pour un prestataire qui a quitté l'app sans activer les notifications. `emailService.sendPartnerFinishSignupEmail(partner, { contractSigned, siretPending })` part avec le 1er et le 3e rappel de CHAQUE cycle (`checkPartnerVerificationReminders`), uniquement si le compte est `pending` et le dossier jamais envoyé (`status: 'none'`) — jamais pour un refus ni un compte actif. Variantes : contrat déjà signé → « Il vous reste à envoyer vos justificatifs » ; sans SIRET → « , et votre SIRET dès que vous l'avez reçu ». Bouton « Terminer mon inscription » → `app.html#partner:verification` (relais `/o/` des e-mails). Traduit dans les 9 `app-i18n-dict-<lang>.js`. Compteur `verif_reminders.emails` / `last_email_at`, affiché dans le dossier admin. CALENDRIER SANS SIRET CORRIGÉ : `VERIF_REMINDER_SIRET_GAPS_MS` = écarts [3, 4, 7, 7] jours (= J+3, J+7, J+14, J+21 comme affiché) ; avant, [3, 7, 14, 21] donnait J+3, J+10, J+24, J+45. Les gaps sont TOUJOURS des écarts depuis le rappel précédent. Test : scratchpad `finish_email_test.js` (10).
- RELANCE MANUELLE (2026-12-02, demande FA GENESIS) : bouton « Envoyer l’e-mail de relance maintenant » dans le dossier de vérification admin (compte `pending` + dossier jamais envoyé seulement) → `POST /api/admin/partners/:id/verification/finish-signup-email` (même e-mail validé ; 409 hors de ces conditions). Garde-fou : au plus UN e-mail « Finalisez votre inscription » par 24 h et par prestataire, envoi manuel ET automatique confondus (`verif_reminders.last_email_at`, conservé même quand le cycle de rappels change ; `manual_emails` compté à part). Test : scratchpad `manual_email_test.js` (8).
- RELANCE « VOS CLIENTS NE VOUS VOIENT PAS ENCORE » (2026-12-02, textes validés par FA GENESIS) : un prestataire validé SANS prestation active n'apparaît chez AUCUN client connecté (`scopePartnersForAudience` retire ceux qui n'ont pas d'offre pour le public du client). `checkPartnerServicesReminders` (toutes les heures) : compte `active`, non masqué (`PartnerVerif.isHiddenForVerification(p, now)`), pas de test, aucune prestation `active !== false` → push + in-app (`prestations-rappel`, lien `#partner:prestations`) au lendemain de la validation puis J+3 et J+7 (écarts 1, 2, 4 j), 10 h – 20 h locales, UNE seule série (`partner.services_reminders`), e-mail `sendPartnerAddServicesEmail` avec la 1re et la 3e ; arrêt dès qu'une prestation est en ligne. Prestataires déjà actifs au lancement : série comptée depuis `SERVICES_REMINDER_START` (2026-12-02). `#partner:prestations` (routeur `_handleNotifHash`) ouvre l'accueil prestataire et fait défiler jusqu'à « Mes tarifs & prestations » (`.ptnr-menu-hero`, via `scrollTo` de la destination en attente). Textes traduits dans les 9 `app-i18n-dict-<lang>.js`. Test : scratchpad `services_reminder_test.js` (13).
- DISPENSE DE PREUVE D'IMMATRICULATION (2026-12-02, décision FA GENESIS) : `PartnerVerif.requiredFor(v, p)` (TOUJOURS passer le prestataire) retire `registration` quand `registrationWaived(v, p)` : INDÉPENDANT (`micro`) en France, SIRET `active` et `found` dans l'annuaire, et `nameStrongMatch` = le 1er prénom ET chaque mot du nom du compte figurent dans le nom publié de l'entreprise individuelle (pas les dirigeants). Toujours exigée si non diffusible, nom différent, établissement fermé / introuvable / annuaire indisponible, ou société (Kbis). `partnerView` renvoie `registration_waived` (admin : « Preuve d'immatriculation : non demandée », à vérifier contre le nom de la pièce d'identité). L'ancien `nameMatches` (un seul mot suffit) reste réservé à l'indication « Nom cohérent avec le compte », jamais à une dispense. Guide Jérémie mis à jour. Test : scratchpad `regwaive_test.js` (12).

## Site vitrine (index.html) : effets de zoom au défilement (2026-12-02, branche effets-zoom-immersifs)
- Classes `zoom-hero` (bloc des téléphones du hero), `zoom-espaces` / `zoom-espaces-2` (cartes Espaces), `zoom-feat` (visuels Fonctionnalités, zoom sur l'`img`), `zoom-dl` (halo de Télécharger) : retirer la classe = effet coupé ; `--zf` (1, 0,5 sous 768 px, 0 = tout coupé) règle l'amplitude.
- Moteur : `animation-timeline` (CSS pur) sous `@supports` ; sinon repli JS (`html.zfx-fallback`, IntersectionObserver + `--zp` mis à jour au défilement par requestAnimationFrame, will-change seulement pendant l'effet). `?zfx=fallback` force le repli pour tester. Rien sous `prefers-reduced-motion: reduce`.
- Animer `scale` (propriété individuelle) plutôt que `transform` sur un élément qui a déjà un transform (`.reveal`, `.phone-wrap`, `.dl-glow`) : sinon l'un écrase l'autre.
- PIÈGE : `view()` suit le plus proche ancêtre en `overflow:hidden` (c'est un conteneur de défilement). Sous `#telecharger` (overflow:hidden), le halo suit la timeline nommée de la section (`view-timeline: --zfx-dl`). Une section en fin de page ne peut pas aller jusqu'à « cover 100% » : utiliser `entry 0% contain 100%`.
- `.reveal` n'est masqué que si le JS tourne (`html.js`, posé en tête de page) : sans JS ou avec « réduire les animations », tout est visible directement.
- Test : scratchpad `zoom/zoom_check.js` (Edge sans affichage, un Edge neuf par partie : un onglet finit par ne plus produire d'images après beaucoup de captures).
