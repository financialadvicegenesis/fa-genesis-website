'use strict';
// ============================================================================
// VOIX DE JÉRÉMIE (ElevenLabs, 2026-12-17)
// ----------------------------------------------------------------------------
// Jérémie lit ses réponses avec la voix créée par FA GENESIS sur ElevenLabs.
// - Clé et voix UNIQUEMENT dans les variables Render : ELEVENLABS_API_KEY,
//   ELEVENLABS_VOICE_ID (dépôt public : jamais de valeur écrite ici).
//   ELEVENLABS_MODEL (défaut eleven_multilingual_v2), JEREMIE_VOICE=off = coupé.
// - Anti-abus : on ne lit QUE de vraies réponses de Jérémie. La route du chat
//   crée un ticket aléatoire (issueTicket) pour la réponse qu'elle vient de
//   produire ; l'app lit ensuite GET /api/jeremie/voice/:ticket. Aucun texte
//   libre envoyé par l'app n'est jamais lu (sinon n'importe qui consommerait
//   les crédits ElevenLabs).
// - Plafond de caractères par jour et par personne (compte, ou adresse IP pour
//   un invité) ; au-delà, pas de ticket : l'app lit avec la voix du téléphone.
// - Audio gardé en mémoire (cache) : réécouter ne refacture pas.
// ============================================================================
var crypto = require('crypto');
var fs = require('fs'), os = require('os'), path = require('path');

var API_BASE = 'https://api.elevenlabs.io';
var DEFAULT_MODEL = 'eleven_multilingual_v2';
var MAX_CHARS = 6000;               // toute la réponse (Jérémie : 1600 jetons max ≈ 6000 caractères) ; au-delà, coupé en fin de phrase
var CHUNK_CHARS = 500;             // morceaux de phrases entières : au-delà d'environ 1 000 car. d'un bloc, le modèle saute des phrases ; en dessous, trop de raccords
var CHUNK_CONCURRENCY = 2;         // appels simultanés vers ElevenLabs (limite des petites offres)
var TICKET_TTL_MS = 30 * 60 * 1000; // ticket valable 30 min
var MAX_TICKETS = 3000;
var CACHE_MAX_BYTES = 40 * 1024 * 1024; // 40 Mo d'audio en mémoire au plus
var FETCH_TIMEOUT_MS = 45000;
var JOIN_GAP_SEC = 0.22;           // pause entre deux morceaux (= fin de phrase naturelle), silences d'origine retirés
var JOIN_TIMEOUT_MS = 15000;

function _int(v, d) { var n = parseInt(v, 10); return isFinite(n) && n > 0 ? n : d; }

function config(env) {
    env = env || process.env;
    var key = String(env.ELEVENLABS_API_KEY || '').trim();
    var voice = String(env.ELEVENLABS_VOICE_ID || '').trim();
    var off = String(env.JEREMIE_VOICE || '').trim().toLowerCase() === 'off';
    return {
        enabled: !!(key && voice && !off),
        key: key,
        voice: voice,
        model: String(env.ELEVENLABS_MODEL || '').trim() || DEFAULT_MODEL,
        dailyAccount: _int(env.JEREMIE_VOICE_DAILY_CHARS, 20000),
        dailyGuest: _int(env.JEREMIE_VOICE_GUEST_DAILY_CHARS, 4000),
        settings: voiceSettings(env),
        // Formules fixes (« Qu'est-ce que je peux faire pour vous aujourd'hui ? ») : même graine, même
        // contexte → même enregistrement à chaque conversation. Changer la graine = autre version.
        phraseSeed: _int(env.ELEVENLABS_PHRASE_SEED, 4242),
        // Contrôle de chaque morceau par transcription (ElevenLabs Speech to Text) : morceau mal dit
        // = refait (2 nouveaux essais au plus). JEREMIE_VOICE_VERIFY=off pour couper.
        verify: String(env.JEREMIE_VOICE_VERIFY || '').trim().toLowerCase() !== 'off',
        sttModel: String(env.ELEVENLABS_STT_MODEL || '').trim() || 'scribe_v2',
        stablePhrases: String(env.JEREMIE_VOICE_STABLE_PHRASES || '').trim().toLowerCase() !== 'off'
    };
}

// Réglages de la voix choisis par FA GENESIS sur elevenlabs.io (2026-12-17) : les mêmes valeurs que
// dans l'essai validé, pour que l'app parle comme le terrain de jeu. Variables Render facultatives,
// en pourcentage comme sur le site (0–100) ou de 0 à 1 ; vitesse de 0,7 à 1,2. Aucune variable →
// rien n'est envoyé (réglages enregistrés sur la voix). Une seule variable → objet COMPLET envoyé
// (les valeurs manquantes prennent les valeurs par défaut d'ElevenLabs : 50 %, 75 %, 0 %, vitesse 1).
function _unit(v, d) {
    if (v === undefined || v === null || String(v).trim() === '') return d;
    var n = parseFloat(String(v).replace(',', '.').replace('%', ''));
    if (!isFinite(n)) return d;
    if (n > 1) n = n / 100;
    return Math.max(0, Math.min(1, Math.round(n * 100) / 100));
}
function voiceSettings(env) {
    var keys = ['ELEVENLABS_STABILITY', 'ELEVENLABS_SIMILARITY', 'ELEVENLABS_STYLE', 'ELEVENLABS_SPEED', 'ELEVENLABS_SPEAKER_BOOST'];
    if (!keys.some(function (k) { return String(env[k] || '').trim() !== ''; })) return null;
    var sp = parseFloat(String(env.ELEVENLABS_SPEED || '').replace(',', '.'));
    var boost = String(env.ELEVENLABS_SPEAKER_BOOST || '').trim().toLowerCase();
    return {
        stability: _unit(env.ELEVENLABS_STABILITY, 0.5),
        similarity_boost: _unit(env.ELEVENLABS_SIMILARITY, 0.75),
        style: _unit(env.ELEVENLABS_STYLE, 0),
        use_speaker_boost: !(boost === 'off' || boost === 'false' || boost === '0' || boost === 'non'),
        speed: isFinite(sp) ? Math.max(0.7, Math.min(1.2, Math.round(sp * 100) / 100)) : 1
    };
}

// Abréviations d'unités → mots, dans la langue de la réponse (2026-12-17 : « Shooting 1H » était lu
// « un H »). Durées seulement (heures, minutes, jours) : « 1H » → « 1 heure », « 2h30 » → « 2 heures
// 30 », « 45 min » → « 45 minutes », « 24h/24 » → « 24 heures sur 24 », « 7j/7 » → « 7 jours sur 7 ».
// Ce qui est AFFICHÉ ne change pas : seul le texte envoyé à la voix est réécrit.
var SPEECH_UNITS = {
    fr: { h: ['heure', 'heures'], m: ['minute', 'minutes'], d: ['jour', 'jours'], per: 'sur', plural: function (n) { return n >= 2; } },
    en: { h: ['hour', 'hours'], m: ['minute', 'minutes'], d: ['day', 'days'], per: 'out of', plural: function (n) { return n !== 1; } },
    es: { h: ['hora', 'horas'], m: ['minuto', 'minutos'], d: ['día', 'días'], per: 'de', plural: function (n) { return n !== 1; } },
    pt: { h: ['hora', 'horas'], m: ['minuto', 'minutos'], d: ['dia', 'dias'], per: 'de', plural: function (n) { return n >= 2; } },
    it: { h: ['ora', 'ore'], m: ['minuto', 'minuti'], d: ['giorno', 'giorni'], per: 'su', plural: function (n) { return n !== 1; } },
    de: { h: ['Stunde', 'Stunden'], m: ['Minute', 'Minuten'], d: ['Tag', 'Tage'], per: 'von', plural: function (n) { return n !== 1; } }
};
var _NOT_LETTER = '(?![0-9A-Za-z\\u00C0-\\u024F])';
function speakUnits(text, lang) {
    var u = SPEECH_UNITS[String(lang || 'fr').slice(0, 2).toLowerCase()];
    if (!u) return text;
    function word(pair, num) {
        var n = parseFloat(String(num).replace(',', '.'));
        return pair[u.plural(n) ? 1 : 0];
    }
    var t = String(text);
    // 24h/24, 7j/7
    t = t.replace(new RegExp('(\\d{1,2})\\s?[hH]\\s?\\/\\s?(\\d{1,2})' + _NOT_LETTER, 'g'), function (_, a, b) { return a + ' ' + word(u.h, a) + ' ' + u.per + ' ' + b; });
    t = t.replace(new RegExp('(\\d{1,2})\\s?[jJ]\\s?\\/\\s?(\\d{1,2})' + _NOT_LETTER, 'g'), function (_, a, b) { return a + ' ' + word(u.d, a) + ' ' + u.per + ' ' + b; });
    // 2h30, 14h05
    t = t.replace(new RegExp('(\\d{1,2})\\s?[hH]\\s?(\\d{2})' + _NOT_LETTER, 'g'), function (_, a, b) { return a + ' ' + word(u.h, a) + ' ' + b; });
    // 1H, 2 h, 1,5h
    t = t.replace(new RegExp('(\\d+(?:[.,]\\d+)?)\\s?[hH]' + _NOT_LETTER, 'g'), function (_, a) { return a + ' ' + word(u.h, a); });
    // 45 min, 30mn, 45 min.
    t = t.replace(new RegExp('(\\d+)\\s?(?:min|mn|mins)' + _NOT_LETTER + '\\.?', 'g'), function (_, a) { return a + ' ' + word(u.m, a); });
    // 3j, 10 j (français seulement : « j » n'est une abréviation de jour qu'en français)
    if (u === SPEECH_UNITS.fr) t = t.replace(new RegExp('(\\d+)\\s?[jJ]' + _NOT_LETTER, 'g'), function (_, a) { return a + ' ' + word(u.d, a); });
    return t;
}

// Texte → ce qui doit être prononcé : pas de markdown, de liens, d'émojis ni de symboles lus à voix haute.
var SPEECH_WORDS = {
    fr: { to: 'à', of: 'sur', then: ', puis ', euro: ['euro', 'euros'], pct: 'pour cent', and: 'et', no: 'numéro' },
    en: { to: 'to', of: 'out of', then: ', then ', euro: ['euro', 'euros'], pct: 'percent', and: 'and', no: 'number' },
    es: { to: 'a', of: 'sobre', then: ', luego ', euro: ['euro', 'euros'], pct: 'por ciento', and: 'y', no: 'número' },
    pt: { to: 'a', of: 'em', then: ', depois ', euro: ['euro', 'euros'], pct: 'por cento', and: 'e', no: 'número' },
    it: { to: 'a', of: 'su', then: ', poi ', euro: ['euro', 'euro'], pct: 'per cento', and: 'e', no: 'numero' },
    de: { to: 'bis', of: 'von', then: ', dann ', euro: ['Euro', 'Euro'], pct: 'Prozent', and: 'und', no: 'Nummer' }
};
// Texte → ce qui doit être prononcé, MOT POUR MOT (2026-12-17, FA GENESIS : « tous les mots
// correctement, sans aucune faute ») : pas de markdown, de liens, d'émojis ; chaque ligne (titre,
// élément de liste, nom de prestataire) devient une phrase terminée par un point (sans point, le
// modèle enchaînait ou sautait la ligne) ; « Profil > Mes commandes » → « Profil, puis Mes
// commandes » ; symboles en mots (€, %, &, n°) ; guillemets retirés ; durées en mots (speakUnits).
// Montant lu pour l'accord « euro / euros » : « 1.500 » et « 1,500 » = mille cinq cents (séparateur de milliers).
function _amount(n) {
    var v = String(n);
    if (/^\d{1,3}([.,]\d{3})+$/.test(v)) v = v.replace(/[.,]/g, '');
    return parseFloat(v.replace(',', '.')) || 0;
}

// Mots que la voix épelle à la française alors qu'on les dit à l'anglaise : réécrits comme ils se
// prononcent (2026-12-17 : « DJ » était lu « dé ji »). Une entrée par mot, langue par langue ; le
// texte AFFICHÉ ne change pas. Même liste côté app pour la voix du téléphone (_JER_SPEECH_ALIASES).
var SPEECH_ALIASES = {
    fr: [[/\bDJs?\b/gi, 'di-djé'], [/\bRDV\b/gi, 'rendez-vous']]
};

// NOMBRES EN TOUTES LETTRES (français, 2026-12-17 : « 31 décembre » mal dit). Écrits en chiffres,
// les nombres étaient interprétés par ElevenLabs (parfois à l'anglaise, parfois de travers selon la
// génération) ; écrits en mots, il n'y a plus rien à interpréter. Dates, prix, décimales, ordinaux,
// accord « une » devant un nom féminin (« une heure », « vingt et une personnes »).
var _FR_UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
var _FR_TENS = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante', 6: 'soixante' };
function _fr99(n) {
    if (n <= 16) return _FR_UNITS[n];
    if (n < 20) return 'dix-' + _FR_UNITS[n - 10];
    var t = Math.floor(n / 10), u = n % 10;
    if (t === 7 || t === 9) { var base = t === 7 ? 'soixante' : 'quatre-vingt'; var r = n - (t === 7 ? 60 : 80); return base + (r === 11 && t === 7 ? ' et onze' : '-' + _fr99(r)); }
    if (t === 8) return u ? 'quatre-vingt-' + _FR_UNITS[u] : 'quatre-vingts';
    return _FR_TENS[t] + (u === 0 ? '' : (u === 1 ? ' et un' : '-' + _FR_UNITS[u]));
}
function _fr999(n, last) {
    var c = Math.floor(n / 100), r = n % 100, out = '';
    if (c) out = (c > 1 ? _FR_UNITS[c] + ' ' : '') + 'cent' + (c > 1 && !r && last ? 's' : '');
    if (r) out += (out ? ' ' : '') + _fr99(r);
    if (!last) out = out.replace(/quatre-vingts$/, 'quatre-vingt');
    return out || 'zéro';
}
function frNumber(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    if (n === 0) return 'zéro';
    if (n >= 1e12) return String(n);
    var parts = [], b = Math.floor(n / 1e9), m = Math.floor((n % 1e9) / 1e6), k = Math.floor((n % 1e6) / 1000), u = n % 1000;
    if (b) parts.push(_fr999(b, true) + (b > 1 ? ' milliards' : ' milliard'));
    if (m) parts.push(_fr999(m, true) + (m > 1 ? ' millions' : ' million'));
    if (k) parts.push(k === 1 ? 'mille' : _fr999(k, false) + ' mille');
    if (u) parts.push(_fr999(u, true));
    return parts.join(' ');
}
function frOrdinal(n, fem) {
    if (n === 1) return fem ? 'première' : 'premier';
    var w = frNumber(n);
    if (/cinq$/.test(w)) return w + 'uième';
    if (/neuf$/.test(w)) return w.slice(0, -1) + 'vième';
    if (/(cents|vingts)$/.test(w)) w = w.slice(0, -1);
    if (/e$/.test(w)) w = w.slice(0, -1);
    return w + 'ième';
}
var _FR_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
var _FR_FEM = 'heures?|minutes?|secondes?|semaines?|journées?|années?|nuits?|fois|personnes?|photos?|vidéos?|prestations?|missions?|commandes?|places?|étoiles?|séances?|sessions?|offres?|pages?|heure|retouches?|images?|propositions?|révisions?|demi-journées?|salles?|chambres?|tables?|soirées?|langues?';
function numbersToWordsFr(t) {
    t = String(t).replace(/(^|[\s(])[-−](\d)/g, '$1$2');   // « remise -20 pour cent » → « remise 20 pour cent »
    // Heures « 14:30 » → « 14 heures 30 », « 9:00 » → « 9 heures »
    t = t.replace(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/g, function (all, h, mi) {
        h = +h; mi = +mi; if (h > 23 || mi > 59) return all;
        return h + (h >= 2 ? ' heures' : ' heure') + (mi ? ' ' + mi : '');
    });
    // Dates « 31/12 » et « 31/12/2026 » → « 31 décembre (2026) » (puis en mots ci-dessous).
    t = t.replace(/(?<![\d\/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d\/])/g, function (all, d, mo, y) {
        d = +d; mo = +mo; if (d < 1 || d > 31 || mo < 1 || mo > 12) return all;
        return d + ' ' + _FR_MONTHS[mo - 1] + (y ? ' ' + (y.length === 2 ? '20' + y : y) : '');
    });
    // « 1er janvier » / « 1re » / « 2e » / « 3ème »
    t = t.replace(/(?<![\p{L}\d])(\d{1,4})(er|re|ère|ere|e|ème|eme|è)(?![\p{L}\d])/gu, function (_, n, suf) {
        n = +n; return n === 1 ? frOrdinal(1, /r/.test(suf) && suf !== 'er') : frOrdinal(n);
    });
    // Séparateurs de milliers : « 1 500 », « 1.500 », « 12 000 »
    t = t.replace(/(?<![\d.,])(\d{1,3})(?:[ .](\d{3}))+(?![\d]|[.,]\d)/g, function (all) { return all.replace(/[ .]/g, ''); });
    // Prix avec centimes : « 64,50 euros » → « 64 euros 50 »
    t = t.replace(/(?<![\d,])(\d+),(\d{2}) (euros?|Euros?)/g, function (_, a, c, e) { return a + ' ' + (+a >= 2 ? 'euros' : 'euro') + (+c ? ' ' + (+c) : ''); });
    // Décimales : « 4,8 » → « quatre virgule huit », « 4,05 » → « quatre virgule zéro cinq »
    t = t.replace(/(?<![\d,])(\d+),(\d{1,3})(?![\d,])/g, function (_, a, dpart) {
        var lead = (/^0+/.exec(dpart) || [''])[0], rest = dpart.slice(lead.length);
        return frNumber(+a) + ' virgule ' + lead.split('').map(function () { return 'zéro'; }).concat(rest ? [frNumber(+rest)] : []).join(' ');
    });
    // Nombres entiers isolés (jamais collés à des lettres : « 4K », « H24 », codes)
    t = t.replace(/(?<![\p{L}\d\-_\/@#])(\d{1,12})(?![\p{L}\d_@])/gu, function (_, n) { return frNumber(+n); });
    // Accord : « un heure » → « une heure », « vingt et un personnes » → « vingt et une personnes »
    t = t.replace(new RegExp('(^|[\\s-])un(?=\\s(?:' + _FR_FEM + ')(?![\\p{L}]))', 'gu'), '$1une');
    return t;
}

function cleanForSpeech(text, lang) {
    var L = String(lang || 'fr').slice(0, 2).toLowerCase();
    var w = SPEECH_WORDS[L] || null;
    var t = String(text || '').replace(/\r/g, '');
    // Espaces spéciales → espace simple ; invisibles retirées (2026-12-17 : Jérémie écrit à la française
    // « aujourd'hui ? » avec une espace fine insécable U+202F, que la voix lisait mal).
    t = t.replace(/[\u00A0\u202F\u2007\u2009\u200A\u2000-\u2006\u3000]/g, ' ').replace(/[\u200B\u2060\uFEFF\u00AD]/g, '');
    t = t.replace(/```[\s\S]*?```/g, ' ');
    t = t.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');          // [texte](lien) → texte
    t = t.replace(/\bhttps?:\/\/\S+/gi, ' ');
    t = t.replace(/\bwww\.\S+/gi, ' ');
    // Listes à puces : des éléments courts deviennent UNE phrase (« A, B et C. ») au lieu d'une
    // suite de mots isolés séparés par des silences ; des éléments longs restent des phrases.
    (function () {
        var out = [], grp = [], andW = w ? w.and : 'and';
        function flush() {
            if (!grp.length) return;
            var short = grp.length > 1 && grp.every(function (x) { return x.replace(/[*_`]/g, '').length <= 70 && !/[.!?;:]$/.test(x); });
            if (short) { var last = grp.pop(); out.push(grp.join(', ') + ' ' + andW + ' ' + last + '.'); }
            else grp.forEach(function (x) { out.push(x); });
            grp = [];
        }
        t.split('\n').forEach(function (line) {
            var m = /^\s*(?:[-•▪◦*–—]|\d+[.)])\s+(.*\S)\s*$/.exec(line);
            if (m) grp.push(m[1]); else { flush(); out.push(line); }
        });
        flush();
        t = out.join('\n');
    })();
    if (w) t = t.replace(/\s+(?:>|›|→|➜|➔)\s+/g, w.then);       // chemin dans l'app
    t = t.replace(/[→➜➔›]/g, ' ');
    t = t.replace(/[*_`#>~|]+/g, ' ');
    t = t.replace(/^\s*(?:[-•▪◦–—]|\d+[.)])\s+/gm, '');          // puces et listes numérotées
    try { t = t.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, ' '); } catch (e) {}
    t = t.replace(/["“”«»„‟]/g, ' ');                           // guillemets (jamais lus)
    // Apostrophes typographiques (’ ‘ ʼ ´ `) → apostrophe simple : ElevenLabs lisait mal les
    // élisions françaises écrites avec ’ (« Qu’est-ce que je peux faire pour vous aujourd’hui ? »).
    t = t.replace(/[’‘‛ʼ´`]/g, "'");
    t = speakUnits(t, lang);
    (SPEECH_ALIASES[L] || []).forEach(function (a) { t = t.replace(a[0], a[1]); });
    // Ponctuation qui casse le débit à l'oral → virgules (intonation continue, sans silence)
    t = t.replace(/\s*\(([^()\n]{1,160})\)/g, ', $1,');             // (Montpellier, dans vos favoris)
    t = t.replace(/(\D)\s+[—–-]\s+/g, '$1, ');                  // « Shooting 1 heure - 7 photos » (pas « 10 - 15 »)
    t = t.replace(/\s*;\s*/g, ', ');
    t = t.replace(/\s*(?:…|\.{3,})\s*(?=[A-ZÀ-Ý])/g, '. ');                 // « disponible… À bientôt »
    t = t.replace(/\s*(?:…|\.{3,})\s*/g, ', ');
    if (w) {
        t = t.replace(/(\d+(?:[.,]\d+)?)\s?€/g, function (_, n) { return n + ' ' + w.euro[_amount(n) >= 2 ? 1 : 0]; });
        t = t.replace(/€\s?(\d+(?:[.,]\d+)?)/g, function (_, n) { return n + ' ' + w.euro[_amount(n) >= 2 ? 1 : 0]; });
        t = t.replace(/(\d)\s?%/g, '$1 ' + w.pct);
        t = t.replace(/\s&\s/g, ' ' + w.and + ' ');
        // Fourchettes : « 10 - 15 € » → « 10 à 15 euros » (jamais une date 2026-12-17)
        t = t.replace(/(?<![\d][-–—])\b(\d{1,4})\s?[-–—]\s?(\d{1,4})\b(?![-–—]\d)/g, '$1 ' + w.to + ' $2');
        t = t.replace(/\b[Nn]°\s?(\d)/g, w.no + ' $1');
        // Notes : « 4,8/5 » → « 4,8 sur 5 » (seulement sur 5, 10, 20 ou 100 : jamais une date)
        t = t.replace(/(\d+(?:[.,]\d+)?)\s?\/\s?(5|10|20|100)(?![\d\/])/g, '$1 ' + w.of + ' $2');
        // Décimales : « 4.8 » se dit « 4 virgule 8 » hors anglais (« 1.500 » = millier, inchangé)
        if (L !== 'en') t = t.replace(/(\d)\.(\d{1,2})(?![\d.])/g, '$1,$2');
        if (L === 'fr') t = numbersToWordsFr(t);
    }
    // Lignes → phrases enchaînées (un saut de ligne faisait un long silence)
    t = t.split('\n').map(function (line) {
        line = line.replace(/[ \t]+/g, ' ').replace(/^[,\s]+/, '').trim();
        if (!line) return '';
        line = line.replace(/,+$/, '');
        if (!/[.!?:]$/.test(line)) line += '.';
        return line;
    }).filter(Boolean).join(' ');
    t = t.replace(/[ \t]+/g, ' ').replace(/ +([.,])/g, '$1');
    for (var _i = 0; _i < 3; _i++) t = t.replace(/,\s*,/g, ',');                  // « ,, »
    t = t.replace(/,\s*([.!?:])/g, '$1').replace(/:\s*\./g, '.');             // « ,. » « , : » « :. »
    t = t.replace(/:(?=[^\s\d])/g, ': ').replace(/ {2,}/g, ' ').trim();
    // Ponctuation collée au mot (« aujourd'hui? ») : l'espace typographique française avant ? ! : ;
    // faisait buter la voix sur le dernier mot de la phrase.
    t = t.replace(/ +([?!:;])/g, '$1');
    if (t.length > MAX_CHARS) {
        var cut = t.slice(0, MAX_CHARS);
        var end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('.\n'));
        t = (end > MAX_CHARS * 0.5 ? cut.slice(0, end + 1) : cut).trim();
    }
    return t;
}

// Découpe en morceaux de phrases entières (≤ CHUNK_CHARS) ; une phrase trop longue est coupée à une
// virgule, jamais au milieu d'un mot.
function splitForSpeech(text, max) {
    max = max || CHUNK_CHARS;
    var sentences = String(text).match(/[^.!?…\n]+(?:[.!?…]+|\n|$)/g) || [String(text)];
    var parts = [];
    sentences.forEach(function (sn) {
        sn = sn.replace(/\s+/g, ' ').trim();
        if (!sn) return;
        while (sn.length > max) {
            var cut = sn.lastIndexOf(', ', max);
            if (cut < max * 0.4) cut = sn.lastIndexOf(' ', max);
            if (cut < 1) cut = max;
            parts.push(sn.slice(0, cut + 1).trim());
            sn = sn.slice(cut + 1).trim();
        }
        if (sn) parts.push(sn);
    });
    var chunks = [], cur = '';
    parts.forEach(function (p) {
        if (cur && (cur.length + 1 + p.length) > max) { chunks.push(cur); cur = p; }
        else cur = cur ? cur + ' ' + p : p;
    });
    if (cur) chunks.push(cur);
    return chunks;
}

// MP3 : en-têtes retirés avant d'assembler les morceaux (sinon l'en-tête « Info »/« Xing » du 1er
// morceau annonce SA durée et Safari s'arrête à la fin du 1er morceau).
var _MP3_BR = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
var _MP3_SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
function stripMp3Headers(buf) {
    if (!buf || buf.length < 10) return buf;
    var off = 0, end = buf.length;
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {           // ID3v2
        var size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
        off = 10 + size + ((buf[5] & 0x10) ? 10 : 0);
    }
    if (end - 128 > off && buf[end - 128] === 0x54 && buf[end - 127] === 0x41 && buf[end - 126] === 0x47) end -= 128; // ID3v1
    var i = off;
    while (i + 4 < end && !(buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0)) i++;
    if (i + 4 >= end) return buf.slice(off, end);
    var ver = (buf[i + 1] >> 3) & 3, layer = (buf[i + 1] >> 1) & 3;
    var bri = buf[i + 2] >> 4, sri = (buf[i + 2] >> 2) & 3, pad = (buf[i + 2] >> 1) & 1;
    if (layer === 1 && _MP3_SR[ver] && sri < 3 && bri > 0 && bri < 15) {   // MPEG Layer III
        var br = (ver === 3 ? _MP3_BR[1] : _MP3_BR[2])[bri] * 1000, sr = _MP3_SR[ver][sri];
        var flen = Math.floor((ver === 3 ? 144 : 72) * br / sr) + pad;
        var head = buf.slice(i, Math.min(end, i + flen)).toString('latin1');
        if (/Xing|Info|VBRI/.test(head)) i += flen;                          // trame d'information, pas de son
    }
    return buf.slice(i, end);
}

// FORMULES TOUJOURS DITES PAREIL (2026-12-17, FA GENESIS : « Qu'est-ce que je peux faire pour vous ? »
// est parfois très mal dit). Chaque génération ElevenLabs varie : générée à chaque conversation, la
// formule était tantôt bien, tantôt mal dite. Elle est donc détachée du reste de la réponse et produite
// UNE fois (graine fixe, contexte fixe, sans texte d'après), gardée en mémoire et réutilisée telle
// quelle dans toutes les conversations. Le texte affiché ne change pas.
var STABLE_PHRASES = {
    fr: /(?<![\p{L}'])(qu'est-ce que (?:je peux|je pourrais) (?:encore )?faire (?:d'autre )?pour (?:vous|toi)(?: aujourd'hui)?) ?\?/giu
};
function splitStablePhrases(text, lang) {
    var L = String(lang || 'fr').slice(0, 2).toLowerCase(), re = STABLE_PHRASES[L];
    text = String(text || '');
    if (!re) return [{ text: text }];
    var out = [], last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
        var before = text.slice(last, m.index).trim();
        if (before) out.push({ text: before });
        var canon = m[1].replace(/\s+/g, ' ').toLowerCase();
        out.push({ text: canon.charAt(0).toUpperCase() + canon.slice(1) + '?', stable: true });
        last = m.index + m[0].length;
    }
    var rest = text.slice(last).trim();
    if (rest) out.push({ text: rest });
    return out.length ? out : [{ text: text }];
}

// CONTRÔLE DE LA PRONONCIATION (2026-12-17, FA GENESIS : « il doit bien prononcer les mots dans toutes
// les conversations »). Chaque génération ElevenLabs est différente : parfois un mot est avalé ou
// déformé. Chaque morceau généré est donc retranscrit (Speech to Text) et comparé, mot à mot, au texte
// qu'il devait dire ; trop d'écarts → morceau refait avec une autre graine (2 fois au plus), la
// meilleure version est gardée. Un accent légèrement différent n'est pas détecté : seuls les mots
// sautés, ajoutés ou méconnaissables le sont.
var _SPEECH_REVERSE = [[/(^|[^a-zà-ÿ])di[- ]?dj[ieé]s?(?![a-zà-ÿ])/g, '$1dj']];
function speechTokens(text, lang) {
    var t = String(text || '').toLowerCase();
    if (String(lang || 'fr').slice(0, 2).toLowerCase() === 'fr') t = numbersToWordsFr(t.replace(/(\d)\s?€/g, '$1 euros').replace(/(\d)\s?%/g, '$1 pour cent'));
    _SPEECH_REVERSE.forEach(function (r) { t = t.replace(r[0], r[1]); });
    t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return t.replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}
function speechDiff(expected, heard, lang) {
    var a = speechTokens(expected, lang), b = speechTokens(heard, lang);
    var prev = new Array(b.length + 1), cur = new Array(b.length + 1), i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
        cur[0] = i;
        for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        var tmp = prev; prev = cur; cur = tmp;
    }
    return { dist: prev[b.length], words: a.length };
}
// Morceau mal dit : 3 mots d'écart, ou plus de 6 % des mots (un seul mot faux dans une phrase courte).
function speechIsBad(d) { return !!d && (d.dist >= 3 || (d.words > 0 && d.dist / d.words > 0.06)); }

// Phrase « d'avant » (previous_text, jamais prononcée) donnée au 1er morceau, dans la langue de la réponse.
var LEAD_CONTEXT = {
    fr: 'Bonjour, je suis Jérémie, votre conseiller GENESIS.',
    en: 'Hello, I am Jérémie, your GENESIS advisor.',
    es: 'Hola, soy Jérémie, tu asesor de GENESIS.',
    pt: 'Olá, sou o Jérémie, o seu consultor GENESIS.',
    it: 'Ciao, sono Jérémie, il tuo consulente GENESIS.',
    de: 'Hallo, ich bin Jérémie, Ihr GENESIS-Berater.'
};
function leadContext(lang) {
    var L = String(lang || 'fr').slice(0, 2).toLowerCase();
    return LEAD_CONTEXT[L] || LEAD_CONTEXT.fr;
}

// Assemble les morceaux en UNE piste : silences de début / fin de chaque morceau retirés, puis une
// pause régulière de fin de phrase entre deux morceaux (avant : un raccord faisait jusqu'à ~0,7 s de
// silence). Réencodé en MP3 (en-tête de durée juste pour Safari). Échec ou ffmpeg absent → null.
function joinWithFfmpeg(ffmpegPath, bufs, gapSec, timeoutMs) {
    return new Promise(function (resolve) {
        var dir = null;
        function done(v) { try { if (dir) fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} resolve(v); }
        try { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jv-')); } catch (e) { return resolve(null); }
        var args = ['-hide_banner', '-loglevel', 'error', '-y'], chains = [], labels = '';
        try {
            bufs.forEach(function (b, i) { var f = path.join(dir, 'c' + i + '.mp3'); fs.writeFileSync(f, b); args.push('-i', f); });
        } catch (e) { return done(null); }
        var trim = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.03';
        bufs.forEach(function (_, i) {
            chains.push('[' + i + ':a]aresample=44100,' + trim + ',areverse,' + trim + ',areverse'
                + (i < bufs.length - 1 ? ',apad=pad_dur=' + gapSec : '') + '[a' + i + ']');
            labels += '[a' + i + ']';
        });
        chains.push(labels + 'concat=n=' + bufs.length + ':v=0:a=1[out]');
        var out = path.join(dir, 'out.mp3');
        args.push('-filter_complex', chains.join(';'), '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '1', out);
        var cp;
        try { cp = require('child_process').spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { return done(null); }
        var err = '', timer = setTimeout(function () { try { cp.kill('SIGKILL'); } catch (e) {} }, timeoutMs || JOIN_TIMEOUT_MS);
        cp.stderr.on('data', function (d) { if (err.length < 2000) err += d; });
        cp.on('error', function () { clearTimeout(timer); done(null); });
        cp.on('close', function (code) {
            clearTimeout(timer);
            if (code !== 0) { if (err) console.warn('[JEREMIE VOIX] assemblage ffmpeg : ' + err.slice(0, 300)); return done(null); }
            var buf = null; try { buf = fs.readFileSync(out); } catch (e) {}
            done(buf && buf.length ? buf : null);
        });
    });
}

function _ffmpegPath(env) {
    if (String((env || process.env).JEREMIE_VOICE_JOIN || '').trim().toLowerCase() === 'off') return null;
    try { var p = require('ffmpeg-static'); return (p && fs.existsSync(p)) ? p : null; } catch (e) { return null; }
}

function createVoice(opts) {
    opts = opts || {};
    var env = opts.env || process.env;
    var fetchFn = opts.fetch || require('node-fetch');
    var now = opts.now || function () { return Date.now(); };

    var tickets = new Map();   // ticket → { text, exp }
    var usage = new Map();     // 'jour|qui' → caractères
    var cache = new Map();     // empreinte → Buffer (ordre = ancienneté)
    var cacheBytes = 0;
    var inflight = new Map();  // empreinte → Promise (deux lectures simultanées = un seul appel)
    var phrases = new Map();   // formule fixe → Buffer (jamais évincée : quelques Ko par formule)
    var sttOff = false;
    var capHits = new Map();   // jour → nombre de réponses sans voix (plafond atteint)
    var lastError = null;      // dernière erreur ElevenLabs (diagnostic /api/health, jamais de secret)        // clé sans droit Speech to Text : contrôle coupé jusqu'au redémarrage
    // Transcription d'un morceau (null = contrôle impossible : on garde le morceau tel quel).
    function transcribe(cfg, buf, lang) {
        if (sttOff || !buf || !buf.length) return Promise.resolve(null);
        try {
            var boundary = '----jv' + crypto.randomBytes(8).toString('hex');
            var field = function (n, v) { return Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + n + '"\r\n\r\n' + v + '\r\n'); };
            var body = Buffer.concat([
                field('model_id', cfg.sttModel), field('language_code', String(lang || 'fr').slice(0, 2).toLowerCase()), field('tag_audio_events', 'false'),
                Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="jeremie.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n'),
                buf, Buffer.from('\r\n--' + boundary + '--\r\n')
            ]);
            return Promise.resolve(fetchFn(API_BASE + '/v1/speech-to-text', {
                method: 'POST', headers: { 'xi-api-key': cfg.key, 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Accept': 'application/json' },
                body: body, timeout: 20000
            })).then(function (r) {
                if (!r || !r.ok) {
                    if (r && (r.status === 401 || r.status === 403)) { sttOff = true; console.warn('[JEREMIE VOIX] contrôle de prononciation coupé : clé sans accès Speech to Text (' + r.status + ')'); }
                    return null;
                }
                return r.json().then(function (d) { return d && typeof d.text === 'string' ? d.text : null; });
            }).catch(function () { return null; });
        } catch (e) { return Promise.resolve(null); }
    }
    var phrasesInflight = new Map();

    function _day() { return new Date(now()).toISOString().slice(0, 10); }
    function _purge() {
        var t = now();
        tickets.forEach(function (v, k) { if (v.exp < t) tickets.delete(k); });
        while (tickets.size > MAX_TICKETS) tickets.delete(tickets.keys().next().value);
        var d = _day();
        usage.forEach(function (v, k) { if (k.indexOf(d + '|') !== 0) usage.delete(k); });
    }
    function _hash(cfg, text) {
        return crypto.createHash('sha256').update(cfg.voice + '|' + cfg.model + '|' + JSON.stringify(cfg.settings || null) + '|' + (cfg.stablePhrases ? cfg.phraseSeed : 'x') + '|' + text).digest('hex');
    }

    function isEnabled() { return config(env).enabled; }

    // who = { kind: 'account'|'guest', id, lang }. Renvoie un ticket, ou null (voix coupée, texte vide, plafond atteint).
    function issueTicket(reply, who) {
        var cfg = config(env);
        if (!cfg.enabled) return null;
        var text = cleanForSpeech(reply, who && who.lang);
        if (!text) return null;
        _purge();
        var guest = !who || who.kind !== 'account';
        var uKey = _day() + '|' + (guest ? 'g:' : 'a:') + String((who && who.id) || 'inconnu');
        var lang = (who && who.lang) || 'fr';
        // Réécoute d'une note déjà fabriquée (audio encore en cache) : rien n'est refacturé.
        var cached = cache.has(_hash(cfg, lang + '|' + text));
        if (!cached) {
            var used = usage.get(uKey) || 0;
            var cap = guest ? cfg.dailyGuest : cfg.dailyAccount;
            if (used + text.length > cap && !(who && who.noCap)) {
                capHits.set(_day(), (capHits.get(_day()) || 0) + 1);
                console.warn('[JEREMIE VOIX] plafond du jour atteint (' + (guest ? 'invité' : 'compte') + ', ' + used + ' car.) : réponse écrite sans voix');
                return null;
            }
            usage.set(uKey, used + text.length);
        }
        var ticket = 'JV-' + crypto.randomBytes(16).toString('hex');
        tickets.set(ticket, { text: text, lang: lang, exp: now() + TICKET_TTL_MS });
        // Préparation immédiate : l'audio est fabriqué pendant que la réponse part vers l'app,
        // la note vocale démarre plus vite (même appel réutilisé par audioForTicket).
        if (!opts.noPrefetch) { try { audioForTicket(ticket).catch(function () {}); } catch (e) {} }
        return ticket;
    }

    function _cacheGet(h) {
        var b = cache.get(h);
        if (b) { cache.delete(h); cache.set(h, b); }
        return b || null;
    }
    function _cachePut(h, buf) {
        if (cache.has(h)) return;
        cache.set(h, buf); cacheBytes += buf.length;
        while (cacheBytes > CACHE_MAX_BYTES && cache.size > 1) {
            var k = cache.keys().next().value;
            cacheBytes -= cache.get(k).length; cache.delete(k);
        }
    }

    // Résout { ok, audio: Buffer } ou { ok:false, status, error }.
    function audioForTicket(ticket) {
        var cfg = config(env);
        if (!cfg.enabled) return Promise.resolve({ ok: false, status: 503, error: 'voice_unavailable' });
        if (typeof ticket !== 'string' || !/^JV-[a-f0-9]{32}$/.test(ticket)) return Promise.resolve({ ok: false, status: 404, error: 'unknown_ticket' });
        var t = tickets.get(ticket);
        if (!t || t.exp < now()) return Promise.resolve({ ok: false, status: 404, error: 'unknown_ticket' });
        var h = _hash(cfg, (t.lang || 'fr') + '|' + t.text);
        var hit = _cacheGet(h);
        if (hit) return Promise.resolve({ ok: true, audio: hit, cached: true });
        if (inflight.has(h)) return inflight.get(h);
        var url = API_BASE + '/v1/text-to-speech/' + encodeURIComponent(cfg.voice) + '?output_format=mp3_44100_128';
        var jobs = [];
        (cfg.stablePhrases ? splitStablePhrases(t.text, t.lang) : [{ text: t.text }]).forEach(function (s) {
            if (s.stable) jobs.push({ text: s.text, stable: true });
            else splitForSpeech(s.text, CHUNK_CHARS).forEach(function (c) { jobs.push({ text: c }); });
        });
        var chunks = jobs.map(function (j) { return j.text; });
        // Un morceau : texte + contexte (phrase d'avant / d'après, non lus) pour garder le ton et
        // l'intonation d'un morceau à l'autre. Un essai de plus en cas d'erreur passagère.
        // Morceau généré puis contrôlé : mal dit → refait avec une autre graine (formule fixe : graine
        // suivante, pour retomber sur la même version après un redémarrage), meilleure version gardée.
        function synthChecked(k) {
            var best = null, tries = 0;
            function attempt(seed) {
                tries++;
                return synth(k, 0, seed).then(function (out) {
                    if (!out || !out.ok) return best || out;
                    if (!cfg.verify) return out;
                    return transcribe(cfg, out.audio, t.lang).then(function (heard) {
                        if (heard === null) return best && best.diff ? best.out : out;
                        var d = speechDiff(chunks[k], heard, t.lang);
                        if (!best || d.dist < best.diff.dist) best = { out: out, diff: d };
                        if (!speechIsBad(d) || tries >= 3) {
                            if (speechIsBad(best.diff)) console.warn('[JEREMIE VOIX] morceau gardé malgré ' + best.diff.dist + ' mot(s) d\'écart sur ' + best.diff.words);
                            return best.out;
                        }
                        console.warn('[JEREMIE VOIX] morceau mal dit (' + d.dist + ' mot(s) d\'écart sur ' + d.words + '), nouvel essai');
                        return attempt(jobs[k].stable ? cfg.phraseSeed + tries : crypto.randomBytes(4).readUInt32BE(0));
                    });
                });
            }
            return attempt(undefined);
        }
        // Formule fixe : un seul enregistrement par voix / réglages / graine, réutilisé partout.
        function synthStable(k) {
            var pk = _hash(cfg, 'phrase|' + (t.lang || 'fr') + '|' + chunks[k]);
            if (phrases.has(pk)) return Promise.resolve({ ok: true, audio: phrases.get(pk) });
            if (phrasesInflight.has(pk)) return phrasesInflight.get(pk);
            var pp = synthChecked(k).then(function (out) {
                if (out && out.ok) phrases.set(pk, out.audio);
                phrasesInflight.delete(pk);
                return out;
            }, function (e) { phrasesInflight.delete(pk); throw e; });
            phrasesInflight.set(pk, pp);
            return pp;
        }
        function synth(k, attempt, seedOverride) {
            // apply_text_normalization 'on' : nombres, dates, heures toujours normalisés par ElevenLabs.
            var body = { text: chunks[k], model_id: cfg.model, apply_text_normalization: 'on' };
            body.previous_text = (k > 0 && !jobs[k].stable) ? chunks[k - 1].slice(-300) : leadContext(t.lang);
            if (jobs[k].stable) body.seed = cfg.phraseSeed;
            if (seedOverride !== undefined) body.seed = seedOverride;
            // Langue imposée (accent français garanti) : seulement pour les modèles qui l'acceptent
            // (Turbo / Flash v2.5) ; refusée par eleven_multilingual_v2 (doc ElevenLabs).
            if (cfg.settings) body.voice_settings = cfg.settings;
            if (/_v2_5$/.test(cfg.model)) body.language_code = String(t.lang || 'fr').slice(0, 2).toLowerCase();
            if (k < chunks.length - 1 && !jobs[k].stable) body.next_text = chunks[k + 1].slice(0, 300);
            return fetchFn(url, {
                method: 'POST',
                headers: { 'xi-api-key': cfg.key, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg' },
                body: JSON.stringify(body),
                timeout: FETCH_TIMEOUT_MS
            }).then(function (r) {
                if (!r.ok) {
                    return r.text().catch(function () { return ''; }).then(function (txt) {
                        if ((r.status === 429 || r.status >= 500) && !attempt) {
                            return new Promise(function (res) { setTimeout(res, 1200); }).then(function () { return synth(k, 1, seedOverride); });
                        }
                        console.warn('[JEREMIE VOIX] ElevenLabs ' + r.status + ' : ' + String(txt || '').slice(0, 300));
                        var _code = (/"(?:status|code)"\s*:\s*"([a-z_]+)"/.exec(String(txt || '')) || [])[1] || '';
                        lastError = { status: r.status, code: _code, at: new Date(now()).toISOString() };
                        return { ok: false, status: 502, error: 'provider_' + r.status };
                    });
                }
                return r.buffer().then(function (buf) {
                    if (!buf || !buf.length) return { ok: false, status: 502, error: 'empty_audio' };
                    return { ok: true, audio: buf };
                });
            });
        }
        var results = new Array(chunks.length), next = 0;
        function worker() {
            if (next >= chunks.length) return Promise.resolve();
            var k = next++;
            return (jobs[k].stable ? synthStable(k) : synthChecked(k)).then(function (out) {
                results[k] = out;
                if (!out.ok) { next = chunks.length; return; }   // un morceau en échec : on arrête
                return worker();
            });
        }
        var workers = [];
        for (var wi = 0; wi < Math.min(CHUNK_CONCURRENCY, chunks.length); wi++) workers.push(worker());
        var p = Promise.all(workers).then(function () {
            for (var k = 0; k < chunks.length; k++) { if (!results[k] || !results[k].ok) return results[k] || { ok: false, status: 502, error: 'provider_incomplete' }; }
            if (chunks.length === 1) { _cachePut(h, results[0].audio); return { ok: true, audio: results[0].audio }; }
            var raw = results.map(function (r) { return r.audio; });
            var ff = opts.ffmpeg !== undefined ? opts.ffmpeg : _ffmpegPath(env);
            return (ff ? joinWithFfmpeg(ff, raw, JOIN_GAP_SEC) : Promise.resolve(null)).then(function (joined) {
                // Repli : simple mise bout à bout (en-têtes retirés), comme avant.
                var buf = joined || Buffer.concat(raw.map(stripMp3Headers));
                _cachePut(h, buf);
                return { ok: true, audio: buf, joined: !!joined };
            });
        }).catch(function (e) {
            console.warn('[JEREMIE VOIX] appel impossible : ' + (e && e.message));
            return { ok: false, status: 502, error: 'provider_unreachable' };
        }).then(function (out) { inflight.delete(h); return out; });
        inflight.set(h, p);
        return p;
    }

    function status() {
        return { last_error: lastError, no_voice_today: capHits.get(_day()) || 0, stt: sttOff ? 'off (clé sans accès)' : 'on' };
    }
    return { isEnabled: isEnabled, issueTicket: issueTicket, audioForTicket: audioForTicket, status: status, _tickets: tickets, _usage: usage };
}

module.exports = { numbersToWordsFr: numbersToWordsFr, frNumber: frNumber, speechDiff: speechDiff, speechIsBad: speechIsBad, splitStablePhrases: splitStablePhrases, createVoice: createVoice, cleanForSpeech: cleanForSpeech, speakUnits: speakUnits, SPEECH_ALIASES: SPEECH_ALIASES, splitForSpeech: splitForSpeech, leadContext: leadContext, stripMp3Headers: stripMp3Headers, joinWithFfmpeg: joinWithFfmpeg, CHUNK_CHARS: CHUNK_CHARS, config: config, voiceSettings: voiceSettings, MAX_CHARS: MAX_CHARS };
