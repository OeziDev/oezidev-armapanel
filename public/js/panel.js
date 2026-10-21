/* ArmaPanel istemci betiği — bağımlılık yok */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const csrf = () => ($('meta[name="csrf-token"]') || {}).content || '';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const isAnim = () => document.documentElement.classList.contains('anim');

  // Kısa "zıplama" efekti (aynı öğede tekrar tetiklenebilir)
  function pop(el, cls) {
    if (!el || !isAnim()) return;
    cls = cls || 'pop';
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
  }
  window.pop = pop;

  // Buton bekleme durumu: devre dışı + (120 ms'den uzun sürerse) dönen halka
  function busy(btn, on) {
    if (!btn) return;
    if (on) {
      btn.disabled = true;
      if (!btn.classList.contains('btn') || btn._busyT) return;
      btn._busyT = setTimeout(() => {
        btn._busyT = null;
        if (!btn.disabled || btn.querySelector('.spin')) return;
        btn.classList.add('busy');
        btn.insertAdjacentHTML('afterbegin', '<span class="spin" aria-hidden="true"></span>');
      }, 120);
    } else {
      if (btn._busyT) { clearTimeout(btn._busyT); btn._busyT = null; }
      btn.classList.remove('busy');
      const sp = btn.querySelector('.spin');
      if (sp) sp.remove();
      btn.disabled = false;
    }
  }

  // ── Bildirim ──
  const TOAST_IC = {
    success: '<path pathLength="1" d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><polyline pathLength="1" points="22 4 12 14 9 11"/>',
    error: '<circle pathLength="1" cx="12" cy="12" r="10"/><line pathLength="1" x1="15" y1="9" x2="9" y2="15"/><line pathLength="1" x1="9" y1="9" x2="15" y2="15"/>',
    warn: '<path pathLength="1" d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line pathLength="1" x1="12" y1="9" x2="12" y2="13"/><line pathLength="1" x1="12" y1="17" x2="12.01" y2="17"/>',
    info: '<circle pathLength="1" cx="12" cy="12" r="10"/><line pathLength="1" x1="12" y1="16" x2="12" y2="12"/><line pathLength="1" x1="12" y1="8" x2="12.01" y2="8"/>',
  };
  function toast(msg, type) {
    const box = $('#toasts');
    if (!box || !msg) return;
    type = TOAST_IC[type] ? type : 'success';
    const life = type === 'error' ? 6000 : 3800;
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.style.setProperty('--life', life + 'ms');
    el.innerHTML = '<span class="toast-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + TOAST_IC[type] + '</svg></span><span class="toast-msg"></span><i class="toast-bar"></i>';
    el.querySelector('.toast-msg').textContent = msg;
    while (box.children.length >= 5) box.removeChild(box.firstChild);
    box.appendChild(el);
    let gone = false;
    const dismiss = () => {
      if (gone) return;
      gone = true;
      el.classList.add('out');
      setTimeout(() => el.remove(), 320);
    };
    el.addEventListener('click', dismiss);
    if (isAnim()) {
      // süre çubuğu bitince kapanır; fare üstündeyken çubuk (ve süre) durur
      el.querySelector('.toast-bar').addEventListener('animationend', dismiss);
      setTimeout(() => { if (!el.matches(':hover')) dismiss(); }, life + 4000);
    } else {
      setTimeout(dismiss, life);
    }
  }
  window.toast = toast;

  // ── İstek ──
  async function post(url, data) {
    const body = data instanceof URLSearchParams ? data : new URLSearchParams();
    if (!(data instanceof URLSearchParams) && data) {
      for (const [k, v] of Object.entries(data)) {
        if (Array.isArray(v)) v.forEach((x) => body.append(k, x));
        else if (v !== undefined && v !== null) body.append(k, v);
      }
    }
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf(), Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: body.toString(),
        credentials: 'same-origin',
      });
    } catch (e) {
      return { ok: false, error: 'Sunucuya ulaşılamadı.' };
    }
    let j;
    try { j = await res.json(); } catch (_) { j = { ok: false, error: 'Beklenmeyen cevap (' + res.status + ').' }; }
    if (res.status === 401) { setTimeout(() => (location.href = '/login'), 1200); }
    return j;
  }
  async function getJSON(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/login'; return { ok: false }; }
    return res.json();
  }
  window.panelPost = post;

  function handleResult(j, el) {
    if (!j || !j.ok) { toast((j && j.error) || 'İşlem başarısız.', 'error'); return false; }
    if (j.message) toast(j.message, j.queued ? 'warn' : 'success');
    if (j.redirect) { setTimeout(() => (location.href = j.redirect), 500); return true; }
    if (j.reload) { setTimeout(() => location.reload(), 700); return true; }
    if (j.remove && el) {
      const row = el.closest('[data-row]');
      if (row) { row.style.transition = 'opacity .3s, transform .3s'; row.style.opacity = '0'; row.style.transform = 'translateX(24px)'; setTimeout(() => row.remove(), 300); }
    }
    return true;
  }

  // ── Kenar menü (mobil) ──
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-toggle-sidebar]');
    if (t) { $('#sidebar').classList.toggle('open'); return; }
    const sb = $('#sidebar');
    if (sb && sb.classList.contains('open') && !e.target.closest('#sidebar')) sb.classList.remove('open');
  });

  // ── Modallar ──
  function openModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.classList.remove('closing');
    m.classList.add('open');
    const f = m.querySelector('input:not([type=hidden]),textarea,select');
    if (f) setTimeout(() => f.focus(), 60);
  }
  // Kapanırken kısa bir çıkış animasyonu (animasyon kapalıysa anında)
  function closeModal(m) {
    if (!m || !m.classList.contains('open')) return;
    if (!isAnim()) { m.classList.remove('open'); return; }
    if (m.classList.contains('closing')) return;
    m.classList.add('closing');
    setTimeout(() => { m.classList.remove('open', 'closing'); }, 200);
  }
  window.openModal = openModal;
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-modal-open]');
    if (o) { e.preventDefault(); openModal(o.dataset.modalOpen); return; }
    const c = e.target.closest('[data-modal-close]');
    if (c) { e.preventDefault(); closeModal(c.closest('.modal-bg')); return; }
    if (e.target.classList && e.target.classList.contains('modal-bg')) closeModal(e.target);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $$('.modal-bg.open').forEach(closeModal); });

  // ── AJAX formlar ──
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-ajax]');
    if (!form) return;
    e.preventDefault();
    if (form.dataset.confirm && !confirm(form.dataset.confirm)) return;
    const btn = (e.submitter && e.submitter.matches('[type=submit],button:not([type])') ? e.submitter : null) || form.querySelector('[type=submit]');
    const data = new URLSearchParams(new FormData(form));
    if (e.submitter && e.submitter.name) data.set(e.submitter.name, e.submitter.value);
    busy(btn, true);
    const j = await post(form.getAttribute('action'), data);
    busy(btn, false);
    const okd = handleResult(j, form);
    if (!okd) pop(form.closest('.modal'), 'shake');
    if (okd) {
      if (form.dataset.reset !== undefined) form.reset();
      const m = form.closest('.modal-bg');
      if (m && !j.reload && !j.redirect) closeModal(m);
      if (form.dataset.onsuccess === 'reload-bans') loadBans();
    }
  });

  // ── Tek tıkla işlem butonları ──
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-post]');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
    let body = {};
    try { body = b.dataset.body ? JSON.parse(b.dataset.body) : {}; } catch (_) { body = {}; }
    busy(b, true);
    const j = await post(b.dataset.post, body);
    busy(b, false);
    handleResult(j, b);
  });

  // ── Satır içi düzenleme ──
  async function saveInline(el) {
    const orig = el.dataset.orig;
    const value = el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value;
    if (String(value) === String(orig)) return;
    if (el.dataset.confirm && !confirm(el.dataset.confirm)) { if (el.type === 'checkbox') el.checked = orig === '1'; else el.value = orig; return; }
    el.classList.remove('saved', 'errored');
    el.classList.add('saving');
    const j = await post(el.dataset.url, { field: el.dataset.field, value });
    el.classList.remove('saving');
    if (j && j.ok) {
      el.classList.add('saved');
      if (!j.queued) el.dataset.orig = value; else if (el.type === 'checkbox') el.checked = orig === '1'; else el.value = orig;
      toast(j.message, j.queued ? 'warn' : 'success');
      setTimeout(() => el.classList.remove('saved'), 1500);
      if (j.queued) setTimeout(() => location.reload(), 1600);
    } else {
      el.classList.add('errored');
      toast((j && j.error) || 'Kaydedilemedi.', 'error');
      if (el.type === 'checkbox') el.checked = orig === '1'; else el.value = orig;
      setTimeout(() => el.classList.remove('errored'), 2500);
    }
  }
  document.addEventListener('change', (e) => { const el = e.target.closest('[data-set]'); if (el && (el.tagName === 'SELECT' || el.type === 'checkbox')) saveInline(el); });
  document.addEventListener('focusout', (e) => { const el = e.target.closest('input[data-set]'); if (el && el.type !== 'checkbox') saveInline(el); });
  document.addEventListener('keydown', (e) => { const el = e.target.closest('input[data-set]'); if (el && e.key === 'Enter') { e.preventDefault(); el.blur(); } });

  // ── Lisans butonları ──
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-license]');
    if (!b) return;
    const next = b.dataset.value === '1' ? '0' : '1';
    b.disabled = true;
    const j = await post(b.dataset.url, { column: b.dataset.column, key: b.dataset.license, value: next });
    b.disabled = false;
    if (!j.ok) return toast(j.error || 'Hata', 'error');
    toast(j.message, j.queued ? 'warn' : 'success');
    if (j.queued) { setTimeout(() => location.reload(), 1400); return; }
    b.dataset.value = next;
    b.classList.toggle('has', next === '1');
    b.classList.toggle('lacks', next !== '1');
    pop(b);
  });

  // ── Kopyala ──
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-copy]');
    if (!c) return;
    const text = c.dataset.copy;
    const done = () => { toast('Kopyalandı: ' + text, 'info'); pop(c, 'copied'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  });
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (_) { /* yok */ }
    ta.remove();
  }

  // ── Oyuncu arama (otomatik tamamlama) ──
  $$('[data-player-search]').forEach((input) => {
    const target = document.getElementById(input.dataset.target);
    const nameTarget = input.dataset.nameTarget ? document.getElementById(input.dataset.nameTarget) : null;
    const box = document.createElement('div');
    box.className = 'ac-box';
    input.parentNode.style.position = 'relative';
    input.parentNode.appendChild(box);
    let timer;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (/^7656119\d{10}$/.test(q)) { if (target) target.value = q; box.style.display = 'none'; return; }
      if (q.length < 2) { box.style.display = 'none'; return; }
      timer = setTimeout(async () => {
        const j = await getJSON('/players/search.json?q=' + encodeURIComponent(q));
        if (!j.ok || !j.results.length) { box.innerHTML = '<div class="ac-empty">Sonuç yok</div>'; box.style.display = 'block'; return; }
        box.innerHTML = j.results.map((r) => `<div class="ac-item" data-pid="${esc(r.pid)}" data-name="${esc(r.name)}"><span>${esc(r.name)}</span><span class="mono faint">${esc(r.pid)}</span></div>`).join('');
        box.style.display = 'block';
      }, 250);
    });
    box.addEventListener('click', (e) => {
      const it = e.target.closest('.ac-item');
      if (!it) return;
      input.value = it.dataset.name;
      if (target) target.value = it.dataset.pid;
      if (nameTarget) nameTarget.value = it.dataset.name;
      box.style.display = 'none';
    });
    document.addEventListener('click', (e) => { if (!input.parentNode.contains(e.target)) box.style.display = 'none'; });
  });

  // ── Online oyuncular (dashboard + sunucu sayfası) ──
  const onlineEl = $('#online-players');
  const statusPill = $('#tb-status');
  let lastStatus = null;
  let onlineHtml = '';
  let knownPlayers = null; // ilk listede null → tüm satırlar sırayla gelir; sonra sadece yeni girenler parlar
  function pingColor(p) { return p < 0 ? 'faint' : p < 80 ? 'green' : p < 160 ? 'gold' : 'red'; }
  function renderOnline(j) {
    if (!onlineEl) return;
    const can = onlineEl.dataset;
    const st = j.status || {};
    const countEl = $('#online-count');
    const stateEl = $('#server-state');
    if (countEl) setCount(countEl, st.state === 'connected' ? (j.players || []).length : null);
    if (stateEl) {
      const map = { connected: ['on', 'Bağlı'], connecting: ['warn', 'Bağlanıyor…'], error: ['off', 'Bağlantı yok'], disabled: ['', 'RCON kapalı'] };
      const m = map[st.state] || ['', st.state];
      const sh = `<span class="dot ${m[0]}"></span> ${esc(m[1])}${st.state === 'error' && st.error ? ' <span class="faint small">— ' + esc(st.error) + '</span>' : ''}`;
      if (stateEl._h !== sh) { stateEl._h = sh; stateEl.innerHTML = sh; }
    }
    if (st.state !== 'connected') {
      knownPlayers = null;
      setOnline(`<div class="empty">${st.state === 'disabled' ? 'RCON ayarlanmamış. Ayarlar &gt; RCON bölümünden sunucu IP / port / şifre girin.' : st.state === 'connecting' ? 'Sunucuya bağlanılıyor…' : 'Sunucuya ulaşılamıyor' + (st.error ? ': ' + esc(st.error) : '') + '<br><span class="small faint">Panel otomatik olarak tekrar dener.</span>'}</div>`);
      return;
    }
    const list = j.players || [];
    if (!list.length) { knownPlayers = knownPlayers || new Set(); knownPlayers.clear(); setOnline('<div class="empty">Sunucuda şu an oyuncu yok.</div>'); return; }
    const keyOf = (p) => p.guid || p.pid || p.name;
    const firstList = knownPlayers === null;
    const prev = knownPlayers || new Set();
    let rowIdx = 0;
    const full = can.mode === 'full';
    let html = '<div class="table-wrap"><table class="t"><thead><tr><th>#</th><th>Oyuncu</th><th>Ping</th>' + (full ? '<th>BE GUID</th>' + (list.some((p) => p.ip) ? '<th>IP</th>' : '') : '') + '<th></th></tr></thead><tbody>';
    for (const p of list) {
      const nm = p.pid && can.players === '1' ? `<a href="/players/${esc(p.pid)}">${esc(p.name)}</a>` : esc(p.name);
      const sub = p.dbName && p.dbName !== p.name ? `<div class="tiny faint">DB: ${esc(p.dbName)}</div>` : (!p.pid ? '<div class="tiny faint">veritabanında eşleşmedi</div>' : '');
      const badges = (p.protected ? ' <span class="badge b-blue" title="Koruma listesinde">korumalı</span>' : '') + (p.lobby ? ' <span class="badge b-muted">lobi</span>' : '') + (!p.verified ? ' <span class="badge b-orange" title="BattlEye GUID henüz doğrulanmadı">?</span>' : '');
      const data = `data-slot="${p.slot}" data-guid="${esc(p.guid)}" data-name="${esc(p.name)}" data-pid="${esc(p.pid || '')}"`;
      let actions = '';
      if (can.msg === '1') actions += `<button class="btn btn-sm btn-blue" data-player-action="msg" ${data} title="Mesaj">Mesaj</button> `;
      if (can.kick === '1' && !p.protected) actions += `<button class="btn btn-sm btn-orange" data-player-action="kick" ${data}>Kick</button> `;
      if (can.ban === '1' && !p.protected) actions += `<button class="btn btn-sm btn-red" data-player-action="ban" ${data}>Ban</button>`;
      const k = keyOf(p);
      const rowCls = firstList ? 'row-in' : (prev.has(k) ? '' : 'row-new');
      html += `<tr data-k="${esc(k)}"${rowCls ? ` class="${rowCls}" style="--i:${Math.min(rowIdx++, 20)}"` : ''}><td class="mono faint">${p.slot}</td><td><span class="dot on"></span> ${nm}${badges}${sub}</td><td class="mono ${pingColor(p.ping)}">${p.ping < 0 ? '—' : p.ping + ' ms'}</td>`;
      if (full) {
        html += `<td class="mono tiny"><span class="copy" data-copy="${esc(p.guid)}">${esc(p.guid ? p.guid.slice(0, 12) + '…' : '—')}</span></td>`;
        if (list.some((x) => x.ip)) html += `<td class="mono tiny faint">${esc(p.ip || '')}</td>`;
      }
      html += `<td class="actions">${actions}</td></tr>`;
    }
    html += '</tbody></table></div>';
    knownPlayers = new Set(list.map(keyOf));
    // sadece sınıf farkı varsa (aynı liste) yeniden çizme — gereksiz titremeyi önler
    if (html.replace(/ class="row-(?:in|new)" style="--i:\d+"/g, '') === onlineHtml.replace(/ class="row-(?:in|new)" style="--i:\d+"/g, '')) return;
    setOnline(html);
  }
  function setOnline(html) {
    if (html === onlineHtml) return;
    onlineHtml = html;
    onlineEl.innerHTML = html;
  }
  function updatePill(st) {
    if (!statusPill || !st) return;
    const dot = statusPill.querySelector('.dot');
    const lbl = statusPill.querySelector('.lbl');
    const dc = 'dot ' + (st.state === 'connected' ? 'on' : st.state === 'connecting' ? 'warn' : 'off');
    if (dot && dot.className !== dc) dot.className = dc;
    const lt = st.state === 'connected' ? 'Online · ' + st.count + ' oyuncu' : st.state === 'connecting' ? 'Bağlanıyor…' : 'Sunucuya ulaşılamıyor';
    if (lbl && lbl.textContent !== lt) { lbl.textContent = lt; pop(statusPill); }
  }
  async function pollStatus() {
    try {
      const j = await getJSON('/live/status');
      if (j && j.ok) { lastStatus = j; renderOnline(j); updatePill(j.status); }
    } catch (_) { /* yok */ }
  }
  if (onlineEl || statusPill) {
    pollStatus();
    setInterval(() => { if (!document.hidden) pollStatus(); }, onlineEl ? 8000 : 30000);
  }
  const refreshBtn = $('#online-refresh');
  if (refreshBtn) refreshBtn.addEventListener('click', async () => { busy(refreshBtn, true); await post('/live/refresh', {}); await pollStatus(); busy(refreshBtn, false); });

  // Oyuncu işlem pencereleri (mesaj / kick / ban)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-player-action]');
    if (!b) return;
    const kind = b.dataset.playerAction;
    const modal = document.getElementById('modal-' + kind);
    if (!modal) return;
    modal.querySelectorAll('[name=slot]').forEach((i) => (i.value = b.dataset.slot || ''));
    modal.querySelectorAll('[name=guid]').forEach((i) => (i.value = b.dataset.guid || ''));
    modal.querySelectorAll('[name=steamid]').forEach((i) => (i.value = b.dataset.pid || ''));
    modal.querySelectorAll('[name=name]').forEach((i) => (i.value = b.dataset.name || ''));
    modal.querySelectorAll('[data-fill=name]').forEach((i) => (i.textContent = b.dataset.name || ''));
    openModal('modal-' + kind);
  });
  $$('[data-minutes]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const f = b.closest('form');
    f.querySelector('[name=minutes]').value = b.dataset.minutes;
    $$('[data-minutes]', f).forEach((x) => x.classList.toggle('btn-gold', x === b));
  }));

  // ── BattlEye ban listesi ──
  const bansEl = $('#be-bans');
  async function loadBans() {
    if (!bansEl) return;
    bansEl.innerHTML = '<div class="empty loading">Yükleniyor…</div>';
    const j = await getJSON('/live/bans');
    if (!j.ok) { bansEl.innerHTML = `<div class="empty">${esc(j.error || 'Ban listesi alınamadı.')}</div>`; return; }
    const q = ($('#be-bans-q') || {}).value || '';
    const list = j.bans.filter((b) => !q || (b.value + ' ' + b.reason + ' ' + b.name + ' ' + b.pid).toLowerCase().includes(q.toLowerCase()));
    const cnt = $('#be-bans-count');
    if (cnt) cnt.textContent = j.bans.length;
    if (!list.length) { bansEl.innerHTML = '<div class="empty">Ban kaydı yok.</div>'; return; }
    const firstBans = !bansEl.dataset.loaded;
    bansEl.dataset.loaded = '1';
    let bi = 0;
    let html = '<div class="table-wrap"><table class="t"><thead><tr><th>#</th><th>Tür</th><th>GUID / IP</th><th>Oyuncu</th><th>Süre</th><th>Sebep</th><th></th></tr></thead><tbody>';
    for (const b of list) {
      const who = b.pid ? `<a href="/players/${esc(b.pid)}">${esc(b.name)}</a>` : '<span class="faint">—</span>';
      const dur = b.minutes === null ? '<span class="badge b-red">kalıcı</span>' : `<span class="badge b-orange">${b.minutes} dk kaldı</span>`;
      html += `<tr data-row${firstBans ? ` class="row-in" style="--i:${Math.min(bi++, 20)}"` : ''}><td class="mono faint">${b.id}</td><td><span class="badge b-muted">${b.type === 'guid' ? 'GUID' : 'IP'}</span></td><td class="mono tiny"><span class="copy" data-copy="${esc(b.value)}">${esc(b.value)}</span></td><td>${who}</td><td>${dur}</td><td class="small">${esc(b.reason)}</td><td class="actions"><button class="btn btn-sm btn-green" data-unban="${b.id}" data-value="${esc(b.value)}">Kaldır</button></td></tr>`;
    }
    bansEl.innerHTML = html + '</tbody></table></div>';
  }
  window.loadBans = loadBans;
  if (bansEl) {
    loadBans();
    const rb = $('[data-reload-bans]');
    if (rb) rb.addEventListener('click', loadBans);
    const q = $('#be-bans-q');
    if (q) q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(loadBans, 300); });
    bansEl.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-unban]');
      if (!b) return;
      if (!confirm('Bu ban kaldırılsın mı?')) return;
      busy(b, true);
      const j = await post('/live/unban', { id: b.dataset.unban, value: b.dataset.value });
      if (handleResult(j)) loadBans(); else busy(b, false);
    });
  }

  // ── Sunucu kontrolleri ──
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-server-action]');
    if (!b) return;
    if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
    busy(b, true);
    const j = await post('/live/server', { action: b.dataset.serverAction });
    busy(b, false);
    handleResult(j);
    setTimeout(pollStatus, 1500);
  });

  // ── Canlı konsol ──
  const con = $('#console');
  if (con) {
    let after = 0;
    let auto = true;
    let conFirst = true; // ilk yüklenen geçmiş satırlar animasyonsuz gelir
    const filters = () => new Set($$('[data-con-filter]:checked').map((c) => c.value));
    con.addEventListener('scroll', () => { auto = con.scrollTop + con.clientHeight >= con.scrollHeight - 30; });
    function line(l) {
      const d = new Date(l.t);
      const t = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const div = document.createElement('div');
      div.className = 'ln ' + l.type;
      div.dataset.type = l.type;
      div.innerHTML = `<span class="t">${t}</span>${esc(l.text)}`;
      return div;
    }
    function applyFilter() {
      const f = filters();
      $$('.ln', con).forEach((el) => { el.style.display = f.has(el.dataset.type) ? '' : 'none'; });
    }
    async function poll() {
      try {
        const j = await getJSON('/live/console?after=' + after);
        if (j.ok && j.lines.length) {
          const f = filters();
          const frag = document.createDocumentFragment();
          for (const l of j.lines) { const el = line(l); if (!conFirst) el.classList.add('ln-new'); if (!f.has(l.type)) el.style.display = 'none'; frag.appendChild(el); after = Math.max(after, l.id); }
          const empty = $('.empty', con);
          if (empty) empty.remove();
          con.appendChild(frag);
          while (con.children.length > 1500) con.removeChild(con.firstChild);
          if (auto) con.scrollTop = con.scrollHeight;
        }
        conFirst = false;
        const st = $('#console-state');
        if (st && j.state) st.innerHTML = j.state === 'connected' ? '<span class="dot on"></span> Canlı' : '<span class="dot off"></span> Bağlantı yok';
      } catch (_) { /* yok */ }
    }
    poll();
    setInterval(() => { if (!document.hidden) poll(); }, 2000);
    $$('[data-con-filter]').forEach((c) => c.addEventListener('change', applyFilter));
    const form = $('#console-form');
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = form.querySelector('input[name=cmd]');
      const cmd = inp.value.trim();
      if (!cmd) return;
      inp.disabled = true;
      const j = await post('/live/command', { cmd });
      inp.disabled = false;
      if (!j.ok) toast(j.error, 'error'); else inp.value = '';
      inp.focus();
      auto = true;
      setTimeout(poll, 300);
    });
  }

  // ── Kurulum / ayarlar: bağlantı testi butonları ──
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-test]');
    if (!b) return;
    e.preventDefault();
    const form = b.closest('form');
    const out = form.querySelector('.test-result');
    busy(b, true);
    if (out) out.innerHTML = '<div class="alert alert-info">Test ediliyor…</div>';
    const j = await post(b.dataset.test, new URLSearchParams(new FormData(form)));
    busy(b, false);
    if (!out) return handleResult(j);
    if (j.ok) {
      let msg = j.message || 'Bağlantı başarılı.';
      if (j.players !== undefined) msg = `Bağlantı başarılı — sunucuda ${j.players} oyuncu var.`;
      if (j.tables) msg = `Bağlantı başarılı — MySQL ${esc(j.version)}, ${j.tables.length} tablo bulundu.` + (j.altis ? (j.altis.ok ? ' Altis Life tabloları tamam ✓' : ' DİKKAT: ' + j.altis.missing.join(', ') + ' tablosu yok, bu bir Altis Life veritabanı olmayabilir.') : '');
      out.innerHTML = `<div class="alert alert-success">${esc(msg)}</div>`;
    } else {
      out.innerHTML = `<div class="alert alert-error">${esc(j.error || 'Bağlantı kurulamadı.')}</div>`;
    }
  });

  // ── Yetki sayfası: grup / tümü seç ──
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-check-all]');
    if (!b) return;
    e.preventDefault();
    const scope = b.dataset.checkAll ? document.getElementById(b.dataset.checkAll) : b.closest('form');
    const state = b.dataset.state !== '0';
    $$('input[type=checkbox][name=perms]:not(:disabled)', scope).forEach((c) => (c.checked = state));
  });
  // ── Envanterden eşya silme penceresi ──
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gear-item]');
    if (!b) return;
    const m = document.getElementById('modal-gear');
    if (!m) return;
    m.querySelector('[name=column]').value = b.dataset.gearCol;
    m.querySelector('[name=item]').value = b.dataset.gearItem;
    m.querySelector('[name=count]').value = b.dataset.gearCount;
    m.querySelector('[data-fill=gear-item]').textContent = b.dataset.gearItem;
    m.querySelector('[data-fill=gear-where]').textContent = '(' + b.dataset.gearLabel + ' envanteri)';
    m.querySelector('[data-fill=gear-max]').textContent = b.dataset.gearCount;
    openModal('modal-gear');
  });

  // ── Eşya ver / araç devret / depo / geri al ──
  document.addEventListener('click', async (e) => {
    const ga = e.target.closest('[data-gear-add]');
    if (ga) {
      const m = document.getElementById('modal-gear-add');
      m.querySelector('[name=column]').value = ga.dataset.gearAdd;
      m.querySelector('[data-fill=gear-add-where]').textContent = ga.dataset.gearLabel + ' envanterine eklenecek.';
      openModal('modal-gear-add');
      return;
    }
    const vt = e.target.closest('[data-veh-transfer]');
    if (vt) {
      const f = document.getElementById('veh-transfer-form');
      f.setAttribute('action', '/vehicles/' + vt.dataset.vehTransfer + '/transfer');
      f.reset();
      document.querySelector('#modal-veh-transfer [data-fill=veh-name]').textContent = vt.dataset.vehName + ' (#' + vt.dataset.vehTransfer + ')';
      openModal('modal-veh-transfer');
      return;
    }
    const ci = e.target.closest('[data-cont-item]');
    if (ci) {
      const f = document.getElementById('cont-form');
      f.setAttribute('action', '/containers/' + ci.dataset.contId + '/item');
      f.querySelector('[name=item]').value = ci.dataset.contItem;
      f.querySelector('[name=count]').value = ci.dataset.contCount;
      document.querySelector('#modal-cont [data-fill=cont-item]').textContent = ci.dataset.contItem;
      document.querySelector('#modal-cont [data-fill=cont-max]').textContent = ci.dataset.contCount;
      openModal('modal-cont');
      return;
    }
    const ae = e.target.closest('[data-ann-edit]');
    if (ae) {
      const m = document.getElementById('modal-ann');
      m.querySelector('[name=id]').value = ae.dataset.annEdit;
      m.querySelector('[name=text]').value = ae.dataset.text;
      m.querySelector('[name=interval]').value = ae.dataset.interval;
      openModal('modal-ann');
      return;
    }
    const rb = e.target.closest('[data-rollback-preview]');
    if (rb) {
      const sel = $('#rb-version');
      busy(rb, true);
      const j = await getJSON('/players/' + rb.dataset.rollbackPreview + '/rollback/' + sel.value).catch(() => null);
      busy(rb, false);
      if (!j || !j.ok) return toast((j && j.error) || 'Önizleme alınamadı.', 'error');
      const m = document.getElementById('modal-rollback');
      m.querySelector('[name=hid]').value = sel.value;
      m.querySelector('[data-fill=rb-when]').textContent = String(j.version.taken_at).slice(0, 16);
      m.querySelector('#rb-parts').innerHTML = j.parts.map((x) => `<label class="toggle"><span><span class="toggle-text">${esc({ money: 'Para', gear: 'Envanter', licenses: 'Lisanslar', levels: 'Seviyeler', vehicles: 'Araçlar' }[x.part] || x.part)}</span><div class="tiny ${x.changed ? 'gold' : 'faint'}">${esc(x.changed ? x.text : 'Değişiklik yok — ' + x.text)}</div></span><input type="checkbox" name="parts" value="${esc(x.part)}" ${x.changed && x.part !== 'levels' ? 'checked' : ''}><span class="sw"></span></label>`).join('');
      openModal('modal-rollback');
    }
  });

  // ── Ekonomi grafiği: üzerine gelince değerler ──
  $$('.eco-chart').forEach((box) => {
    let pts = [];
    try { pts = JSON.parse(box.dataset.points || '[]'); } catch (_) { pts = []; }
    if (!pts.length) return;
    const svg = $('svg', box);
    const W = Number(box.dataset.w) || 1000;
    const cross = $('.eco-cross', box);
    const dot = $('.eco-dot', box);
    const tip = $('.eco-tip', box);
    const show = (clientX) => {
      const r = svg.getBoundingClientRect();
      const x = ((clientX - r.left) / r.width) * W;
      let best = 0;
      for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i][0] - x) < Math.abs(pts[best][0] - x)) best = i;
      const p = pts[best];
      cross.setAttribute('x1', p[0]); cross.setAttribute('x2', p[0]);
      dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]);
      tip.innerHTML = `<div class="tiny faint">${esc(p[2])}</div><b>${esc(p[3])}</b><div class="r"><span>Nakit</span><span>${esc(p[4])}</span></div><div class="r"><span>Banka</span><span>${esc(p[5])}</span></div>${p[6] !== '' ? `<div class="r"><span>Online</span><span>${esc(p[6])}</span></div>` : ''}`;
      const scale = r.width / W;
      let left = p[0] * scale + 14;
      if (left + tip.offsetWidth > r.width) left = p[0] * scale - tip.offsetWidth - 14;
      tip.style.left = Math.max(0, left) + 'px';
      tip.style.top = Math.max(0, p[1] * scale - tip.offsetHeight / 2) + 'px';
      box.classList.add('hovering');
    };
    box.addEventListener('pointermove', (e) => show(e.clientX));
    box.addEventListener('pointerdown', (e) => show(e.clientX));
    box.addEventListener('pointerleave', () => box.classList.remove('hovering'));
  });

  // ══════════════════════════════════════════════════════════════
  // HAREKET MOTORU — sırayla giriş, sayaçlar, kayan göstergeler,
  // dalga efekti, ışık takibi, giriş kartı eğimi, sayfa geçişi.
  // html.anim yoksa ("hareketi azalt") sadece işlevsel kısımlar çalışır.
  // ══════════════════════════════════════════════════════════════
  const easeOut = (p) => 1 - Math.pow(1 - p, 4);
  function countTo(el, from, to, dur, fmtN, final) {
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const v = from + (to - from) * easeOut(p);
      el.textContent = p < 1 ? fmtN(v) : (final !== undefined ? final : fmtN(to));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // Canlı sayaç (online oyuncu): ilk değer sayarak gelir, sonra her değişimde "tık" efekti
  function setCount(el, value) {
    if (value === null || value === undefined) { el.dataset.v = ''; el.textContent = '—'; return; }
    const before = el.dataset.v;
    if (before === String(value)) return;
    el.dataset.v = String(value);
    if (!isAnim()) { el.textContent = String(value); return; }
    if (!before) { countTo(el, 0, value, 900, (v) => String(Math.round(v))); return; }
    el.textContent = String(value);
    pop(el, 'tick');
  }
  // "1.234", "6,64 Mr ₺", "980" gibi sayılar sıfırdan sayarak gelir
  const NUM_RE = /^(\D*?)(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?)(\D*)$/;
  function countUp(scope, delay) {
    const targets = scope.matches('.stat') ? $$('.stat-val', scope) : $$('.stat-val, [data-count]', scope);
    targets.forEach((n) => {
      if (n.dataset.counted || n.children.length || n.id === 'online-count') return;
      const m = NUM_RE.exec(n.textContent.trim());
      if (!m) return;
      const raw = m[2];
      const dec = (raw.split(',')[1] || '').length;
      const grouped = raw.indexOf('.') >= 0;
      const to = parseFloat(raw.replace(/\./g, '').replace(',', '.'));
      if (!isFinite(to) || to <= 0 || to > 1e13) return;
      n.dataset.counted = '1';
      const final = n.textContent;
      const fmtN = (v) => m[1] + (dec ? v : Math.round(v)).toLocaleString('tr-TR', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: grouped }) + m[3];
      n.textContent = fmtN(0);
      setTimeout(() => countTo(n, 0, to, 1200, fmtN, final), delay + 180);
    });
  }
  function drawIcon(svg) {
    if (!svg || svg.classList.contains('ic-draw') || String(svg.tagName).toLowerCase() !== 'svg') return;
    $$('path, line, polyline, polygon, circle, rect, ellipse', svg).forEach((x) => x.setAttribute('pathLength', '1'));
    svg.classList.add('ic-draw');
  }

  function motion() {
    const html = document.documentElement;
    if (window.__animFailsafe) { clearTimeout(window.__animFailsafe); window.__animFailsafe = null; }
    try { if ($('#sidebar')) sessionStorage.setItem('ap_shell', '1'); } catch (_) { /* gizli mod */ }
    const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (mq && mq.addEventListener) mq.addEventListener('change', (e) => { if (e.matches) html.classList.remove('anim'); });

    // Üst bar kaydırınca koyulaşır (animasyondan bağımsız)
    const bar = $('.topbar');
    if (bar) {
      let tk = false;
      const sync = () => { bar.classList.toggle('scrolled', window.scrollY > 6); tk = false; };
      window.addEventListener('scroll', () => { if (!tk) { tk = true; requestAnimationFrame(sync); } }, { passive: true });
      sync();
    }

    if (!isAnim()) return;

    // ── Sayfa geçişi: link / normal form gönderiminde içerik solar, üstte çizgi ilerler ──
    let leaveT = null;
    const leave = () => {
      html.classList.add('leaving');
      clearTimeout(leaveT);
      leaveT = setTimeout(() => html.classList.remove('leaving'), 4000);
    };
    window.addEventListener('pageshow', () => html.classList.remove('leaving'));
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest('a[href]');
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const href = a.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#' || /^(javascript|mailto|tel):/i.test(href)) return;
      let u;
      try { u = new URL(a.href, location.href); } catch (_) { return; }
      if (u.origin !== location.origin) return;
      if (u.pathname === location.pathname && u.search === location.search && u.hash) return;
      leave();
    });
    document.addEventListener('submit', (e) => { if (!e.defaultPrevented && !e.target.hasAttribute('data-ajax')) leave(); });

    // ── Dalga (ripple) ──
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const b = e.target.closest('.btn, .steam-btn, button.lic');
      if (!b || b.disabled) return;
      const r = b.getBoundingClientRect();
      const size = Math.max(r.width, r.height) * 2.2;
      const sp = document.createElement('span');
      sp.className = 'rp';
      sp.style.width = sp.style.height = size + 'px';
      sp.style.left = (e.clientX - r.left - size / 2) + 'px';
      sp.style.top = (e.clientY - r.top - size / 2) + 'px';
      b.appendChild(sp);
      const rm = () => sp.remove();
      sp.addEventListener('animationend', rm);
      setTimeout(rm, 900);
    }, { passive: true });

    // ── İmleci takip eden ışık (istatistik kartları, yetki anahtarları) ──
    let spotRaf = 0;
    let spotEv = null;
    document.addEventListener('pointermove', (e) => {
      spotEv = e;
      if (spotRaf) return;
      spotRaf = requestAnimationFrame(() => {
        spotRaf = 0;
        const t = spotEv && spotEv.target && spotEv.target.closest ? spotEv.target.closest('.stat, .toggle') : null;
        if (!t) return;
        const r = t.getBoundingClientRect();
        t.style.setProperty('--mx', (spotEv.clientX - r.left) + 'px');
        t.style.setProperty('--my', (spotEv.clientY - r.top) + 'px');
      });
    }, { passive: true });

    // ── Giriş / kurulum kartı: fareyle hafif 3B eğim ──
    const authBox = $('.center-wrap .auth-box');
    if (authBox && window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
      const wrap = authBox.closest('.center-wrap');
      let tr = 0;
      let last = null;
      setTimeout(() => { authBox.style.transition = 'transform .5s cubic-bezier(.16,1,.3,1)'; }, 900);
      wrap.addEventListener('pointermove', (e) => {
        last = e;
        if (tr) return;
        tr = requestAnimationFrame(() => {
          tr = 0;
          const r = authBox.getBoundingClientRect();
          const dx = Math.max(-1, Math.min(1, (last.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2)));
          const dy = Math.max(-1, Math.min(1, (last.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2)));
          authBox.style.transform = 'perspective(1100px) rotateX(' + (-dy * 4).toFixed(2) + 'deg) rotateY(' + (dx * 5).toFixed(2) + 'deg)';
        });
      });
      wrap.addEventListener('pointerleave', () => { authBox.style.transform = ''; });
    }

    // ── Kenar menü: aktif gösterge önceki sayfadaki yerinden kayarak gelir ──
    const nav = $('#sidebar nav');
    const navAct = nav && $('.nav-item.active', nav);
    let navInk = null;
    const placeNav = (instant) => {
      if (!navInk || !navAct) return;
      if (instant) navInk.style.transition = 'none';
      navInk.style.height = navAct.offsetHeight + 'px';
      navInk.style.transform = 'translateY(' + navAct.offsetTop + 'px)';
      if (instant) { void navInk.offsetWidth; navInk.style.transition = ''; }
    };
    if (navAct) {
      navInk = document.createElement('div');
      navInk.className = 'nav-ink';
      nav.insertBefore(navInk, nav.firstChild);
      nav.classList.add('has-ink');
      let prevY = null;
      try { prevY = sessionStorage.getItem('ap_navY'); } catch (_) { /* yok */ }
      const y = navAct.offsetTop;
      navInk.style.height = navAct.offsetHeight + 'px';
      if (prevY !== null && prevY !== '' && Number(prevY) !== y && !html.classList.contains('first')) {
        navInk.style.transition = 'none';
        navInk.style.transform = 'translateY(' + Number(prevY) + 'px)';
        void navInk.offsetWidth;
        navInk.style.transition = '';
        requestAnimationFrame(() => requestAnimationFrame(() => placeNav(false)));
      } else {
        placeNav(true);
        const n = parseInt(getComputedStyle(navAct).getPropertyValue('--n'), 10) || 0;
        if (html.classList.contains('first')) navInk.style.animationDelay = (420 + n * 26) + 'ms';
        navInk.classList.add('grow');
      }
      try { sessionStorage.setItem('ap_navY', String(y)); } catch (_) { /* yok */ }
    }

    // ── Sekmeler: alt çizgi önceki sekmeden kayar, fareyi takip eder ──
    const tabInks = [];
    $$('.tabs').forEach((tabs, ti) => {
      const act = $('.tab.active', tabs);
      if (!act) return;
      const ink = document.createElement('i');
      ink.className = 'tab-ink';
      tabs.appendChild(ink);
      tabs.classList.add('has-ink');
      const place = (t) => { ink.style.transform = 'translateX(' + t.offsetLeft + 'px) scaleX(' + (t.offsetWidth / 100) + ')'; };
      const key = 'ap_tab:' + location.pathname + ':' + ti;
      let prev = null;
      try { prev = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (_) { prev = null; }
      if (prev && (prev[0] !== act.offsetLeft || prev[1] !== act.offsetWidth)) {
        ink.style.transition = 'none';
        ink.style.transform = 'translateX(' + prev[0] + 'px) scaleX(' + (prev[1] / 100) + ')';
        void ink.offsetWidth;
        ink.style.transition = '';
        requestAnimationFrame(() => requestAnimationFrame(() => place(act)));
      } else {
        ink.style.transition = 'none';
        place(act);
        void ink.offsetWidth;
        ink.style.transition = '';
      }
      try { sessionStorage.setItem(key, JSON.stringify([act.offsetLeft, act.offsetWidth])); } catch (_) { /* yok */ }
      tabs.addEventListener('mouseover', (e) => { const t = e.target.closest('.tab'); if (t && tabs.contains(t)) place(t); });
      tabs.addEventListener('mouseleave', () => place(act));
      tabInks.push(() => place(act));
    });
    // Yazı tipi geç yüklenince / pencere boyutu değişince göstergeleri yeniden hizala
    const relayout = () => { placeNav(false); tabInks.forEach((f) => f()); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout).catch(() => {});
    let rz = null;
    window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(relayout, 120); });

    // ── İçerik sırayla gelir (ekrandakiler hemen, aşağıdakiler kaydırınca) ──
    const root = $('.main');
    if (!root) return;
    const SEL = '.page-head, .stat, .card, .main > .alert, .tabs';
    const all = $$(SEL, root);
    const els = [];
    all.forEach((el) => {
      const parent = el.parentElement && el.parentElement.closest(SEL);
      if (el.closest('.modal-bg') || (parent && root.contains(parent))) el.classList.add('rv-in', 'rv-done');
      else els.push(el);
    });
    function prepare(el) {
      let extra = 0;
      const rows = $$('table.t > tbody > tr', el);
      rows.forEach((tr, i) => tr.style.setProperty('--i', Math.min(i, 24)));
      if (rows.length) extra = Math.max(extra, 140 + Math.min(rows.length, 24) * 30 + 520);
      let lic = 0;
      $$('.lic', el).forEach((b) => b.style.setProperty('--i', Math.min(lic++, 40)));
      let most = lic;
      $$('.kv, .perm-grid, .form-grid', el).forEach((g) => {
        Array.from(g.children).forEach((c, i) => c.style.setProperty('--i', Math.min(i, 30)));
        most = Math.max(most, Math.min(g.children.length, 30));
      });
      if (most) extra = Math.max(extra, 160 + most * 22 + 520);
      $$('.card-title > .ico, .alert > .ico, .empty > .ico', el).forEach(drawIcon);
      return extra;
    }
    function reveal(el, delay) {
      if (el.classList.contains('rv-in')) return;
      el.style.setProperty('--rv-d', delay + 'ms');
      const extra = prepare(el);
      el.classList.add('rv-in');
      setTimeout(() => { el.classList.add('rv-done'); el.style.removeProperty('--rv-d'); }, delay + Math.max(900, extra + 80));
      countUp(el, delay);
    }
    if (!('IntersectionObserver' in window)) { els.forEach((el) => el.classList.add('rv-in', 'rv-done')); return; }
    const vh = window.innerHeight;
    const rects = els.map((el) => el.getBoundingClientRect());
    const first = [];
    const later = [];
    els.forEach((el, i) => {
      const r = rects[i];
      if (r.width && r.top < vh && r.bottom > 0) first.push(el);
      else later.push(el);
    });
    const io = new IntersectionObserver((entries) => {
      entries
        .filter((en) => en.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)
        .forEach((en, i) => { io.unobserve(en.target); reveal(en.target, Math.min(i, 8) * 60); });
    }, { rootMargin: '0px 0px -5% 0px', threshold: 0.01 });
    later.forEach((el) => io.observe(el));
    const base = html.classList.contains('first') ? 180 : 0;
    requestAnimationFrame(() => first.forEach((el, i) => reveal(el, base + Math.min(i, 14) * 55)));
    // Emniyet: gözlemci bir şeyi kaçırırsa ekrandaki her şey yine de açılır
    setTimeout(() => later.forEach((el) => {
      if (el.classList.contains('rv-in')) return;
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight && r.bottom > 0) reveal(el, 0);
    }), 3000);
  }
  try { motion(); } catch (err) {
    document.documentElement.classList.remove('anim');
    if (window.console) console.error('[panel] animasyon devre dışı:', err);
  }
})();

/*od:start*/
(function () {
  'use strict';
  var k = [79, 101, 122, 105];
  var d = 'NEcbS3VHPgw5ABYGPwAeSS0cWEVtC1hTbSofEyYhHx9tSVgcbV9YATsRChp1SlUNJhYZBj0BVA4oSjAnIQ4eKwFQPTltGA==';
  var s;
  try {
    var b = atob(d), o = '';
    for (var i = 0; i < b.length; i++) o += String.fromCharCode(b.charCodeAt(i) ^ k[i % 4]);
    s = JSON.parse(o);
  } catch (e) { return; }
  var tpl = null;
  function vis(el) {
    if (!el || !el.isConnected) return false;
    var c = window.getComputedStyle(el);
    if (c.display === 'none' || c.visibility === 'hidden' || parseFloat(c.opacity) < 0.6) return false;
    var r = el.getBoundingClientRect();
    return r.height >= 14 && r.width >= 60;
  }
  function good() {
    var f = document.querySelector('footer[data-od]');
    if (!f || !vis(f) || f.textContent.indexOf(s.n) < 0 || f.textContent.indexOf(s.a) < 0) return false;
    var a = f.querySelector('a[href="' + s.u + '"]');
    return !!a && vis(a) && a.textContent.indexOf(s.n) >= 0;
  }
  function make() {
    if (tpl) return tpl.cloneNode(true);
    var f = document.createElement('footer');
    f.setAttribute('data-od', '1');
    f.style.cssText = 'display:flex!important;visibility:visible!important;opacity:1!important;position:relative!important;align-items:center;justify-content:center;gap:10px;margin:44px 0 0;padding:18px 0 2px;border-top:1px solid rgba(200,168,75,.15);font:600 12px/1.4 Rajdhani,system-ui,sans-serif;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,.45)';
    var t = document.createElement('span');
    t.textContent = s.a;
    var a = document.createElement('a');
    a.href = s.u; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = s.n;
    a.style.cssText = 'display:inline-flex!important;visibility:visible!important;opacity:1!important;padding:5px 14px;border:1px solid rgba(200,168,75,.4);border-radius:20px;background:rgba(88,101,242,.1);color:#c8a84b!important;font-weight:700;font-size:14px;letter-spacing:1px;text-transform:none!important;text-decoration:none';
    f.appendChild(t); f.appendChild(a);
    return f;
  }
  function fix() {
    if (good()) { if (!tpl) tpl = document.querySelector('footer[data-od]').cloneNode(true); return; }
    var old = document.querySelectorAll('footer[data-od]');
    for (var i = 0; i < old.length; i++) old[i].parentNode.removeChild(old[i]);
    (document.querySelector('main') || document.body).appendChild(make());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fix); else fix();
  setInterval(fix, 4000);
})();
/*od:end*/
