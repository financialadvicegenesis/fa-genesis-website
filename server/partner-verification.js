// ============================================================
// FA GENESIS - Vérification des prestataires (2026-11-10)
// ============================================================
// Avant : un prestataire s'inscrivait sans aucun justificatif ; un clic « Approuver » dans l'admin
// le rendait visible des clients. Maintenant, chaque prestataire choisit son statut légal et
// envoie ses justificatifs (pièce d'identité + selfie avec la pièce pour tous) ; l'admin les
// examine avant de le rendre visible.
//
// Statuts légaux (pas de « profil étudiant » : un étudiant doit être micro-entrepreneur, et le
// public visé — étudiants, particuliers, entreprises — se règle prestation par prestation) :
//   micro   : indépendant / micro-entrepreneur établi en France → SIRET + preuve d'immatriculation
//   company : entreprise / société établie en France → SIRET + Kbis de moins de 3 mois
//   foreign : professionnel établi hors de France → immatriculation locale + document officiel,
//             ou, sans immatriculation, une preuve d'activité (badge « Identité vérifiée » seul)
//
// Ce module ne touche à aucun fichier : logique pure + appel à l'annuaire officiel des
// entreprises (recherche-entreprises.api.gouv.fr, gratuit, sans clé), utilisé par server.js.

var LEGAL_PROFILES = ['micro', 'company', 'foreign'];
// identity = recto (ou page photo du passeport), identity_back = verso d'une carte, face_video =
// vidéo du visage qui tourne la tête (preuve qu'une vraie personne est devant la caméra, 2026-11-11).
// selfie = ancien « selfie avec la pièce », encore accepté pour les dossiers commencés avant.
var DOC_KINDS = ['identity', 'identity_back', 'face_video', 'selfie', 'registration', 'activity'];
var ID_TYPES = ['id_card', 'residence_permit', 'passport'];
var VIDEO_KINDS = ['face_video'];
// Pays où le SIRET existe (France métropolitaine + départements et collectivités d'outre-mer).
var SIRET_COUNTRIES = ['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'PM', 'BL', 'MF'];
var DOC_MAX_BYTES = 10 * 1024 * 1024;
var VIDEO_MAX_BYTES = 60 * 1024 * 1024;
function isVideoKind(kind) { return VIDEO_KINDS.indexOf(kind) !== -1; }
function maxBytesFor(kind) { return isVideoKind(kind) ? VIDEO_MAX_BYTES : DOC_MAX_BYTES; }
var DEADLINE_DAYS = 30;

function usesSiret(country) {
    return SIRET_COUNTRIES.indexOf(String(country || '').toUpperCase()) !== -1;
}

function cleanSiret(v) {
    return String(v == null ? '' : v).replace(/[\s.\-]/g, '');
}

// Clé de contrôle du SIRET (algorithme de Luhn). Exception : les établissements de La Poste
// (SIREN 356000000), dont la somme des chiffres doit être un multiple de 5.
function isValidSiret(v) {
    var s = cleanSiret(v);
    if (!/^\d{14}$/.test(s)) return false;
    if (s.slice(0, 9) === '356000000') {
        var t = 0;
        for (var j = 0; j < 14; j++) t += +s[j];
        return t % 5 === 0;
    }
    var sum = 0;
    for (var i = 0; i < 14; i++) {
        var d = +s[13 - i];
        if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
        sum += d;
    }
    return sum % 10 === 0;
}

// Pièces demandées selon le statut. registered : un professionnel à l'étranger a-t-il une
// immatriculation dans son pays ? opts.idType : passeport = une seule page (pas de verso) ;
// opts.legacySelfie : dossier commencé avec l'ancien selfie → on ne lui redemande rien.
function requiredDocs(profile, registered, opts) {
    opts = opts || {};
    var docs = opts.legacySelfie ? ['identity', 'selfie']
        : ['identity'].concat(opts.idType === 'passport' ? [] : ['identity_back'], ['face_video']);
    if (profile === 'micro' || profile === 'company') docs.push('registration');
    else if (profile === 'foreign') docs.push(registered ? 'registration' : 'activity');
    return docs;
}

// p (le prestataire) : sert à la dispense de preuve d'immatriculation (registrationWaived).
function requiredFor(v, p) {
    v = v || {};
    if (!v.legal_profile) return null;
    var docs = requiredDocs(v.legal_profile, !!v.registered, { idType: v.id_doc_type, legacySelfie: !!(v.docs && v.docs.selfie) });
    if (registrationWaived(v, p)) docs = docs.filter(function(k) { return k !== 'registration'; });
    return docs;
}

// Dispense de preuve d'immatriculation (décision FA GENESIS, 2026-12-02) : INDÉPENDANT en France
// dont le SIRET est EN ACTIVITÉ dans l'annuaire officiel ET dont le nom publié contient le prénom ET
// le nom du compte. Le SIRET est alors relié à la personne par sa pièce d'identité (même nom, vidéo
// du visage) : la preuve n'apporte rien de plus. Toujours exigée si le nom n'est pas publié
// (« non diffusible »), ne correspond pas, ou pour une société (le nom de l'entreprise ne prouve
// pas que la personne en est le représentant : Kbis exigé).
// Preuve d'activité écrite (2026-12-02, décision FA GENESIS) : un texte n'est accepté que s'il contient
// au moins UN lien vérifiable (site, page professionnelle, portfolio…). Avant, 10 caractères suffisaient
// (« Import and export » passait). Même règle dans l'app (_pvActivityTextOk).
var PROOF_LINK_RE = /(https?:\/\/|www\.)[^\s]{3,}|(^|[\s(\[,;:])[a-z0-9][a-z0-9-]{1,62}(\.[a-z0-9-]{1,63})*\.[a-z]{2,24}(\/[^\s]*)?(?=$|[\s),.;:!?\]])/i;
function hasProofLink(text) {
    return PROOF_LINK_RE.test(String(text || ''));
}
function activityTextOk(text) {
    var t = String(text || '').trim();
    return t.length >= 10 && hasProofLink(t);
}

// Signalement admin « Vente de produits ? » (2026-12-02, décision FA GENESIS : GENESIS n'accepte que des
// prestations de service ; un prestataire étranger vendait des pièces auto). INFORMATIF seulement :
// jamais de refus automatique, l'admin décide (« Refuser : activité non éligible »). Renvoie les mots
// relevés dans les textes saisis par le prestataire (métier « Autre », description, prestations,
// raison sociale, preuve d'activité).
var PRODUCT_SALE_PATTERNS = [
    ['import-export', /\bimport[\s\/-]*export\b/],
    // Pas « importer / exporter » (« exporter vos vidéos »), ni « e-commerce / boutique en ligne »
    // (un développeur web en crée), ni « en gros » (« gros plan ») : trop de faux signaux.
    ['import', /\bimport(?:ation|ations|ateur|ateurs|atrice)?\b/],
    ['export', /\bexport(?:ation|ations|ateur|ateurs|atrice)?\b/],
    ['revente', /\brevente\b|\brevendeu(?:r|se)s?\b|\breseller\b|\bresell(?:ing)?\b/],
    ['grossiste', /\bgrossistes?\b|\bwholesale(?:r)?\b/],
    ['vente de produits', /\bvente (?:de|des) (?:produits|articles|marchandises|vetements|pieces|accessoires)\b/],
    ['dropshipping', /\bdropshipping\b/],
    ['pièces détachées', /\bpieces? (?:detachees|auto|automobiles?)\b|\bspare parts\b|\bcar parts\b/],
    ['marchandises', /\bmarchandises?\b|\bnegoce\b|\bgoods\b|\btrading company\b/],
    ['استيراد / تصدير', /استيراد|تصدير/],
    ['قطع غيار', /قطع غيار/]
];
function productSaleSignals(p) {
    if (!p) return [];
    var v = p.verification || {};
    var parts = [p.partner_type_other, p.secondary_type_other, p.bio, p.description, p.entreprise, p.company, p.company_name,
        v.company_name, v.activity_proof];
    (Array.isArray(p.services) ? p.services : []).forEach(function(s) {
        if (s) parts.push(s.label, s.name, s.title, s.description);
    });
    var hay = parts.filter(function(x) { return typeof x === 'string' && x; }).join(' \n ')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!hay) return [];
    var out = [];
    PRODUCT_SALE_PATTERNS.forEach(function(x) {
        if (x[1].test(hay) && out.indexOf(x[0]) === -1) out.push(x[0]);
    });
    if (out.indexOf('import-export') !== -1) out = out.filter(function(w) { return w !== 'import' && w !== 'export'; });
    return out;
}

function registrationWaived(v, p) {
    v = v || {};
    if (v.legal_profile !== 'micro' || !v.siret) return false;
    var c = v.siret_check;
    if (!c || !c.found || c.status !== 'active') return false;
    return nameStrongMatch(c, p) === true;
}
// Correspondance STRICTE avec le nom publié de l'entreprise individuelle (et non les dirigeants) :
// le premier prénom ET chaque mot du nom (2 lettres et plus) doivent y figurer. null si non publié.
function nameStrongMatch(check, person) {
    if (!check || !check.found || !person) return null;
    var hay = _norm(check.name || '');
    if (!hay || /NON DIFFUSIBLE/.test(hay)) return null;
    var first = _norm(person.prenom || '').split(' ').filter(Boolean)[0] || '';
    var last = _norm(person.nom || '').split(' ').filter(function(w) { return w.length >= 2; });
    if (first.length < 2 || !last.length) return false;
    var padded = ' ' + hay + ' ';
    return padded.indexOf(' ' + first + ' ') !== -1 && last.every(function(w) { return padded.indexOf(' ' + w + ' ') !== -1; });
}

function _isIndependent(v) {
    if (!v) return false;
    var k = v.business_kind || (v.legal_profile === 'company' ? 'company' : (v.legal_profile ? 'independent' : ''));
    return k === 'independent';
}
// Niveau de badge obtenu une fois le dossier validé.
function levelFor(v) {
    if (!v) return null;
    // Un indépendant / particulier n'a jamais le badge « Entreprise vérifiée » (2026-12-23) : seule une entreprise l'obtient.
    if (_isIndependent(v)) return 'identity';
    if (v.legal_profile === 'foreign' && !v.registered) return 'identity';
    return 'business';
}

// Nettoie et contrôle le statut déclaré (inscription ou envoi du dossier).
// Retour : { ok:true, data } ou { ok:false, error, code }.
function normalizeLegalInfo(body, country) {
    body = body || {};
    var inFrance = usesSiret(country);
    var asked = String(body.legal_profile || '').trim();
    // Profil choisi à l'étape 1 de l'inscription : indépendant / freelance ou entreprise. Hors de
    // France, il est gardé dans business_kind (le statut légal devient « foreign »).
    var kind = (body.business_kind === 'company' || body.business_kind === 'independent') ? body.business_kind
        : (asked === 'company' ? 'company' : ((asked === 'micro' || asked === 'foreign') ? 'independent' : ''));
    var data;
    if (inFrance) {
        if (asked !== 'micro' && asked !== 'company') {
            return { ok: false, code: 'legal_profile_required', error: 'Choisissez votre statut : indépendant / micro-entrepreneur ou entreprise.' };
        }
        data = { legal_profile: asked, business_kind: asked === 'company' ? 'company' : 'independent' };
        var siret = cleanSiret(body.siret);
        if (!/^\d{14}$/.test(siret)) return { ok: false, code: 'siret_format', error: 'Le SIRET doit contenir 14 chiffres.' };
        if (!isValidSiret(siret)) return { ok: false, code: 'siret_invalid', error: 'Ce SIRET n’est pas valide. Vérifiez les 14 chiffres.' };
        data.siret = siret;
    } else {
        if (!kind) return { ok: false, code: 'legal_profile_required', error: 'Choisissez votre profil : indépendant / freelance ou entreprise.' };
        // Une entreprise est forcément immatriculée.
        var registered = kind === 'company' || body.registered === true || body.registered === 'true' || body.registered === 1;
        data = { legal_profile: 'foreign', business_kind: kind, registered: registered };
        if (registered) {
            var num = String(body.registration_number || '').trim().slice(0, 60);
            if (num.length < 3) return { ok: false, code: 'registration_number_required', error: 'Indiquez votre numéro d’immatriculation (par exemple ICE, RCCM ou NIF).' };
            data.registration_number = num;
        }
    }
    if (data.business_kind === 'company') {
        var cname = String(body.company_name || '').trim().slice(0, 120);
        var rep = String(body.representative || '').trim().slice(0, 120);
        if (cname.length < 2) return { ok: false, code: 'company_name_required', error: 'Indiquez la raison sociale de votre entreprise.' };
        if (rep.length < 3) return { ok: false, code: 'representative_required', error: 'Indiquez le nom du représentant légal.' };
        data.company_name = cname;
        data.representative = rep;
    }
    return { ok: true, data: data };
}

function _norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

// Le nom déclaré correspond-il à l'entreprise trouvée ? true / false, ou null si l'annuaire
// ne publie pas le nom (entrepreneur ayant demandé la non-diffusion).
function nameMatches(check, person) {
    if (!check || !check.found) return null;
    var hay = _norm([check.name || ''].concat((check.directors || [])).join(' '));
    if (!hay || /NON DIFFUSIBLE/.test(hay)) return null;
    var words = _norm((person.nom || '') + ' ' + (person.company_name || '')).split(' ').filter(function(w) { return w.length >= 3; });
    if (!words.length) return null;
    return words.some(function(w) { return (' ' + hay + ' ').indexOf(' ' + w + ' ') !== -1; });
}

// Interroge l'annuaire officiel des entreprises. Ne lève jamais d'erreur :
// status = active | closed | not_found | unavailable (réseau, quota…).
function checkSiret(siret, opts) {
    opts = opts || {};
    var s = cleanSiret(siret);
    var now = new Date().toISOString();
    if (!isValidSiret(s)) return Promise.resolve({ status: 'invalid', found: false, checked_at: now });
    var fetchFn = opts.fetch || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return Promise.resolve({ status: 'unavailable', found: false, checked_at: now });
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function() { if (ctrl) ctrl.abort(); }, opts.timeoutMs || 6000);
    var url = 'https://recherche-entreprises.api.gouv.fr/search?q=' + s + '&page=1&per_page=1';
    return Promise.resolve().then(function() {
        return fetchFn(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'GENESIS-verification' }, signal: ctrl ? ctrl.signal : undefined });
    }).then(function(r) {
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
        return r.json();
    }).then(function(j) {
        clearTimeout(timer);
        var u = j && Array.isArray(j.results) ? j.results.find(function(x) { return x && x.siren === s.slice(0, 9); }) : null;
        if (!u) return { status: 'not_found', found: false, checked_at: now };
        var etab = (u.matching_etablissements || []).find(function(e) { return e && e.siret === s; })
            || (u.siege && u.siege.siret === s ? u.siege : null);
        if (!etab) return { status: 'not_found', found: false, checked_at: now };
        var open = etab.etat_administratif === 'A' && u.etat_administratif !== 'C';
        return {
            status: open ? 'active' : 'closed',
            found: true,
            name: String(u.nom_complet || u.nom_raison_sociale || '').slice(0, 160),
            directors: (u.dirigeants || []).slice(0, 6).map(function(d) { return [d.prenoms, d.nom, d.denomination].filter(Boolean).join(' '); }),
            activity: etab.activite_principale || u.activite_principale || '',
            address: String(etab.adresse || '').slice(0, 200),
            created: etab.date_creation || u.date_creation || '',
            individual: !!(u.complements && u.complements.est_entrepreneur_individuel),
            checked_at: now
        };
    }).catch(function() {
        clearTimeout(timer);
        return { status: 'unavailable', found: false, checked_at: now };
    });
}

// Signature réelle du fichier (le type annoncé par le téléphone ne compte pas).
function sniffDocument(buf) {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
    if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (buf.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
    if (buf.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1)$/.test(buf.toString('latin1', 8, 12))) return 'image/heic';
    return null;
}

// Masqué des clients parce que le délai pour envoyer les justificatifs est dépassé ? Un dossier
// envoyé (en cours d'examen) ou validé n'est jamais masqué : le retard de l'équipe ne doit pas
// pénaliser le prestataire.
function isHiddenForVerification(p, nowMs) {
    // Prestataire historique (approuvé avant la vérification, décision du 2026-11-11) : jamais masqué.
    if (!p || p.verification_grandfathered || !p.verification_deadline) return false;
    var st = p.verification && p.verification.status;
    if (st === 'verified' || st === 'submitted') return false;
    var d = Date.parse(p.verification_deadline);
    return !isNaN(d) && (nowMs || Date.now()) > d;
}

// Ce que le client peut savoir : rien d'autre que le niveau de badge.
function publicLevel(p) {
    var v = p && p.verification;
    if (!v || v.status !== 'verified') return null;
    if (v.level_locked && v.level) return v.level;   // imposé par l'admin
    return _isIndependent(v) ? 'identity' : (v.level || levelFor(v));
}

// Vue du dossier renvoyée au prestataire lui-même (jamais les identifiants de fichiers).
function partnerView(p) {
    var v = (p && p.verification) || {};
    var docs = {};
    DOC_KINDS.forEach(function(k) {
        var d = v.docs && v.docs[k];
        if (d) docs[k] = { uploaded_at: d.uploaded_at, content_type: d.content_type, deleted: !!d.deleted };
    });
    var profile = v.legal_profile || null;
    return {
        status: v.status || 'none',
        legal_profile: profile,
        business_kind: v.business_kind || (profile === 'company' ? 'company' : (profile ? 'independent' : null)),
        siret: v.siret || '',
        company_name: v.company_name || '',
        representative: v.representative || '',
        registered: !!v.registered,
        registration_number: v.registration_number || '',
        activity_proof: v.activity_proof || '',
        docs: docs,
        required: requiredFor(v, p),
        registration_waived: registrationWaived(v, p),
        id_doc_type: v.id_doc_type || null,
        siret_status: v.siret_check ? v.siret_check.status : null,
        siret_name: v.siret_check && v.siret_check.found ? v.siret_check.name : '',
        reject_reason: v.status === 'rejected' ? (v.reject_reason || '') : '',
        ineligible_at: v.status === 'ineligible' ? (v.ineligible_at || null) : null,
        submitted_at: v.submitted_at || null,
        verified_at: v.verified_at || null,
        level: publicLevel(p),
        deadline: (p && !p.verification_grandfathered && p.verification_deadline) || null,
        grandfathered: !!(p && p.verification_grandfathered),
        hidden: isHiddenForVerification(p),
        uses_siret: usesSiret(p && p.country),
        // Inscrit sans SIRET (2026-11-26) : à ajouter dans « Vérifier mon compte ».
        siret_pending: !!(v.siret_pending && !v.legal_profile),
        siret_pending_at: v.siret_pending_at || null
    };
}

// ── Ce qui manque à un prestataire pour finir sa vérification (2026-12-20, demande FA GENESIS) ──
// Les relances (notification + e-mail) et l'admin citent EXACTEMENT les éléments manquants (ex. « la
// vidéo de votre visage »), au lieu d'un « envoyez vos justificatifs » général. Ordre = ordre de
// l'écran « Vérifier mon compte ». 'submit' = tout est là, il ne reste qu'à envoyer le dossier.
function _hasDoc(v, k) { var d = v && v.docs && v.docs[k]; return !!(d && d.id && !d.deleted); }
function missingSteps(p) {
    p = p || {};
    var v = p.verification || {};
    var st = v.status || 'none';
    if (st !== 'none' && st !== 'rejected') return [];
    var out = [];
    if (!v.legal_profile) out.push(v.siret_pending ? 'siret' : 'legal_profile');
    var req = requiredFor(v, p);
    if (!req) {
        // Statut pas encore choisi : pièces communes à tous (le reste dépend du statut).
        req = requiredDocs('', false, { idType: v.id_doc_type, legacySelfie: _hasDoc(v, 'selfie') });
        if (!v.id_doc_type) req = req.filter(function(k) { return k !== 'identity_back'; });
    }
    req.forEach(function(k) {
        if (k === 'activity') { if (!_hasDoc(v, 'activity') && !activityTextOk(v.activity_proof)) out.push('activity'); return; }
        if (!_hasDoc(v, k)) out.push(k);
    });
    if (!p.contract_signed) out.push('contract');
    out.push('submit');   // l'envoi du dossier reste toujours à faire (statut none / rejected)
    return out;
}
// Libellé court (notification, admin) ; long = e-mail (détails pratiques).
function missingStepLabel(key, p, long) {
    var v = (p && p.verification) || {};
    var t = v.id_doc_type, prof = v.legal_profile;
    switch (key) {
        case 'legal_profile': return 'votre statut (indépendant ou entreprise)';
        case 'siret': return long ? 'votre numéro SIRET, dès que vous l’avez reçu' : 'votre numéro SIRET';
        case 'identity':
            if (t === 'passport') return 'la page photo de votre passeport';
            if (t === 'residence_permit') return 'le recto de votre titre de séjour';
            if (t === 'id_card') return 'le recto de votre carte d’identité';
            return long ? 'votre pièce d’identité en cours de validité (carte d’identité ou titre de séjour recto et verso, ou passeport)' : 'votre pièce d’identité';
        case 'identity_back': return t === 'residence_permit' ? 'le verso de votre titre de séjour' : 'le verso de votre carte d’identité';
        case 'face_video': return long ? 'la courte vidéo de votre visage (3 à 5 secondes, en tournant la tête à gauche puis à droite), à filmer directement dans l’application' : 'la vidéo de votre visage (3 à 5 secondes)';
        case 'selfie': return 'votre selfie avec votre pièce d’identité';
        case 'registration':
            if (prof === 'company') return 'votre extrait Kbis de moins de 3 mois';
            if (prof === 'foreign') return 'le document officiel de votre immatriculation';
            return long ? 'votre preuve d’immatriculation (avis de situation SIRENE, gratuit sur avis-situation-sirene.insee.fr, extrait RNE ou attestation URSSAF)' : 'votre preuve d’immatriculation';
        case 'activity': return long ? 'une preuve de votre activité (anciens travaux, ou un lien vers votre page professionnelle ou votre site)' : 'une preuve de votre activité';
        case 'contract': return long ? 'la signature de votre contrat de partenariat (il s’affiche à l’ouverture de votre espace prestataire)' : 'la signature de votre contrat de partenariat';
        case 'submit': return long ? 'l’envoi de votre dossier avec le bouton « ENVOYER MON DOSSIER »' : 'l’envoi de votre dossier';
    }
    return key;
}

module.exports = {
    missingSteps: missingSteps,
    missingStepLabel: missingStepLabel,
    LEGAL_PROFILES: LEGAL_PROFILES,
    DOC_KINDS: DOC_KINDS,
    SIRET_COUNTRIES: SIRET_COUNTRIES,
    DOC_MAX_BYTES: DOC_MAX_BYTES,
    VIDEO_MAX_BYTES: VIDEO_MAX_BYTES,
    ID_TYPES: ID_TYPES,
    isVideoKind: isVideoKind,
    maxBytesFor: maxBytesFor,
    requiredFor: requiredFor,
    registrationWaived: registrationWaived,
    hasProofLink: hasProofLink,
    productSaleSignals: productSaleSignals,
    activityTextOk: activityTextOk,
    nameStrongMatch: nameStrongMatch,
    DEADLINE_DAYS: DEADLINE_DAYS,
    usesSiret: usesSiret,
    cleanSiret: cleanSiret,
    isValidSiret: isValidSiret,
    requiredDocs: requiredDocs,
    levelFor: levelFor,
    normalizeLegalInfo: normalizeLegalInfo,
    nameMatches: nameMatches,
    checkSiret: checkSiret,
    sniffDocument: sniffDocument,
    isHiddenForVerification: isHiddenForVerification,
    publicLevel: publicLevel,
    partnerView: partnerView
};
