/* « Comment avez-vous connu GENESIS ? » (texte validé par FA GENESIS, 2026-12-01).
 * Question facultative des 4 formulaires d'inscription (app client, app prestataire, register.html,
 * partner-register.html) : cases à cocher (plusieurs réponses possibles) ; « Autre » ouvre un champ
 * qu'il faut alors remplir. Couvre les inscriptions faites depuis l'app installée via un store,
 * dont l'origine n'est jamais transmise (admin → Croissance › D'où viennent les inscrits).
 * Usage : <div data-heard-from id="…"></div> (rendu automatique), puis HeardFrom.read(id) →
 * { values: [...], other: '...' } ou { error }. ES5 uniquement (anciennes WebView). Les libellés
 * sont des nœuds texte séparés : traduits par AppI18n (dictionnaires app-i18n-<lang>.js). */
(function () {
  var OPTIONS = [
    ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['linkedin', 'LinkedIn'], ['facebook', 'Facebook'],
    ['proche', 'Un proche (bouche-à-oreille)'], ['prestataire', 'Un prestataire GENESIS'],
    ['ecole_asso', 'Mon école ou mon association'], ['google', 'Recherche Google'],
    ['store', 'App Store / Google Play'], ['autre', 'Autre']
  ];
  var MSG_OTHER = 'Précisez comment vous avez connu GENESIS.';
  function tr(t) { try { return (window.AppI18n && AppI18n.t) ? AppI18n.t(t) : t; } catch (e) { return t; } }
  function injectCss() {
    if (document.getElementById('hf-style')) return;
    var st = document.createElement('style');
    st.id = 'hf-style';
    st.textContent =
      '.hf{border:none;margin:0 0 14px;padding:0;min-width:0;}' +
      '.hf-title{font-size:13px;font-weight:700;color:inherit;margin:0 0 2px;padding:0;}' +
      '.hf-opt{font-weight:400;opacity:.6;}' +
      '.hf-hint{font-size:11.5px;opacity:.6;margin:0 0 8px;}' +
      '.hf-grid{display:flex;flex-wrap:wrap;gap:6px;}' +
      '.hf-item{display:inline-flex;align-items:center;gap:6px;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:6px 11px;font-size:12.5px;cursor:pointer;line-height:1.2;user-select:none;}' +
      '.hf-item input{width:15px;height:15px;margin:0;accent-color:#FFD700;cursor:pointer;flex:none;}' +
      '.hf-item.on{border-color:#FFD700;background:rgba(255,215,0,.10);}' +
      '.hf-item:focus-within{outline:2px solid #FFD700;outline-offset:2px;}' +
      '.hf-other{display:none;width:100%;box-sizing:border-box;margin-top:8px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.2);color:inherit;border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit;}' +
      '.hf-other.on{display:block;}' +
      '.hf-other.err{border-color:#f87171;}' +
      '.hf-err{display:none;color:#f87171;font-size:12px;margin-top:6px;}' +
      '.hf-err.on{display:block;}';
    (document.head || document.documentElement).appendChild(st);
  }
  function render(el) {
    if (typeof el === 'string') el = document.getElementById(el);
    if (!el || el.getAttribute('data-hf-done')) return;
    el.setAttribute('data-hf-done', '1');
    injectCss();
    var id = el.id || ('hf' + Math.random().toString(36).slice(2, 8));
    var h = '<fieldset class="hf"><legend class="hf-title"><span>Comment avez-vous connu GENESIS ?</span> <span class="hf-opt">(facultatif)</span></legend>' +
      '<div class="hf-hint">Plusieurs réponses possibles.</div><div class="hf-grid">';
    for (var i = 0; i < OPTIONS.length; i++) {
      h += '<label class="hf-item"><input type="checkbox" value="' + OPTIONS[i][0] + '" data-hf-box><span>' + OPTIONS[i][1] + '</span></label>';
    }
    h += '</div><input type="text" class="hf-other" maxlength="80" id="' + id + '-other" placeholder="Précisez comment vous nous avez connus" autocomplete="off">' +
      '<div class="hf-err" id="' + id + '-err">' + MSG_OTHER + '</div></fieldset>';
    el.innerHTML = h;
    var boxes = el.querySelectorAll('[data-hf-box]');
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].addEventListener('change', function () {
        var lab = this.parentNode; if (lab) lab.className = 'hf-item' + (this.checked ? ' on' : '');
        if (this.value === 'autre') {
          var o = el.querySelector('.hf-other');
          if (o) { o.className = 'hf-other' + (this.checked ? ' on' : ''); if (this.checked) { try { o.focus(); } catch (e) {} } }
          if (!this.checked) clearError(el);
        }
      });
    }
    var other = el.querySelector('.hf-other');
    if (other) other.addEventListener('input', function () { if (this.value.trim().length >= 2) clearError(el); });
  }
  function clearError(el) {
    var e = el.querySelector('.hf-err'); if (e) e.className = 'hf-err';
    var o = el.querySelector('.hf-other'); if (o) o.className = o.className.replace(' err', '');
  }
  // → { values: [...], other: '' } ; { error } si « Autre » est coché sans précision (message affiché sous le champ).
  function read(el) {
    if (typeof el === 'string') el = document.getElementById(el);
    if (!el) return { values: [], other: '' };
    var values = [], boxes = el.querySelectorAll('[data-hf-box]');
    for (var i = 0; i < boxes.length; i++) if (boxes[i].checked) values.push(boxes[i].value);
    var o = el.querySelector('.hf-other');
    var other = (o && values.indexOf('autre') !== -1) ? String(o.value || '').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (values.indexOf('autre') !== -1 && other.length < 2) {
      var e = el.querySelector('.hf-err'); if (e) e.className = 'hf-err on';
      if (o) { o.className = 'hf-other on err'; try { o.focus(); } catch (x) {} }
      return { error: tr(MSG_OTHER), values: values, other: '' };
    }
    clearError(el);
    return { values: values, other: other };
  }
  // Ajoute la réponse au corps de la requête d'inscription (rien si aucune case cochée).
  function attach(body, el) {
    var r = read(el);
    if (r.error) return r;
    if (r.values.length) { body.heard_from = r.values; if (r.other) body.heard_from_other = r.other; }
    return r;
  }
  function renderAll() {
    var els = document.querySelectorAll('[data-heard-from]');
    for (var i = 0; i < els.length; i++) render(els[i]);
  }
  window.HeardFrom = { render: render, read: read, attach: attach, renderAll: renderAll, OPTIONS: OPTIONS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderAll);
  else renderAll();
})();
