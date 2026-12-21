'use strict';
// ============================================================================
// COMPTES VITRINE (marketing, 2026-12-17, demande FA GENESIS)
// ----------------------------------------------------------------------------
// Trois comptes clients (étudiant, particulier, entreprise) au niveau maximal
// (Générateur), pour montrer toutes les fonctionnalités dans les contenus des
// réseaux sociaux. Créés UNIQUEMENT par l'admin (Croissance › Comptes de test).
// - Aucune fausse activité ENREGISTRÉE : pas de commande, d'avis ni de parrainage
//   dans les données réelles (Hall of Fame, notes des prestataires, Finance restent
//   vrais). Le niveau vient d'un bonus QG réservé à ces comptes (`showcase: true`).
// - ACTIVITÉ DE DÉMONSTRATION (2026-12-17, demande FA GENESIS : « il ne faut pas que
//   Jérémie dise que je n'ai pas encore commandé ») : `DEMO` = un profil type par
//   compte (prestations finalisées, prestataires différents, parrainages, habitudes,
//   projets en cours), LU À LA VOLÉE par les compteurs du client (missions, niveaux,
//   Jérémie) via `demoFor(user)` — jamais écrit dans orders / reviews / users.
//   Aucun nom de prestataire réel n'y figure : seulement des métiers.
// - Toujours `is_test` : exclus de Croissance, de l'expert marketing et des
//   chiffres de Finance.
// - Mots de passe générés au serveur, montrés UNE fois à l'admin, jamais
//   écrits dans le code (dépôt public) ni dans les journaux.
// ============================================================================
var crypto = require('crypto');

var SHOWCASE_QG_BONUS = 1000; // + 40 de bienvenue = 1 040 QG ≥ 1 000 (Générateur)
var DOMAIN = 'fagenesis.com';
var ACCOUNTS = [
    { key: 'etudiant',    label: 'Étudiant',    email: 'vitrine.etudiant@' + DOMAIN,    prenom: 'Léa',     nom: 'Vitrine' },
    { key: 'particulier', label: 'Particulier', email: 'vitrine.particulier@' + DOMAIN, prenom: 'Hugo',    nom: 'Vitrine' },
    { key: 'entreprise',  label: 'Entreprise',  email: 'vitrine.entreprise@' + DOMAIN,  prenom: 'Camille', nom: 'Vitrine', companyName: 'Entreprise Vitrine' }
];

// Sans caractères ambigus (0/O, 1/l/I) : facile à recopier sur un téléphone.
var ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function generatePassword() {
    var out = '';
    var bytes = crypto.randomBytes(32);
    for (var i = 0; out.length < 16; i++) {
        var b = bytes[i % bytes.length];
        if (b >= 256 - (256 % ALPHA.length)) { bytes = crypto.randomBytes(32); i = -1; continue; }
        out += ALPHA[b % ALPHA.length];
    }
    // 4 groupes de 4 : lisible, 16 caractères aléatoires (~92 bits)
    return out.slice(0, 4) + '-' + out.slice(4, 8) + '-' + out.slice(8, 12) + '-' + out.slice(12, 16);
}

// Profils de démonstration. Missions : 10 prestations (ten_orders), 3 prestataires
// différents (multi_collab), 50 filleuls actifs (ref1 … ref50), 1 événement : toutes
// accomplies. Catégories = valeurs de PARTNER_TYPES (server.js).
var DEMO = {
    etudiant: {
        orders: 12, partners: 5, referrals: 50, events: 1,
        categories: ['photographer', 'graphiste', 'videographer'],
        habits: { totalOrders: 12, recentCount: 4, daysSinceLast: 9, avgGapDays: 21, avgValue: 95 },
        projects: [
            'Commande en cours : Shooting photo portrait professionnel (Photographe), acompte paye',
            'Demande de devis : Montage video pour un projet etudiant (Videaste) (proposition recue, a examiner)'
        ]
    },
    particulier: {
        orders: 15, partners: 6, referrals: 50, events: 1,
        categories: ['photographer', 'animateur_evenementiel', 'videographer'],
        habits: { totalOrders: 15, recentCount: 5, daysSinceLast: 6, avgGapDays: 18, avgValue: 180 },
        projects: [
            'Commande en cours : Animation DJ pour un anniversaire (Animateur / Evenementiel), acompte paye',
            'Demande de devis : Video souvenir de l\'evenement (Videaste) (proposition recue, a examiner)'
        ]
    },
    entreprise: {
        orders: 24, partners: 9, referrals: 50, events: 1,
        categories: ['community_manager', 'graphiste', 'developpeur_web'],
        habits: { totalOrders: 24, recentCount: 8, daysSinceLast: 4, avgGapDays: 11, avgValue: 650 },
        projects: [
            'Commande en cours : Gestion des reseaux sociaux, 1 mois (Community Manager), acompte paye',
            'Commande en cours : Refonte du site vitrine (Developpeur Web), acompte paye',
            'Demande de devis : Shooting produits pour le catalogue (Photographe) (proposition recue, a examiner)'
        ]
    }
};
// ── PRESTATAIRES VITRINE (2026-12-21) : un indépendant / freelance et une entreprise, pour filmer
// l'espace prestataire. Jamais proposés aux clients (partnerIsListed les exclut), toujours is_test,
// badge Élite lu à la volée (getPartnerBadge), aucune mission, avis ni versement enregistrés.
var PARTNER_ACCOUNTS = [
    { key: 'freelance', label: 'Indépendant / freelance', email: 'vitrine.freelance@' + DOMAIN, prenom: 'Inès', nom: 'Vitrine',
      partner_type: 'photographer', city: 'Montpellier', legal_profile: 'micro', business_kind: 'independent',
      bio: 'Photographe indépendante : portraits, reportages d’événements et photos de produits. Livraison rapide, retouches incluses.',
      services: [
        { label: 'Shooting portrait professionnel', price: 150, audience: 'particulier', description: 'Séance de 1 h, 10 photos retouchées livrées en haute définition.', features: ['1 h de séance', '10 photos retouchées', 'Livraison sous 5 jours'], payment_mode: 'deposit_balance', deposit_pct: 30 },
        { label: 'Portrait étudiant (CV et LinkedIn)', price: 80, audience: 'etudiant', description: 'Un portrait soigné pour votre CV et vos réseaux professionnels.', features: ['30 min de séance', '5 photos retouchées'], payment_mode: 'single' },
        { label: 'Reportage événement d’entreprise', price: 450, audience: 'entreprise', description: 'Couverture photo de votre événement, galerie livrée sous 7 jours.', features: ['Jusqu’à 3 h', '60 photos retouchées', 'Galerie en ligne'], payment_mode: 'deposit_balance', deposit_pct: 30 }
      ] },
    { key: 'agence', label: 'Entreprise', email: 'vitrine.agence@' + DOMAIN, prenom: 'Nora', nom: 'Vitrine',
      partner_type: 'community_manager', city: 'Paris', legal_profile: 'company', business_kind: 'company', company: 'Agence Vitrine', representative: 'Nora Vitrine',
      bio: 'Agence de communication : gestion des réseaux sociaux, identité visuelle et sites vitrines pour les petites entreprises.',
      services: [
        { label: 'Gestion de vos réseaux sociaux (1 mois)', price: 650, audience: 'entreprise', description: 'Calendrier éditorial, création des publications et suivi des résultats.', features: ['12 publications', 'Calendrier éditorial', 'Bilan mensuel'], payment_mode: 'installments', installment_count: 2 },
        { label: 'Identité visuelle complète', price: 900, audience: 'entreprise', description: 'Logo, couleurs, typographies et kit réseaux sociaux.', features: ['Logo et déclinaisons', 'Charte graphique', 'Kit réseaux sociaux'], payment_mode: 'deposit_balance', deposit_pct: 40 },
        { label: 'Pack réseaux sociaux pour particuliers', price: 200, audience: 'particulier', description: 'Un profil professionnel clair et cohérent sur 2 réseaux.', features: ['Optimisation de 2 profils', '5 visuels'], payment_mode: 'single' },
        { label: 'Audit de présence en ligne', price: 0, pricing_type: 'quote', audience: 'entreprise', description: 'Analyse de votre présence en ligne et plan d’action sur devis.', features: [], payment_mode: 'single' }
      ] }
];
var PARTNER_EMAILS = PARTNER_ACCOUNTS.map(function (a) { return a.email; });
function isShowcasePartnerEmail(email) { return PARTNER_EMAILS.indexOf(String(email || '').toLowerCase()) !== -1; }
// Prestataire RÉELLEMENT marqué vitrine par l'admin (drapeau + adresse vitrine).
function isShowcasePartner(p) { return !!p && p.showcase === true && isShowcasePartnerEmail(p.email); }

function applyShowcasePartner(p, def, nowIso, termsVersion, contractVersion) {
    p.showcase = true; p.showcase_key = def.key; p.is_test = true;
    if (!p.test_marked_at) p.test_marked_at = nowIso;
    p.accountStatus = 'active';
    p.partner_type = def.partner_type; p.city = def.city; p.bio = def.bio; p.country = 'France';
    p.company = def.company || '';
    p.contract_signed = true; p.contract_signed_at = p.contract_signed_at || nowIso; p.contract_version = contractVersion;
    p.commission_terms_accepted_at = p.commission_terms_accepted_at || nowIso; p.commission_terms_version = termsVersion;
    p.verification_grandfathered = true;
    p.verification = { status: 'verified', docs: {}, legal_profile: def.legal_profile, business_kind: def.business_kind, level: 'business',
        company_name: def.company || undefined, representative: def.representative || undefined, siret_check: { status: 'showcase' }, verified_at: p.verification && p.verification.verified_at || nowIso };
    p.updatedAt = nowIso;
    return p;
}
function newPartner(def, id, hashedPassword, nowIso, svcId, termsVersion, contractVersion) {
    var p = {
        id: id, prenom: def.prenom, nom: def.nom, email: def.email, telephone: '', password: hashedPassword,
        partner_type: def.partner_type, partner_type_other: '', services: def.services.map(function (s) {
            return { id: svcId(), category: def.partner_type, label: s.label, description: s.description, price: s.price, pricing_type: s.pricing_type || 'fixed', active: true,
                audience: s.audience, discount_pct: null, discount_ends_at: null, discount_since: null, image: '', features: (s.features || []).slice(),
                payment_mode: s.payment_mode || 'single', deposit_pct: s.deposit_pct || null, installment_count: s.installment_count || null };
        }),
        sessionToken: null, founderBadge: false, referredBy: null, createdAt: nowIso, lastLogin: null, createdBy: 'showcase', signup_flags: []
    };
    return applyShowcasePartner(p, def, nowIso, termsVersion, contractVersion);
}

var EMAILS = ACCOUNTS.map(function (a) { return a.email; });

// Test rapide (aucune lecture de fichier) : l'adresse est-elle celle d'un compte vitrine ?
function isShowcaseEmail(email) { return EMAILS.indexOf(String(email || '').toLowerCase()) !== -1; }

// Profil de démonstration d'un compte RÉELLEMENT marqué vitrine par l'admin (`showcase: true`
// + adresse vitrine) ; null pour tout autre compte, même inscrit avec une adresse vitrine.
function demoFor(user) {
    if (!user || user.showcase !== true || !isShowcaseEmail(user.email)) return null;
    var key = user.showcase_key || (ACCOUNTS.filter(function (a) { return a.email === String(user.email).toLowerCase(); })[0] || {}).key;
    var d = DEMO[key];
    if (!d) return null;
    return {
        key: key, orders: d.orders, partners: d.partners, referrals: d.referrals, events: d.events,
        categories: d.categories.slice(),
        habits: Object.assign({ topCategories: d.categories.slice() }, d.habits),
        projects: d.projects.slice()
    };
}

function bonusFor(user) { return user && user.showcase === true ? SHOWCASE_QG_BONUS : 0; }

// Champs propres à un compte vitrine (création ou remise à niveau d'un compte existant).
// studentValidUntil(iso) vient de client-company.js (fin d'année scolaire).
function applyShowcase(user, def, nowIso, studentValidUntil) {
    user.showcase = true;
    user.showcase_key = def.key;
    user.is_test = true;
    if (!user.test_marked_at) user.test_marked_at = nowIso;
    user.accountType = def.key;
    if (def.key === 'etudiant') {
        user.student_status = 'verified';
        user.student_verified_at = nowIso;
        user.student_verified_until = studentValidUntil ? studentValidUntil(nowIso) : null;
        user.student_renewal_pending = false;
        user.student_expired_at = null;
        user.student_reject_reason = '';
    } else {
        user.student_status = null;
    }
    if (def.key === 'entreprise') {
        if (!user.company || !user.company.name) {
            user.company = { country: 'FR', name: def.companyName, siret: '', siren: '', registration_number: '', check: { status: 'showcase' }, updated_at: nowIso };
        }
    } else {
        user.company = null;
    }
    user.accountStatus = 'active';
    user.updatedAt = nowIso;
    return user;
}

function newUser(def, id, hashedPassword, nowIso, studentValidUntil, welcomeQG) {
    var u = {
        id: id,
        prenom: def.prenom,
        nom: def.nom,
        email: def.email,
        telephone: null,
        password: hashedPassword,
        accountType: def.key,
        offre: null, activeOfferId: null, productType: null,
        paymentStatus: 'registered',
        payments: [],
        favoris: [],
        referredBy: null,
        referralBonusQG: welcomeQG,
        referral_discount: null,
        sessionToken: null,
        signup_flags: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLogin: null
    };
    return applyShowcase(u, def, nowIso, studentValidUntil);
}

module.exports = {
    SHOWCASE_QG_BONUS: SHOWCASE_QG_BONUS,
    ACCOUNTS: ACCOUNTS,
    generatePassword: generatePassword,
    bonusFor: bonusFor,
    DEMO: DEMO,
    isShowcaseEmail: isShowcaseEmail,
    demoFor: demoFor,
    applyShowcase: applyShowcase,
    newUser: newUser,
    PARTNER_ACCOUNTS: PARTNER_ACCOUNTS,
    isShowcasePartner: isShowcasePartner,
    applyShowcasePartner: applyShowcasePartner,
    newPartner: newPartner
};
