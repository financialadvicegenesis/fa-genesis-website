'use strict';
// Horaires de la semaine du dirigeant (admin › Me former › Ma semaine) : des créneaux fixes par jour, modifiables.
// Logique pure (sans réseau ni écriture). Planning PROPOSÉ au départ pour un dirigeant qui prépare aussi une thèse
// du lundi au samedi : travail profond le matin, direction ensuite, un créneau fixe « Me former » chaque jour, repos le soir.
// Ce n'est qu'une proposition de départ : chaque créneau se modifie, s'ajoute ou se retire dans l'admin.
var DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
var KINDS = {
    these: 'Thèse', lecture: 'Lecture du livre', formation: 'Me former', direction: 'Direction de GENESIS', operations: 'Opérations',
    sante: 'Santé et énergie', pause: 'Pause et repas', repos: 'Repos', autre: 'Autre'
};
var MAX_BLOCKS = 14;

function _b(start, end, label, kind) { return { start: start, end: end, label: label, kind: kind }; }
function defaults() {
    var semaine = [
        _b('06:30', '07:15', 'Réveil, marche ou sport', 'sante'),
        _b('07:15', '07:30', 'Petit-déjeuner et priorités du jour', 'pause'),
        _b('07:30', '09:30', 'Thèse : travail profond (écriture, analyse)', 'these'),
        _b('09:30', '10:00', 'Pause', 'pause'),
        _b('10:00', '12:30', 'Direction : À traiter, messagerie, décisions', 'direction'),
        _b('12:30', '13:30', 'Déjeuner et marche', 'pause'),
        _b('13:30', '14:15', 'Me former : cours du jour', 'formation'),
        _b('14:15', '17:30', 'Opérations : prestataires, clients, marketing', 'operations'),
        _b('17:30', '18:30', 'Lecture du livre', 'lecture'),
        _b('18:30', '19:00', 'Bilan de la journée et préparation de demain', 'direction'),
        _b('19:00', '19:30', 'Thèse : relecture de ce que j’ai écrit', 'these'),
        _b('19:30', '22:00', 'Soirée libre : repas, famille, déconnexion', 'repos')
    ];
    var out = {};
    ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'].forEach(function(d) { out[d] = semaine.map(function(x) { return Object.assign({}, x); }); });
    out.samedi = [
        _b('07:30', '08:00', 'Réveil, petit-déjeuner', 'pause'),
        _b('08:00', '12:00', 'Thèse : travail profond', 'these'),
        _b('12:00', '13:00', 'Déjeuner et marche', 'pause'),
        _b('13:00', '13:45', 'Me former : révision de la semaine et quiz', 'formation'),
        _b('13:45', '15:30', 'Thèse : relecture et plan de la semaine suivante', 'these'),
        _b('15:30', '16:30', 'Revue de la semaine : Objectifs et Tâches', 'direction'),
        _b('16:30', '22:00', 'Repos', 'repos')
    ];
    out.dimanche = [_b('00:00', '23:59', 'Repos complet', 'repos')];
    return out;
}

function toMin(s) { var m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s || '')); return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null; }
function fromMin(n) { return (n < 600 ? '0' : '') + Math.floor(n / 60) + ':' + (n % 60 < 10 ? '0' : '') + (n % 60); }

// Contrôle d'un planning reçu. Renvoie { error } ou { days } (jours dans l'ordre, créneaux triés).
function sanitize(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Planning invalide.' };
    var out = {};
    for (var i = 0; i < DAYS.length; i++) {
        var day = DAYS[i], list = input[day];
        if (list == null) { out[day] = []; continue; }
        if (!Array.isArray(list)) return { error: 'Planning invalide (' + day + ').' };
        if (list.length > MAX_BLOCKS) return { error: 'Trop de créneaux le ' + day + ' (' + MAX_BLOCKS + ' au plus).' };
        var blocks = [];
        for (var j = 0; j < list.length; j++) {
            var b = list[j] || {}, s = toMin(b.start), e = toMin(b.end);
            if (s == null || e == null) return { error: 'Heure invalide le ' + day + ' (format 07:30).' };
            if (e <= s) return { error: 'Le ' + day + ' : la fin d’un créneau doit être après son début.' };
            var label = String(b.label || '').replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
            if (!label) return { error: 'Le ' + day + ' : donnez un nom à chaque créneau.' };
            blocks.push({ start: fromMin(s), end: fromMin(e), label: label, kind: KINDS[b.kind] ? b.kind : 'autre', _s: s, _e: e });
        }
        blocks.sort(function(a, c) { return a._s - c._s; });
        for (var k = 1; k < blocks.length; k++) {
            if (blocks[k]._s < blocks[k - 1]._e) return { error: 'Le ' + day + ' : « ' + blocks[k - 1].label + ' » et « ' + blocks[k].label + ' » se chevauchent.' };
        }
        out[day] = blocks.map(function(x) { return { start: x.start, end: x.end, label: x.label, kind: x.kind }; });
    }
    return { days: out };
}

// record = { days, updated_at } enregistré, ou rien : on retombe sur le planning proposé.
function effective(record) {
    var r = record && record.days ? sanitize(record.days) : null;
    if (r && r.days) return { days: r.days, custom: true, updated_at: record.updated_at || null };
    return { days: defaults(), custom: false, updated_at: null };
}

// Créneau « Me former » d'un jour (texte « 13:30–14:15 »), ou '' s'il n'y en a pas.
function formationSlot(days, weekday) {
    var l = (days && days[weekday]) || [];
    for (var i = 0; i < l.length; i++) if (l[i].kind === 'formation') return l[i].start + '–' + l[i].end;
    return '';
}
module.exports = { DAYS: DAYS, KINDS: KINDS, MAX_BLOCKS: MAX_BLOCKS, defaults: defaults, sanitize: sanitize, effective: effective, formationSlot: formationSlot, toMin: toMin };
