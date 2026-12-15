(function () {
  'use strict';
  var token = '';
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function f(n, d) { return n == null ? '' : Number(n).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function api(path) {
    return fetch(path, { headers: { Authorization: 'Bearer ' + token } }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r;
    });
  }
  function load() {
    token = document.getElementById('token').value.trim();
    Promise.all([api('/admin/stats').then(function (r) { return r.json(); }), api('/admin/api/calculations?limit=500').then(function (r) { return r.json(); })])
      .then(function (res) {
        var st = res[0], rows = res[1];
        document.getElementById('stats').textContent = 'Всего расчётов: ' + st.calculations + ' · уникальных сессий: ' + st.sessions;
        document.getElementById('tools').hidden = false;
        document.getElementById('rows').innerHTML = '<thead><tr><th>Дата (UTC)</th><th>Событие</th><th>Сценарий</th><th>Cu %</th><th>Au g/t</th><th>Ag g/t</th>' +
          '<th>Базис</th><th>TC</th><th>Нетто $/DMT</th><th>Объём DMT</th><th>Сумма $</th><th>Сессия</th></tr></thead><tbody>' +
          rows.map(function (r) {
            var i = r.inputs || {}, l = i.logistics || {}, t = i.terms || {};
            return '<tr><td>' + esc(r.created_at.replace('T', ' ').replace('+00:00', '')) + '</td><td>' + esc(r.event) + '</td><td>' + esc(r.scenario_name) +
              '</td><td class="n">' + f(r.cu_pct, 2) + '</td><td class="n">' + f(r.au_gpt, 2) + '</td><td class="n">' + f(r.ag_gpt, 1) +
              '</td><td>' + esc((l.basis || '') + ' ' + (l.place || '')) + '</td><td class="n">' + f(t.tc, 2) +
              '</td><td class="n">' + f(r.net_usd_dmt, 2) + '</td><td class="n">' + f(t.volume, 0) + '</td><td class="n">' + f(r.total_usd, 0) +
              '</td><td class="muted">' + esc((r.session_id || '').slice(0, 8)) + '</td></tr>';
          }).join('') + '</tbody>';
      })
      .catch(function () { document.getElementById('stats').textContent = 'Неверный токен или админка отключена.'; });
  }
  function csv() {
    api('/admin/export.csv').then(function (r) { return r.blob(); }).then(function (b) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(b); a.download = 'calculations.csv';
      document.body.appendChild(a); a.click(); a.remove();
    });
  }
  document.getElementById('loadBtn').addEventListener('click', load);
  document.getElementById('token').addEventListener('keydown', function (e) { if (e.key === 'Enter') load(); });
  document.getElementById('csvBtn').addEventListener('click', csv);
})();
