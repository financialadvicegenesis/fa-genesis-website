# Commission selon le type de client (branche `commission-par-type-de-client`)

## Barème
| Client qui paie | Commission | Net du prestataire |
|---|---|---|
| Étudiant (vérification étudiante valide) | 5 % | 95 % |
| Particulier | 10 % | 90 % |
| Entreprise | 15 % | 85 % |

- Source unique : `server/commission-rates.json` (aucun taux en dur ailleurs).
- Logique : `server/commission.js` (`clientTypeFor`, `pctFor`, `split`).
- Un étudiant non vérifié ou dont la vérification a expiré, un compte sans statut : **particulier (10 %)**.
- Le taux est figé sur le dispatch (`partner_pct`, `commission_pct`, `client_type`) au moment du paiement : tous les versements (une fois, acompte + solde, plusieurs fois, coworking) l'utilisent.
- Arrondis : la commission est arrondie au centime ; le net est le complément (commission + net = montant, toujours).

## Où le 5 % était codé, calculé ou affiché (inventaire)
**Calcul** : `server/server.js` (`GENESIS_TIER_BENEFITS.commissionPct`, création du dispatch, versements par étape, aperçu du Wallet, retraits admin, stats admin, contrat signé), `server/services/marketplace-payment-service.js` (`PLATFORM_COMMISSION_RATE`, `calculateSplit`, config par défaut), valeur de repli « 75 % » dans trois fonctions de versement.
**Contrats** : `server/contracts.js` (article 3, encadré « Commission », PDF), `partner-register.html` (conditions de partenariat et case à cocher).
**Textes affichés** : `index.html` (bandeau, 2 fois), `signup-chooser.js`, `admin.html` (carte Commission, 2 messages de prospection, libellé des retraits), `server/server.js` (prompt de Jérémie, instructions du connecteur Claude, guide prestataire), `server/growth.js` (faits GENESIS, prospection).
**Traductions** : `app-i18n-<langue>.js` (site et app) et `app-i18n-dict-<langue>.js` (contrats, serveur), 9 langues.
**Base de données** : aucune colonne dédiée ; le taux est porté par chaque dispatch.
**Pas de mention de la commission** dans `conditions-generales.html`, la FAQ, le chatbot ni l'e-mail de bienvenue : rien à changer.

## Contrat de partenariat v8 (À FAIRE VALIDER PAR UN JURISTE)
Version 8 : article 3 = commission selon le type de client, taux indiqué avant l'acceptation d'une mission. Les versions 4 à 7 restent figées (« commission fixe de 5 % »).
**Point juridique** : les prestataires qui ont déjà signé v4 à v7 ont accepté une commission fixe de 5 %. Le juriste doit dire si un simple message d'information suffit ou s'il faut une nouvelle acceptation.

## Message d'information aux prestataires déjà inscrits (non envoyé)
> GENESIS s'ouvre aux étudiants, aux particuliers et aux entreprises, et la commission s'adapte à chaque clientèle : 5 %, 10 % ou 15 %.

## Textes à relire
- Article 3 v8 (`PARTNERSHIP_V8_ART3` dans `server/contracts.js`) et encadré « Commission » : à valider par un juriste.
- `partner-register.html` : clause 1 et case à cocher : à valider par un juriste.
- Bandeau du site : « Commission de 5 à 15 % selon le client, sans abonnement ».
- Écran prestataire avant d'accepter une mission : « Montant payé par le client / Commission GENESIS (x %) / Votre net ».
- Traductions des 9 langues : à relire par un locuteur si possible.

## Passage du 5 % au barème : préavis et acceptation (2026-12-21)
Les prestataires qui ont signé v4 à v7 ont accepté « 5 % fixe » ; l'article 5 leur promet un préavis de 30 jours pour tout changement tarifaire majeur. Mécanisme construit :
- **Date d'entrée en vigueur** : `effective_from` dans `server/commission-rates.json` (`null` tant qu'elle n'est pas fixée). Sans date, TOUT le monde reste à `legacy_pct` (5 %).
- **Taux par prestataire** : le barème s'applique seulement si la date est passée ET si le prestataire a accepté (`commission_terms_accepted_at`). Après la date, un prestataire qui n'a pas accepté n'est plus proposé aux clients (`partnerIsListed` → `Commission.pausedForTerms`), donc aucune nouvelle mission à 5 % : il revient dès l'acceptation. Les missions déjà créées gardent leur taux (figé sur le dispatch). Au 2026-12-21 aucun prestataire n'a encore de mission (confirmé par l'utilisateur). Date recommandée : 25 janvier 2027.
- **Acceptation** : en signant le contrat v8 (nouveaux inscrits) ou par la bannière « J'accepte la nouvelle commission » de l'espace prestataire (`POST /api/partner/commission-terms/accept`, refusé si le contrat n'est pas signé). La bannière n'apparaît que si une date est fixée.
- **Suivi admin** : Prestataires → puces « Barème accepté / non accepté », étiquette sur la fiche, ligne de synthèse (date, acceptations, qui reste à 5 %) via `GET /api/admin/commission-terms`.
- **Mise en service** : fixer `effective_from` (≥ 30 jours après l'envoi du préavis), envoyer le préavis (`docs/preavis-commission-email.md`, brouillon non envoyé), puis fusionner. Ne rien déployer sans accord.

### Envoi automatique du préavis (2026-12-21)
- `notice_send_at` dans `server/commission-rates.json` (vide = aucun envoi). À partir de cette heure, une tâche (toutes les 10 min) envoie l'e-mail à chaque prestataire actif ayant signé, une seule fois (`commission_notice_sent_at`, posé seulement après succès ; un échec est retenté), avec une notification dans l'application. Le texte de l'article 3 est dans l'e-mail (support durable).
- La bannière offre « Lire l'article 3 » et « Lire le contrat complet » (v8, lecture seule : `GET /api/partner/contract/partnership?version=v8-2026`).
- L'admin voit « préavis : N envoyé(s) » ou « aucun envoi programmé ».
- La trace d'acceptation est `commission_terms_accepted_at` + `commission_terms_version` (pas de contrat v8 signé à part).
