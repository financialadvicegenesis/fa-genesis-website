'use strict';
/**
 * Santé de la plateforme (2026-12-23) : tous les voyants de l'admin, calculés par une fonction PURE
 * (aucun accès réseau ni disque) à partir de mesures que le serveur lui fournit.
 * Niveaux : ok | warn | critical | unknown. Aucune valeur secrète n'y entre (booléens seulement).
 */
var DAY = 86400000;

function _mo(b) { return Math.round((+b || 0) / 104857.6) / 10; }
function _dur(s) { s = Math.max(0, Math.round(s)); if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min'; if (s < 86400) return Math.round(s / 3600) + ' h'; return Math.round(s / 86400) + ' j'; }

// Plus forte baisse récente d'un compteur : [{ key, now, peak, drop_pct }].
function shrinkReport(counts, daily, nowMs) {
    var out = [];
    ['partners', 'users', 'orders'].forEach(function(k) {
        var peak = 0;
        Object.keys(daily || {}).forEach(function(day) {
            var t = Date.parse(day + 'T12:00:00Z');
            if (nowMs - t <= 8 * DAY && daily[day] && daily[day][k] > peak) peak = daily[day][k];
        });
        var cur = (counts || {})[k] || 0;
        if (peak >= 5 && cur < peak * 0.7) out.push({ key: k, now: cur, peak: peak, drop_pct: Math.round((1 - cur / peak) * 100) });
    });
    return out;
}

function build(m) {
    var now = m.now, checks = [];
    function add(id, label, level, detail, hint) { checks.push({ id: id, label: label, level: level, detail: detail, hint: hint || null }); }

    // 1. Serveur
    var memLimit = m.memory_limit_mb || 512, memMb = m.memory_rss_mb;
    var memPct = memMb != null ? Math.round(memMb / memLimit * 100) : null;
    var lvl = memPct == null ? 'unknown' : memPct >= 90 ? 'critical' : memPct >= 75 ? 'warn' : 'ok';
    add('server', 'Serveur', m.ready === false ? 'critical' : lvl,
        'En ligne depuis ' + _dur(m.uptime_s) + (memPct != null ? ' · mémoire ' + memMb + ' Mo sur ' + memLimit + ' Mo (' + memPct + ' %)' : '') + (m.version ? ' · version ' + m.version : ''),
        lvl !== 'ok' ? 'Si la mémoire reste haute, il faudra une offre Render supérieure.' : null);
    if (m.uptime_s != null && m.uptime_s < 600) checks[checks.length - 1].detail += ' · vient de redémarrer';

    // 2. MongoDB
    var mongoOk = m.mongo_status === 'connected', failed = Object.keys(m.mongo_restore_failed || {});
    add('mongo', 'Base de données', !mongoOk ? 'critical' : failed.length ? 'critical' : 'ok',
        !mongoOk ? 'Non connectée (' + (m.mongo_status || 'inconnu') + ') : les données ne s’enregistrent pas.' : failed.length ? 'Connectée, mais ' + failed.length + ' collection(s) non restaurée(s) : ' + failed.join(', ') : 'Connectée',
        !mongoOk || failed.length ? 'Ouvrez Technique › Réparations et prévenez-moi.' : null);

    // 3. Place
    var s = m.storage;
    add('storage', 'Place de la base', !s ? 'unknown' : s.level === 'critical' ? 'critical' : s.level === 'warn' ? 'warn' : 'ok',
        !s ? 'Mesure indisponible' : s.used_mb + ' Mo sur ' + s.limit_mb + ' Mo (' + s.pct + ' %)',
        s && s.level !== 'ok' ? 'Libérez de la place (Technique › Réparations) ou passez à l’offre supérieure.' : null);

    // 4. Données : une chute brutale = perte probable
    var shr = shrinkReport(m.counts, m.daily_counts, now), c = m.counts || {};
    add('data', 'Volume des données', shr.length ? 'critical' : 'ok',
        shr.length ? 'Baisse anormale : ' + shr.map(function(x) { return x.key + ' ' + x.peak + ' → ' + x.now + ' (−' + x.drop_pct + ' %)'; }).join(' ; ')
            : (c.partners || 0) + ' prestataires · ' + (c.users || 0) + ' clients · ' + (c.orders || 0) + ' commandes',
        shr.length ? 'Téléchargez la sauvegarde et vérifiez MongoDB avant toute modification.' : null);

    // 5. Sauvegarde téléchargée
    var last = m.last_backup_at ? Date.parse(m.last_backup_at) : null, age = last ? (now - last) / DAY : null;
    add('backup', 'Sauvegarde sur votre ordinateur', age == null ? 'warn' : age > 14 ? 'critical' : age > 7 ? 'warn' : 'ok',
        age == null ? 'Jamais téléchargée' : 'Dernier téléchargement il y a ' + (age < 1 ? 'moins d’un jour' : Math.floor(age) + ' j'),
        age == null || age > 7 ? 'Téléchargez-la (Technique › Réparations) et gardez le fichier hors du site.' : null);

    // 6. Vigie
    var v = m.vigie || { count: 0 };
    add('vigie', 'Incidents ouverts (Vigie)', v.count ? (v.critical ? 'critical' : 'warn') : 'ok',
        v.count ? v.count + ' incident(s) ouvert(s)' + (v.critical ? ' dont ' + v.critical + ' critique(s)' : '') : 'Aucun incident ouvert',
        v.count ? 'Ouvrez Technique › Vigie.' : null);

    // 7. Services branchés (présence de la configuration, jamais la valeur)
    var sv = m.services || {}, labels = { stripe: 'Paiement par carte (Stripe)', paypal: 'PayPal', email: 'E-mails', push_web: 'Notifications web', push_native: 'Notifications Android / iOS', payouts: 'Versements (Wise)', claude: 'Analyse Claude', jwt: 'Sécurité des sessions' };
    Object.keys(labels).forEach(function(k) {
        if (!(k in sv)) return;
        add('svc_' + k, labels[k], sv[k] ? 'ok' : 'warn', sv[k] ? 'Configuré' : 'Non configuré sur le serveur', sv[k] ? null : 'Vérifiez les variables de Render si ce service doit être actif.');
    });

    var summary = { critical: 0, warn: 0, ok: 0, unknown: 0 };
    checks.forEach(function(x) { summary[x.level] = (summary[x.level] || 0) + 1; });
    return { generated_at: new Date(now).toISOString(), overall: summary.critical ? 'critical' : summary.warn ? 'warn' : 'ok', summary: summary, checks: checks };
}

// Instantané quotidien : garde le plus haut compteur de chaque jour, 14 jours.
function updateDaily(daily, counts, nowMs) {
    var d = Object.assign({}, daily || {}), key = new Date(nowMs).toISOString().slice(0, 10), cur = d[key] || {};
    ['partners', 'users', 'orders'].forEach(function(k) { cur[k] = Math.max(cur[k] || 0, (counts || {})[k] || 0); });
    d[key] = cur;
    Object.keys(d).forEach(function(day) { if (nowMs - Date.parse(day + 'T12:00:00Z') > 14 * DAY) delete d[day]; });
    return d;
}

module.exports = { build: build, shrinkReport: shrinkReport, updateDaily: updateDaily };
