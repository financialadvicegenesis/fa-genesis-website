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

var API_BASE = 'https://api.elevenlabs.io';
var DEFAULT_MODEL = 'eleven_multilingual_v2';
var MAX_CHARS = 2500;               // une réponse plus longue est lue jusqu'à la fin de phrase précédente
var TICKET_TTL_MS = 30 * 60 * 1000; // ticket valable 30 min
var MAX_TICKETS = 3000;
var CACHE_MAX_BYTES = 40 * 1024 * 1024; // 40 Mo d'audio en mémoire au plus
var FETCH_TIMEOUT_MS = 45000;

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
        dailyGuest: _int(env.JEREMIE_VOICE_GUEST_DAILY_CHARS, 4000)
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
function cleanForSpeech(text, lang) {
    var t = String(text || '');
    t = t.replace(/```[\s\S]*?```/g, ' ');
    t = t.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');          // [texte](lien) → texte
    t = t.replace(/\bhttps?:\/\/\S+/gi, ' ');
    t = t.replace(/\bwww\.\S+/gi, ' ');
    t = t.replace(/[*_`#>~|]+/g, ' ');
    t = t.replace(/^\s*[-•▪◦–]\s+/gm, '');                       // puces
    try { t = t.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, ' '); } catch (e) {}
    t = speakUnits(t, lang);
    t = t.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
    if (t.length > MAX_CHARS) {
        var cut = t.slice(0, MAX_CHARS);
        var end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('.\n'));
        t = (end > MAX_CHARS * 0.5 ? cut.slice(0, end + 1) : cut).trim();
    }
    return t;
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

    function _day() { return new Date(now()).toISOString().slice(0, 10); }
    function _purge() {
        var t = now();
        tickets.forEach(function (v, k) { if (v.exp < t) tickets.delete(k); });
        while (tickets.size > MAX_TICKETS) tickets.delete(tickets.keys().next().value);
        var d = _day();
        usage.forEach(function (v, k) { if (k.indexOf(d + '|') !== 0) usage.delete(k); });
    }
    function _hash(cfg, text) {
        return crypto.createHash('sha256').update(cfg.voice + '|' + cfg.model + '|' + text).digest('hex');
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
        var used = usage.get(uKey) || 0;
        var cap = guest ? cfg.dailyGuest : cfg.dailyAccount;
        if (used + text.length > cap) return null;
        usage.set(uKey, used + text.length);
        var ticket = 'JV-' + crypto.randomBytes(16).toString('hex');
        tickets.set(ticket, { text: text, exp: now() + TICKET_TTL_MS });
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
        var h = _hash(cfg, t.text);
        var hit = _cacheGet(h);
        if (hit) return Promise.resolve({ ok: true, audio: hit, cached: true });
        if (inflight.has(h)) return inflight.get(h);
        var url = API_BASE + '/v1/text-to-speech/' + encodeURIComponent(cfg.voice) + '?output_format=mp3_44100_128';
        var p = fetchFn(url, {
            method: 'POST',
            headers: { 'xi-api-key': cfg.key, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg' },
            body: JSON.stringify({ text: t.text, model_id: cfg.model }),
            timeout: FETCH_TIMEOUT_MS
        }).then(function (r) {
            if (!r.ok) {
                return r.text().catch(function () { return ''; }).then(function (body) {
                    console.warn('[JEREMIE VOIX] ElevenLabs ' + r.status + ' : ' + String(body || '').slice(0, 300));
                    return { ok: false, status: 502, error: 'provider_' + r.status };
                });
            }
            return r.buffer().then(function (buf) {
                if (!buf || !buf.length) return { ok: false, status: 502, error: 'empty_audio' };
                _cachePut(h, buf);
                return { ok: true, audio: buf };
            });
        }).catch(function (e) {
            console.warn('[JEREMIE VOIX] appel impossible : ' + (e && e.message));
            return { ok: false, status: 502, error: 'provider_unreachable' };
        }).then(function (out) { inflight.delete(h); return out; });
        inflight.set(h, p);
        return p;
    }

    return { isEnabled: isEnabled, issueTicket: issueTicket, audioForTicket: audioForTicket, _tickets: tickets, _usage: usage };
}

module.exports = { createVoice: createVoice, cleanForSpeech: cleanForSpeech, speakUnits: speakUnits, config: config, MAX_CHARS: MAX_CHARS };
