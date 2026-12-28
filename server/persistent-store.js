/**
 * FA GENESIS - Persistent Store (MongoDB Atlas)
 *
 * Résout le problème de perte de données sur Render free tier :
 * les fichiers JSON sont effacés à chaque redéploiement.
 *
 * Ce module :
 * 1. Au démarrage : restaure toutes les données depuis MongoDB → fichiers JSON locaux
 * 2. À chaque save : écrit dans le fichier JSON local ET dans MongoDB
 *
 * Configuration : variable d'environnement MONGODB_URI
 * Ex: mongodb+srv://user:pass@cluster.mongodb.net/fagenesis?retryWrites=true&w=majority
 */

var MongoClient = null;
var db = null;
var connected = false;
var connectionError = null;
var uriPresent = false;

// Collections à persister
var COLLECTIONS = [
    'vigie_blackbox',
    'partner_credentials',
    'user_credentials',
    'users',
    'orders',
    'partners',
    'partner-assignments',
    'partner_requests',
    'partner-uploads',
    'partner-comments',
    'partner_reviews',
    'blocked-dates',
    'sessions',
    'admin_sessions',
    'projects',
    'livrables',
    'feedbacks',
    'settings',
    'push-subscriptions',
    'fcm_tokens',
    'payouts',
    'wallets',
    'withdrawals',
    'genesis_projects',
    // Données critiques métier
    'actualites',
    'dispatches',
    'disputes',
    'events',
    'promotions',
    'reservations',
    'messages',
    'chat',
    'chat-archives',
    'support-tickets',
    'notifications',
    'partner-subprofiles',
    'contracts',
    'campagnes',
    'contournement-log',
    'client-errors',
    'user-reports',
    'user-blocks',
    // Justificatifs étudiants (avant : jamais persistés, perdus à chaque redéploiement)
    'student_certificates',
    // Prospection de prestataires (admin)
    'prospects',
    // Notifications d'offres : état du passage quotidien + journal (plafonds, mesure des ouvertures)
    'discovery_push',
    'discovery_push_log',
    // Jérémie : messages de la bulle (historique) + conversation (avant : jamais persistée,
    // effacée à chaque redéploiement)
    'jeremie_messages',
    'jeremie_memory',
    // Visites invitées (mesure d'audience anonyme, admin → « Invités »)
    'guest_visits',
    // Recherches sans résultat, comptées par jour sans lien avec une personne (admin → « Croissance »)
    'demand_signals',
    // Intérêt par métier (recherches avec résultat, fiches consultées), compté par jour sans lien
    // avec une personne (admin → « Croissance »)
    'interest_signals',
    // Santé de la plateforme (admin) : dernier téléchargement de sauvegarde, compteurs quotidiens
    'admin_health',
    // Tâches du dirigeant (admin)
    'admin_tasks',
    // Documents du dirigeant (métadonnées ; les fichiers sont dans le bucket GridFS admin_documents)
    'admin_documents',
    // Objectifs du dirigeant (admin)
    'admin_goals',
    'admin_conversations',
    'admin_memory',
    // Horaires fixes de la semaine du dirigeant (admin › Me former › Ma semaine)
    'admin_schedule',
    'admin_watch',
    'admin_lessons',
    // Notifications programmées pour plus tard (avant : fichier local, perdues à chaque redéploiement)
    'scheduled_notifs',
    // Équivalences de métiers validées par l'admin (GENESIS DEMAND INTELLIGENCE, 2026-12-20)
    'trade_aliases',
    // Analyses de la semaine (agent marketing de l'admin → « Croissance »)
    'growth_analyses',
    // Historique des recommandations (GENESIS GROWTH INTELLIGENCE, 2026-12-20)
    'growth_recommendations',
    'finance_ledger',
    // Vigie GENESIS : incidents techniques détectés (2026-12-20)
    'vigie_incidents',
    // Connecteur GENESIS pour Claude : hachage de la clé + journal des appels (2026-12-20)
    'claude_connector'
];

/**
 * Connexion à MongoDB Atlas
 */
async function connect() {
    var uri = process.env.MONGODB_URI;
    if (!uri) {
        console.log('[PERSISTENT-STORE] MONGODB_URI non défini - mode fichiers JSON uniquement (données perdues au redéploiement)');
        connectionError = 'MONGODB_URI non défini dans les variables d\'environnement';
        return false;
    }

    uriPresent = true;
    // Masquer le mot de passe dans les logs
    var maskedUri = uri.replace(/:([^@]+)@/, ':***@');
    console.log('[PERSISTENT-STORE] MONGODB_URI détecté: ' + maskedUri);

    try {
        var { MongoClient: MC } = require('mongodb');
        console.log('[PERSISTENT-STORE] Package mongodb chargé OK');

        var client = new MC(uri, {
            serverSelectionTimeoutMS: 10000,
            connectTimeoutMS: 10000
        });
        console.log('[PERSISTENT-STORE] Tentative de connexion...');
        await client.connect();

        // Test rapide: lister les collections
        db = client.db('fagenesis');
        var collections = await db.listCollections().toArray();
        console.log('[PERSISTENT-STORE] Connecté à MongoDB Atlas - ' + collections.length + ' collections existantes');

        connected = true;
        connectionError = null;
        return true;
    } catch (err) {
        console.error('[PERSISTENT-STORE] ERREUR connexion MongoDB:');
        console.error('[PERSISTENT-STORE]   Message: ' + err.message);
        console.error('[PERSISTENT-STORE]   Code: ' + (err.code || 'N/A'));
        console.error('[PERSISTENT-STORE]   Name: ' + (err.name || 'N/A'));
        if (err.message && err.message.indexOf('ENOTFOUND') !== -1) {
            console.error('[PERSISTENT-STORE]   CAUSE PROBABLE: Le hostname du cluster est incorrect ou le cluster est en pause');
        }
        if (err.message && (err.message.indexOf('authentication') !== -1 || err.message.indexOf('auth') !== -1)) {
            console.error('[PERSISTENT-STORE]   CAUSE PROBABLE: Mauvais utilisateur ou mot de passe dans MONGODB_URI');
        }
        if (err.message && (err.message.indexOf('IP') !== -1 || err.message.indexOf('whitelist') !== -1 || err.message.indexOf('network') !== -1)) {
            console.error('[PERSISTENT-STORE]   CAUSE PROBABLE: L\'IP de Render n\'est pas dans la whitelist MongoDB Atlas');
        }
        if (err.message && err.message.indexOf('timeout') !== -1) {
            console.error('[PERSISTENT-STORE]   CAUSE PROBABLE: Timeout - vérifiez que 0.0.0.0/0 est dans Network Access sur MongoDB Atlas');
        }
        connectionError = err.message;
        connected = false;
        return false;
    }
}


// Libère l'espace d'une collection VIDE qui occupe encore de la place (2026-12-22 : `partners`, 0
// document mais 103 Mo réservés après la perte des comptes). Une collection sans AUCUN document
// (pas même un marqueur de lot) ne contient que du vide : la supprimer ne perd rien, elle est
// recréée à la prochaine écriture.
async function reclaimEmptyCollections() {
    var freed = [];
    try {
        var names = (await db.listCollections().toArray()).map(function(c) { return c.name; });
        for (var i = 0; i < names.length; i++) {
            var n = names[i];
            if (COLLECTIONS.indexOf(n) === -1 || _restoreFailed[n]) continue;
            var cs = await db.command({ collStats: n });
            if ((cs.count || 0) !== 0 || (cs.storageSize || 0) < 8 * 1048576) continue;
            var again = await db.collection(n).find({}).toArray();
            if (again.length !== 0) continue;
            await db.collection(n).drop();
            freed.push(n + ' (' + Math.round(cs.storageSize / 104857.6) / 10 + ' Mo)');
        }
        if (freed.length) { _space = { at: 0, used: null }; console.log('[PERSISTENT-STORE] Espace libéré (collections vides supprimées) : ' + freed.join(', ')); }
    } catch (e) { console.error('[PERSISTENT-STORE] Libération d\'espace impossible:', e.message); }
    return freed;
}

/**
 * Restaurer toutes les données depuis MongoDB → fichiers JSON locaux
 * Appelé au démarrage du serveur
 */
// ── Écriture / lecture SÛRES (2026-12-22, perte de tous les comptes prestataires) ──────────────
// Avant : deleteMany() puis insertMany(). Un arrêt du serveur entre les deux (Render coupe l'instance
// quand elle dépasse 512 Mo) laissait la collection VIDE, et le démarrage suivant restaurait du vide.
// Maintenant : les nouveaux documents sont d'abord écrits avec un numéro de lot (__fa_b), puis un
// document « validation » (__fa_commit) est ajouté EN DERNIER, puis seulement les anciens lots sont
// supprimés. À la lecture on prend le lot validé le plus récent et complet : une coupure à
// n'importe quel moment laisse toujours un lot entier.
var PROTECTED_MIN = 3; // une collection protégée de ≥ 3 éléments n'est jamais remplacée par du vide
var PROTECTED = ['partner_credentials', 'user_credentials', 'partners', 'users', 'orders', 'wallets', 'contracts', 'payouts', 'withdrawals', 'partner_requests',
    'dispatches', 'partner_reviews', 'disputes', 'partner-subprofiles', 'messages', 'chat'];
var BACKED_UP = ['partners', 'users', 'wallets', 'contracts', 'orders', 'payouts'];
var BACKUP_EVERY_MS = 10 * 60 * 1000;
var _lastCount = {};      // nom → nombre d'éléments connus (restauré ou écrit)
var _restoreFailed = {};  // nom → message : lecture impossible au démarrage, on n'écrase RIEN
var _restoreInfo = {};    // nom → { count, from: 'main' | 'backup' | 'file' }
var _lastBackupAt = {};

function _newBatchId() {
    return String(Date.now()).padStart(14, '0') + '-' + Math.random().toString(36).slice(2, 8);
}

// Documents lus → { docs (sans champs techniques), known } ; known=false si rien de lisible.
function _pickCommitted(rawDocs) {
    var commits = rawDocs.filter(function(d) { return d && d.__fa_commit; })
        .sort(function(x, y) { return String(y.__fa_b) < String(x.__fa_b) ? -1 : (String(y.__fa_b) > String(x.__fa_b) ? 1 : 0); });
    for (var i = 0; i < commits.length; i++) {
        var c = commits[i];
        var part = rawDocs.filter(function(d) { return d && !d.__fa_commit && d.__fa_b === c.__fa_b; });
        if (part.length === c.n) return { docs: part, known: true };
    }
    // Ancien format (avant ce changement) : documents sans numéro de lot.
    var legacy = rawDocs.filter(function(d) { return d && !d.__fa_commit && d.__fa_b === undefined; });
    if (legacy.length) return { docs: legacy, known: true };
    return { docs: [], known: false };
}
function _cleanDoc(doc) {
    var clean = Object.assign({}, doc);
    delete clean._id; delete clean.__fa_b; delete clean.__fa_commit;
    return clean;
}
async function _readCollection(collName) {
    var raw = await db.collection(collName).find({}).toArray();
    var picked = _pickCommitted(raw);
    return { docs: picked.docs.map(_cleanDoc), known: picked.known, rawCount: raw.length };
}
async function _writeBatch(collName, data) {
    var collection = db.collection(collName);
    var batch = _newBatchId();
    // Collection stockée comme UN objet (ex. « settings ») : un seul document marqué __fa_single (relu en objet au redémarrage).
    // Avant le 2026-12-28, `data.map` plantait sur un objet : les réglages (dont la remise à zéro du revenu) n'étaient jamais sauvegardés.
    var list = Array.isArray(data) ? data : (data && typeof data === 'object' ? [Object.assign({ __fa_single: true }, data)] : []);
    var docs = list.map(function(item) { return Object.assign({}, item, { __fa_b: batch }); });
    if (docs.length > 0) await collection.insertMany(docs);
    await collection.insertOne({ __fa_commit: true, __fa_b: batch, n: docs.length });
    await collection.deleteMany({ __fa_b: { $ne: batch } });
    _lastCount[collName] = docs.length;
}

/**
 * Restaurer toutes les données depuis MongoDB → fichiers JSON locaux
 * Appelé au démarrage du serveur
 */
async function restoreAllFromCloud(dataDir) {
    if (!connected || !db) return false;

    var fs = require('fs');
    var path = require('path');
    var restored = 0;

    for (var i = 0; i < COLLECTIONS.length; i++) {
        var collName = COLLECTIONS[i];
        var filePath = path.join(dataDir, collName + '.json');
        var done = false, lastErr = null;
        for (var attempt = 0; attempt < 3 && !done; attempt++) {
            try {
                var r = await _readCollection(collName);
                var from = 'main';
                if (r.docs.length === 0 && BACKED_UP.indexOf(collName) !== -1) {
                    // Collection vide : une copie de sauvegarde récente existe-t-elle ?
                    var bk = await _readCollection('backup_' + collName);
                    if (bk.docs.length > 0) {
                        r = bk; from = 'backup';
                        console.error('[PERSISTENT-STORE] ' + collName + ' VIDE dans MongoDB : restauration depuis la sauvegarde (' + bk.docs.length + ' éléments)');
                        await _writeBatch(collName, bk.docs);
                    }
                }
                if (r.docs.length > 0 || r.known) {
                    var _out = r.docs;
                    if (_out.length === 1 && _out[0] && _out[0].__fa_single) { _out = Object.assign({}, _out[0]); delete _out.__fa_single; }
                    if (r.docs.length > 0 || r.rawCount > 0) fs.writeFileSync(filePath, JSON.stringify(_out, null, 2), 'utf8');
                    if (r.docs.length > 0) { console.log('[PERSISTENT-STORE] Restauré ' + collName + ': ' + r.docs.length + ' documents' + (from === 'backup' ? ' (sauvegarde)' : '')); restored++; }
                }
                _lastCount[collName] = r.docs.length;
                _restoreInfo[collName] = { count: r.docs.length, from: from };
                delete _restoreFailed[collName];
                done = true;
            } catch (err) {
                lastErr = err;
                console.error('[PERSISTENT-STORE] Erreur restauration ' + collName + ' (essai ' + (attempt + 1) + '/3):', err.message);
                await new Promise(function(res) { setTimeout(res, 1500); });
            }
        }
        if (!done) _restoreFailed[collName] = (lastErr && lastErr.message) || 'lecture impossible';
    }

    var failed = Object.keys(_restoreFailed);
    if (failed.length) console.error('[PERSISTENT-STORE] RESTAURATION INCOMPLÈTE : ' + failed.join(', ') + ' — ces collections ne seront PAS écrasées dans MongoDB tant que le serveur n\'est pas redémarré.');
    await reclaimEmptyCollections();
    console.log('[PERSISTENT-STORE] Restauration terminée: ' + restored + '/' + COLLECTIONS.length + ' collections');
    return true;
}

/**
 * Persister une collection entière dans MongoDB
 * Appelé à chaque saveX() dans server.js
 *
 * IMPORTANT — sérialisation par collection : deleteMany()+insertMany() n'est PAS atomique.
 * server.js appelle souvent saveX() plusieurs fois de suite très rapidement (ex.
 * processDispatchPayout() sauvegarde payouts.json une fois pour créer l'entrée, puis une
 * seconde fois pour mettre à jour son statut) — sans sérialisation, deux appels
 * persistToCloud() concurrents pour LA MÊME collection peuvent s'entrelacer
 * (deleteManyA, deleteManyB, insertManyA, insertManyB) et faire ACCUMULER des doublons au
 * lieu de remplacer proprement le contenu. C'est exactement ce qui a fait grossir
 * payouts.json à plus de 1500 entrées dupliquées pour un seul partenaire. On maintient donc
 * une file d'attente par nom de collection : chaque appel attend que le précédent (sur la
 * même collection) soit terminé avant de faire son propre deleteMany+insertMany.
 */
var _persistQueues = {};
async function persistToCloud(collectionName, data) {
    if (!connected || !db) return false;

    var prev = _persistQueues[collectionName] || Promise.resolve();
    var next = prev.then(function() {
        return _doPersist(collectionName, data);
    }, function() {
        // Un échec précédent ne doit pas bloquer les persistances suivantes de cette collection.
        return _doPersist(collectionName, data);
    });
    // Éviter que la chaîne ne grossisse indéfiniment en mémoire si une persistance échoue.
    _persistQueues[collectionName] = next.catch(function() {});
    return next;
}

// ── Place disponible (cluster gratuit = 512 Mo ; capture Atlas du 2026-12-22 : 80 % utilisés) ──
// Écrire un lot neuf AVANT de supprimer l'ancien demande temporairement la taille de la collection
// en plus, et une copie de sauvegarde la double encore : sans contrôle, cela pourrait remplir le
// cluster (qui passe alors en lecture seule). On mesure l'occupation (au plus 1 fois / 60 s).
var _space = { at: 0, used: null };
// Taille du disque : variable MONGO_STORAGE_LIMIT_MB si elle existe, sinon celle que MongoDB annonce
// (clusters dédiés M10+ : fsTotalSize), sinon 10 Go (M10). Avant le 2026-12-22 : 512 Mo (cluster gratuit) —
// ce plafond bloquerait les écritures sur M10 bien avant que le disque soit plein.
var DEFAULT_LIMIT_MB = 10240;
var _limitSeen = null;
function _limitFromStats(st, envMb) {
    var env = parseInt(envMb, 10);
    if (env > 0) return env * 1048576;
    if (st && st.fsTotalSize > 536870912) return st.fsTotalSize;
    return DEFAULT_LIMIT_MB * 1048576;
}
function _storageLimitBytes() { return _limitSeen || _limitFromStats(null, process.env.MONGO_STORAGE_LIMIT_MB); }
// Niveau d'alerte d'après l'occupation : 'ok' | 'warn' (≥ 70 %) | 'critical' (≥ 85 %).
function storageLevel(used, limit) {
    if (!(used > 0) || !(limit > 0)) return { pct: null, level: 'ok' };
    var pct = Math.round(used / limit * 1000) / 10;
    return { pct: pct, level: pct >= 85 ? 'critical' : pct >= 70 ? 'warn' : 'ok' };
}
async function getStorageStatus() {
    if (!connected || !db) return null;
    try {
        var st = await db.command({ dbStats: 1 });
        _limitSeen = _limitFromStats(st, process.env.MONGO_STORAGE_LIMIT_MB);
        var used = Math.max((st.storageSize || 0) + (st.indexSize || 0), st.fsUsedSize || 0);
        var lv = storageLevel(used, _limitSeen);
        return { used_mb: Math.round(used / 104857.6) / 10, limit_mb: Math.round(_limitSeen / 104857.6) / 10, pct: lv.pct, level: lv.level };
    } catch (e) { return null; }
}
async function _usedBytes() {
    if (Date.now() - _space.at < 60000 && _space.used != null) return _space.used;
    try {
        var st = await db.command({ dbStats: 1 });
        _space = { at: Date.now(), used: (st.storageSize || 0) + (st.indexSize || 0) };
        _limitSeen = _limitFromStats(st, process.env.MONGO_STORAGE_LIMIT_MB);
    } catch (e) { _space = { at: Date.now(), used: null }; }
    return _space.used;
}
function _approxBytes(data) { try { return JSON.stringify(data || []).length; } catch (e) { return 0; } }

async function _doPersist(collectionName, data) {
    try {
        if (_restoreFailed[collectionName]) {
            console.error('[PERSISTENT-STORE] Écriture de ' + collectionName + ' REFUSÉE : sa restauration a échoué au démarrage (' + _restoreFailed[collectionName] + '), MongoDB n\'est pas écrasé.');
            return false;
        }
        var n = Array.isArray(data) ? data.length : (data && typeof data === 'object' ? 1 : 0);
        if (n === 0 && PROTECTED.indexOf(collectionName) !== -1 && (_lastCount[collectionName] || 0) >= PROTECTED_MIN) {
            console.error('[PERSISTENT-STORE] Écriture de ' + collectionName + ' REFUSÉE : liste vide alors que MongoDB en contient ' + _lastCount[collectionName] + ' (protection contre l\'effacement).');
            return false;
        }
        var used = await _usedBytes(), need = _approxBytes(data), limit = _storageLimitBytes();
        if (used != null && used + need * 1.3 > limit * 0.97) {
            console.error('[PERSISTENT-STORE] Écriture de ' + collectionName + ' REFUSÉE : MongoDB presque plein (' + Math.round(used / 1048576) + ' Mo sur ' + Math.round(limit / 1048576) + ' Mo), un lot de ' + Math.round(need / 1048576 * 10) / 10 + ' Mo ne tient pas. Libérez de la place (Atlas) ou passez à une offre supérieure.');
            return false;
        }
        await _writeBatch(collectionName, data);
        _space.used = used == null ? null : used + need;
        // Copie de sauvegarde (au plus une toutes les 10 min), écrite APRÈS la collection principale :
        // à tout instant l'une des deux est complète.
        if (n > 0 && BACKED_UP.indexOf(collectionName) !== -1 && Date.now() - (_lastBackupAt[collectionName] || 0) > BACKUP_EVERY_MS
            && used != null && used + need * 2.5 < limit * 0.85) {
            _lastBackupAt[collectionName] = Date.now();
            try { await _writeBatch('backup_' + collectionName, data); } catch (be) { console.error('[PERSISTENT-STORE] Sauvegarde ' + collectionName + ':', be.message); }
        }
        return true;
    } catch (err) {
        console.error('[PERSISTENT-STORE] Erreur persistance ' + collectionName + ':', err.message);
        return false;
    }
}


// Rapport de contenu (admin › Technique › Réparations) : où est la place, que contient MongoDB.
async function getReport() {
    if (!connected || !db) return { connected: false };
    var out = { connected: true, collections: [], total_storage_mb: null, restore: getRestoreReport() };
    try {
        var st = await db.command({ dbStats: 1 });
        out.total_storage_mb = Math.round(((st.storageSize || 0) + (st.indexSize || 0)) / 104857.6) / 10;
        out.data_size_mb = Math.round((st.dataSize || 0) / 104857.6) / 10;
    } catch (e) { out.stats_error = e.message; }
    var names = [];
    try { names = (await db.listCollections().toArray()).map(function(c) { return c.name; }); } catch (e) { out.list_error = e.message; }
    for (var i = 0; i < names.length; i++) {
        var n = names[i], row = { name: n };
        try {
            var cs = await db.command({ collStats: n });
            row.documents = cs.count; row.size_mb = Math.round((cs.size || 0) / 104857.6) / 10; row.storage_mb = Math.round((cs.storageSize || 0) / 104857.6) / 10;
        } catch (e) { row.error = e.message; }
        if (COLLECTIONS.indexOf(n) !== -1 || n.indexOf('backup_') === 0) {
            try { var r = await _readCollection(n); row.items = r.docs.length; } catch (e) { row.items_error = e.message; }
        }
        out.collections.push(row);
    }
    out.collections.sort(function(a, b) { return (b.storage_mb || 0) - (a.storage_mb || 0); });
    return out;
}

// Rapport de restauration (diagnostic admin / Vigie).
function getRestoreReport() { return { failed: Object.assign({}, _restoreFailed), info: Object.assign({}, _restoreInfo) }; }

/**
 * Vérifier si MongoDB est connecté
 */
function isConnected() {
    return connected;
}

/**
 * Statut détaillé pour le diagnostic
 */
function getStatus() {
    if (connected) return 'connected';
    if (uriPresent) return 'error: ' + (connectionError || 'connexion échouée');
    return 'not configured';
}

// Base MongoDB connectée (null sinon) — utilisée par media-store.js (GridFS, vidéos du portfolio).
function getDb() { return connected ? db : null; }

module.exports = {
    connect: connect,
    getDb: getDb,
    restoreAllFromCloud: restoreAllFromCloud,
    persistToCloud: persistToCloud,
    isConnected: isConnected,
    getStatus: getStatus,
    getRestoreReport: getRestoreReport,
    getReport: getReport,
    getStorageStatus: getStorageStatus,
    storageLevel: storageLevel,
    _limitFromStats: _limitFromStats,
    _internals: { reclaimEmptyCollections: reclaimEmptyCollections, _pickCommitted: _pickCommitted, _resetSpace: function() { _space = { at: 0, used: null }; }, _resetBackupThrottle: function() { _lastBackupAt = {}; }, _setDb: function(d) { db = d; connected = !!d; } }
};
