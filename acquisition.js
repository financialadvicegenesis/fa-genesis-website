/* Origine des inscriptions (admin → « Croissance », 2026-12-01).
 * Retient d'où vient le visiteur — paramètres utm_* / src= d'un lien de campagne, ou nom du site
 * d'origine (instagram.com…) — pour l'envoyer avec le formulaire d'inscription. Rien n'est envoyé
 * tant que la personne ne crée pas de compte. Jamais l'adresse complète de la page d'origine.
 * Désactivé si « Cookies analytiques » a été refusé (fa_cookie_prefs). Conservé 90 jours.
 * ES5 uniquement (anciennes WebView). */
(function () {
  var KEY = 'fa_acq', TTL = 90 * 86400000;
  function allowed() {
    try { var p = JSON.parse(localStorage.getItem('fa_cookie_prefs') || '{}'); return p.analytiques !== false; } catch (e) { return true; }
  }
  function param(name) {
    var m = new RegExp('[?&]' + name + '=([^&#]*)').exec(location.search || '');
    if (!m) return '';
    try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).slice(0, 60); } catch (e) { return ''; }
  }
  function refHost() {
    var r = document.referrer || '';
    var m = /^https?:\/\/([^\/?#:]+)/i.exec(r);
    if (!m) return '';
    var h = m[1].toLowerCase();
    if (h === location.hostname || /(^|\.)(fagenesis\.com|onrender\.com)$/.test(h)) return '';
    return h;
  }
  function platform() {
    try { if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) return window.Capacitor.getPlatform(); } catch (e) {}
    return 'web';
  }
  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (v && v.at && Date.now() - v.at < TTL) return v;
    } catch (e) {}
    return null;
  }
  try {
    if (!allowed()) { try { localStorage.removeItem(KEY); } catch (e) {} }
    else {
      var src = param('utm_source') || param('src');
      var host = refHost();
      // Dernière origine connue (un passage « direct » n'efface pas une campagne récente).
      if (src || host) {
        localStorage.setItem(KEY, JSON.stringify({
          source: src, medium: param('utm_medium'), campaign: param('utm_campaign'),
          ref_host: src ? '' : host, at: Date.now()
        }));
      }
    }
  } catch (e) {}
  // Appelé par les formulaires d'inscription : objet à joindre au corps de la requête.
  window.faAcquisition = function () {
    var out = { platform: platform() };
    if (!allowed()) return out;
    var v = read();
    if (v) { out.source = v.source || ''; out.medium = v.medium || ''; out.campaign = v.campaign || ''; out.ref_host = v.ref_host || ''; out.at = v.at; }
    return out;
  };
})();
