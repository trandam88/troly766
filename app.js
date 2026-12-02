/* Trợ lý Chỉ số 766 — bản web chạy thử.
 * Nguồn công khai: Cổng DVCQG (dichvucong.gov.vn) — xếp hạng tỉnh, đơn vị.
 * Nguồn chi tiết: bochiso766.com (người dùng tự đăng nhập, dữ liệu chuyển sang bằng nút dấu trang).
 */
'use strict';
/* ghi lại lỗi chạy để tự kiểm tra (không gửi đi đâu) */
window.__errs = []; addEventListener('error', e => __errs.push(String(e.message))); addEventListener('unhandledrejection', e => __errs.push(String(e.reason)));

const DVCQG = 'https://dichvucong.gov.vn/api/v1/reporting/evaluation/service-results';
const BOCHI = 'https://bochiso766.com/';

/* ---------- tiện ích ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 2) => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('vi-VN', { maximumFractionDigits: d });
const fmt2 = n => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = n => n == null ? '–' : Math.round(n).toLocaleString('vi-VN');
const sign = (n, d = 2) => n == null ? '' : (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n), d);
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD theo giờ máy
const shortName = s => String(s || '').replace(/^UBND\s+/i, '');
function toast(msg, ms = 2800, type = '') { const t = $('#toast'); t.className = type; t.textContent = (type === 'ok' ? '✓ ' : type === 'err' ? '⚠ ' : '') + msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, ms); }
function download(name, text, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const csv = rows => rows.map(r => r.map(v => { v = v == null ? '' : String(v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n');

/* ---------- lưu trữ (IndexedDB, dự phòng bộ nhớ tạm) ---------- */
const store = (() => {
  let dbp = null; const mem = new Map();
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(res => {
      try {
        const rq = indexedDB.open('troly766', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onsuccess = () => res(rq.result); rq.onerror = () => res(null);
      } catch { res(null); }
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const db = await open(); if (!db) return fn(null);
    return new Promise(res => { const t = db.transaction('kv', mode); const r = fn(t.objectStore('kv')); t.oncomplete = () => res(r && r.result); t.onerror = () => res(undefined); });
  }
  return {
    async get(k) { const v = await tx('readonly', s => s ? s.get(k) : null); return v === undefined || v === null ? mem.get(k) : v; },
    async set(k, v) { mem.set(k, v); await tx('readwrite', s => s && s.put(v, k)); },
    async del(k) { mem.delete(k); await tx('readwrite', s => s && s.delete(k)); },
    async clear() { mem.clear(); await tx('readwrite', s => s && s.clear()); },
  };
})();

/* ---------- trạng thái ---------- */
const S = {
  cfg: { introDone: false, provinceId: null, provinceName: '', unitId: null, unitName: '', period: null, watch: [], notify: false },
  goals: {}, inbox: [], bochi: null, cache: new Map(),
};
async function saveCfg() { await store.set('cfg', S.cfg); }

/* ---------- kỳ đánh giá ---------- */
function periodList() {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1, q = Math.ceil(m / 3);
  const L = [{ id: `year-${y}`, label: `Năm ${y}`, body: { timeType: 'year', year: y } }];
  for (let i = q; i >= 1; i--) L.push({ id: `quarter-${y}-0${i}`, label: `Quý ${i}/${y}`, body: { timeType: 'quarter', year: y, quarter: i } });
  for (let i = m; i >= 1; i--) L.push({ id: `month-${y}-${String(i).padStart(2, '0')}`, label: `Tháng ${i}/${y}`, body: { timeType: 'month', year: y, month: i } });
  L.push({ id: `year-${y - 1}`, label: `Năm ${y - 1}`, body: { timeType: 'year', year: y - 1 } });
  return L;
}
const PERIODS = periodList();
const curPeriod = () => PERIODS.find(p => p.id === S.cfg.period) || PERIODS[0];
const monthsOfYear = () => PERIODS.filter(p => p.id.startsWith('month-')).reverse();

/* ---------- nhóm chỉ số (Cổng DVCQG) ---------- */
const G5 = [
  { k: 'CKMB', l: 'Công khai, minh bạch' },
  { k: 'TDGQ', l: 'Tiến độ giải quyết' },
  { k: 'DVTT', l: 'Dịch vụ trực tuyến', parts: ['CLGQ', 'TTTT'] },
  { k: 'MDHL', l: 'Mức độ hài lòng' },
  { k: 'MDSH', l: 'Số hóa hồ sơ' },
];
function g5(groupScores, groupMax) {
  const o = {};
  for (const g of G5) {
    const ks = g.parts || [g.k];
    const v = ks.reduce((a, k) => a + (groupScores?.[k] ?? 0), 0);
    const mx = ks.reduce((a, k) => a + (groupMax?.[k] ?? 0), 0);
    o[g.k] = { v: Math.round(v * 100) / 100, m: mx };
  }
  return o;
}

/* ---------- gọi API công khai ---------- */
async function dvcqg(body) {
  const key = JSON.stringify(body);
  if (S.cache.has(key)) return S.cache.get(key);
  const cacheKey = 'pub:' + key;
  try {
    // Gửi dạng form (simple request) để tránh preflight CORS mà máy chủ Cổng DVCQG không trả lời.
    const form = new URLSearchParams(); for (const k in body) form.append(k, String(body[k]));
    const r = await fetch(DVCQG, { method: 'POST', body: form });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.code !== 'OK') throw new Error(j.message || 'Lỗi dữ liệu');
    const v = { data: j.data, at: Date.now(), offline: false };
    S.cache.set(key, v); store.set(cacheKey, v);
    return v;
  } catch (e) {
    const old = await store.get(cacheKey);
    if (old) { old.offline = true; S.cache.set(key, old); return old; }
    throw e;
  }
}
function rankList(list, key = 'score') {
  const s = [...list].sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
  let prev = null, r = 0;
  s.forEach((x, i) => { if (x[key] !== prev) { r = i + 1; prev = x[key]; } x.rank = r; });
  return s;
}
async function getProvinces(period = curPeriod()) {
  const v = await dvcqg({ ...period.body, departmentType: 'ADMINISTRATIVE_UNIT' });
  const list = (v.data.evaluation || []).map(e => ({ id: e.departmentId, name: e.departmentName, code: e.departmentCode, score: e.totalScore, delta: e.scoreDelta, groups: g5(e.groupScores, e.groupMaxScores) }));
  const ranked = rankList(list);
  await trackHistory(period.id, 'P', ranked);
  return { list: ranked, data: v.data, at: v.at, offline: v.offline };
}
async function getUnits(provinceId, period = curPeriod()) {
  const v = await dvcqg({ ...period.body, departmentType: 'ADMINISTRATIVE_UNIT', rootDepartmentId: provinceId });
  const all = (v.data.evaluation || []).map(e => ({ id: e.departmentId, name: e.departmentName, code: e.departmentCode, score: e.totalScore, ratio: e.ratio, delta: e.scoreDelta, kind: e.childGroup === 'COMMUNE' ? 'COMMUNE' : 'AGENCY' }));
  const commune = rankList(all.filter(x => x.kind === 'COMMUNE'));
  const agency = rankList(all.filter(x => x.kind === 'AGENCY'));
  await trackHistory(period.id, provinceId, [...commune, ...agency]);
  return { commune, agency, all: [...commune, ...agency], overview: v.data.overview, at: v.at, offline: v.offline };
}

/* ---------- lịch sử theo ngày (để biết "so với hôm trước") ---------- */
const HIST = {};
async function loadHist(pid, scope) { const k = `hist:${pid}:${scope}`; if (!HIST[k]) HIST[k] = (await store.get(k)) || {}; return HIST[k]; }
async function trackHistory(pid, scope, list) {
  const h = await loadHist(pid, scope); const d = today();
  const snap = {}; list.forEach(x => snap[x.id] = [x.score, x.rank]);
  const before = JSON.stringify(h[d] || null);
  h[d] = snap;
  const days = Object.keys(h).sort(); while (days.length > 90) delete h[days.shift()];
  if (JSON.stringify(snap) !== before) {
    await store.set(`hist:${pid}:${scope}`, h);
    await detectChanges(pid, scope, h);
  }
}
function prevOf(h) { const d = today(); const days = Object.keys(h).filter(x => x < d).sort(); return days.length ? h[days[days.length - 1]] : null; }
async function prevMap(pid, scope) { return prevOf(await loadHist(pid, scope)); }
function deltaTxt(cur, prev) {
  if (!prev) return '<span class="muted">Chưa có số liệu hôm trước</span>';
  const ds = cur.score - prev[0], dr = prev[1] - cur.rank;
  const s = Math.abs(ds) < 0.005 ? 'điểm không đổi' : `<b class="${ds > 0 ? 'good' : 'bad'}">${sign(ds)} điểm</b>`;
  const r = dr === 0 ? 'giữ hạng' : `<b class="${dr > 0 ? 'good' : 'bad'}">${dr > 0 ? 'lên' : 'xuống'} ${Math.abs(dr)} hạng</b>`;
  return `${s} · ${r}`;
}

/* ---------- thông báo khi đổi hạng ---------- */
async function detectChanges(pid, scope, h) {
  if (pid !== S.cfg.period && !(S.cfg.period == null && pid === PERIODS[0].id)) return;
  const prev = prevOf(h), cur = h[today()]; if (!prev || !cur) return;
  const watch = new Set([S.cfg.unitId, S.cfg.provinceId, ...S.cfg.watch].filter(Boolean));
  const names = await store.get('names') || {};
  const msgs = [];
  for (const id of watch) {
    if (!cur[id] || !prev[id]) continue;
    const [s1, r1] = cur[id], [s0, r0] = prev[id];
    if (r1 !== r0 || Math.abs(s1 - s0) >= 0.01) {
      msgs.push({ id, text: `${shortName(names[id] || id)}: ${fmt(s0)} → ${fmt(s1)} điểm, hạng ${r0} → ${r1}`, up: r1 < r0 || (r1 === r0 && s1 > s0) });
    }
  }
  if (!msgs.length) return;
  const key = today() + ':' + pid + ':' + scope;
  if (S.inbox.some(x => x.key === key)) return;
  msgs.forEach(m => S.inbox.unshift({ key, at: Date.now(), read: false, ...m }));
  S.inbox = S.inbox.slice(0, 200);
  await store.set('inbox', S.inbox); updateDot();
  if (S.cfg.notify && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification('Trợ lý Chỉ số 766', { body: msgs.map(m => m.text).join('\n') }); } catch { }
  }
}
function updateDot() { const on = S.inbox.some(x => !x.read); ['#inboxDot', '#inboxDot2'].forEach(s => { const d = $(s); if (d) d.hidden = !on; }); }
async function rememberNames(list) { const n = await store.get('names') || {}; list.forEach(x => n[x.id] = x.name); await store.set('names', n); }

/* ---------- dữ liệu chi tiết bochiso766 ---------- */
const TARGET_HINT = { REUSED_DIGITIZED_DATA: 0.8, FORMALITY_ONLINE_PAYMENT: 0.8, FORMALITY_FEE_DOSSIER: 0.8 };
function snapFor(pid) {
  const b = S.bochi; if (!b) return null;
  return b.snaps[pid] || null;
}
function bochiPeriodNote(pid) {
  const b = S.bochi; if (!b) return '';
  if (b.snaps[pid]) return '';
  return `<div class="card warn small">Dữ liệu bochiso766 chưa có kỳ này. Các kỳ đã có: ${Object.keys(b.snaps).sort().reverse().map(esc).join(', ')}.</div>`;
}
const _targets = {};
function inferTargets(pid) {
  if (_targets[pid]) return _targets[pid];
  const snap = snapFor(pid); const acc = {};
  if (snap) for (const g of snap.groups) for (const row of g.rows) for (const m of row[3]) {
    const [code, num, den, , s, mx] = m;
    if (!den || !mx || s == null || s >= mx - 1e-9 || !num) continue;
    const t = (num / den) / (s / mx);
    if (t > 0.3 && t <= 1.05) (acc[code] = acc[code] || []).push(t);
  }
  const out = {};
  for (const k in acc) { const a = acc[k].sort((x, y) => x - y); const med = a[Math.floor(a.length / 2)]; out[k] = Math.min(1, Math.round(med * 10) / 10); }
  return (_targets[pid] = out);
}
const levelOf = id => (S.bochi?.unitIndex?.[id]?.[2]) || null;
function unitDetail(pid, unitId) {
  const snap = snapFor(pid); if (!snap) return null;
  const T = inferTargets(pid); const names = S.bochi.names;
  const groups = []; let total = 0, max = 0, found = false;
  for (const g of snap.groups) {
    const row = g.rows.find(r => r[0] === unitId) || (g.root && g.root[0] === unitId ? g.root : null);
    if (!row) continue; found = true;
    const metrics = row[3].map(([code, num, den, ratio, s, mx, app]) => ({
      code, name: names[code] || code, num, den, ratio, s, mx, app: !!app,
      target: TARGET_HINT[code] ?? T[code] ?? 1,
    }));
    total += row[1] || 0; max += row[2] || 0;
    groups.push({ g: g.g, label: S.bochi.groupLabels?.[g.g] || g.label || g.g, s: row[1], mx: row[2], metrics });
  }
  if (!found) return null;
  const order = S.bochi.groupOrder || [];
  groups.sort((a, b) => order.indexOf(a.g) - order.indexOf(b.g));
  return { total: Math.round(total * 100) / 100, max, groups };
}
function peerTotals(pid, level) {
  const snap = snapFor(pid); if (!snap) return [];
  const tot = {};
  for (const g of snap.groups) for (const r of g.rows) { if (levelOf(r[0]) !== level) continue; tot[r[0]] = (tot[r[0]] || 0) + (r[1] || 0); }
  return rankList(Object.entries(tot).map(([id, s]) => ({ id, name: S.bochi.unitIndex[id]?.[1] || id, score: Math.round(s * 100) / 100 })));
}
/* điểm một chỉ tiêu khi thêm x hồ sơ: min(1, tỷ lệ/ngưỡng) × điểm tối đa */
const metricScore = (m, x) => m.den ? Math.min(1, ((Math.min(m.den, m.num + x)) / m.den) / m.target) * m.mx : m.s;
const simulable = m => m.app && m.den > 0 && m.num != null && m.mx > 0 && (m.mx - m.s) > 0.004;
function perDossier(m) { return m.mx / (m.den * m.target); }
function needToFull(m) { return Math.max(0, Math.ceil(m.target * m.den - m.num - 1e-9)); }
function suggestions(det) {
  const out = [];
  for (const g of det.groups) for (const m of g.metrics) {
    if (!m.app || m.s == null || m.mx == null) continue;
    const lost = m.mx - m.s; if (lost < 0.005) continue;
    out.push({ ...m, group: g.label, lost, need: m.den ? needToFull(m) : null, gain: m.den ? perDossier(m) : null });
  }
  return out.sort((a, b) => b.lost - a.lost);
}
/* tối thiểu số hồ sơ để tăng thêm `need` điểm (tham lam theo điểm/hồ sơ — tối ưu cho hàm tuyến tính có trần) */
function planFor(det, need) {
  const ms = det.groups.flatMap(g => g.metrics).filter(simulable).sort((a, b) => perDossier(b) - perDossier(a));
  const plan = {}; let left = need;
  for (const m of ms) {
    if (left <= 1e-6) break;
    const cap = needToFull(m); if (!cap) continue;
    const x = Math.min(cap, Math.ceil(left / perDossier(m) - 1e-9));
    plan[m.code] = x; left -= metricScore(m, x) - m.s;
  }
  return { plan, ok: left <= 1e-6 };
}
function simulate(det, plan) {
  let d = 0;
  for (const g of det.groups) for (const m of g.metrics) if (plan[m.code]) d += metricScore(m, plan[m.code]) - m.s;
  return Math.round((det.total + d) * 100) / 100;
}
function rankWith(peers, id, score) {
  return 1 + peers.filter(p => p.id !== id && p.score > score + 1e-9).length;
}

/* ---------- nút dấu trang chạy trên bochiso766.com ---------- */
async function bochiBookmarklet() {
  if (!/(^|\.)bochiso766\.com$/.test(location.hostname)) { alert('Hãy bấm nút này khi đang mở trang bochiso766.com (đã đăng nhập).'); return; }
  const say = m => { let b = document.getElementById('tl766-msg'); if (!b) { b = document.createElement('div'); b.id = 'tl766-msg'; b.style.cssText = 'position:fixed;z-index:2147483647;top:16px;right:16px;background:#183a6b;color:#fff;padding:12px 16px;border-radius:12px;font:14px system-ui;box-shadow:0 6px 24px rgba(0,0,0,.3)'; document.body.appendChild(b); } b.textContent = m; };
  /* gọi lại khi máy chủ bận/quá giờ (lần đầu máy chủ phải tính số liệu, có thể mất 10–30 giây) */
  const get = async (u, tries = 4) => {
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(u, { credentials: 'include' });
        if (r.status === 401 || r.status === 403) throw new Error('AUTH');
        if (r.ok) return r.json();
        if (![408, 425, 429, 500, 502, 503, 504].includes(r.status)) throw new Error('HTTP ' + r.status);
        if (i === tries - 1) throw new Error('HTTP ' + r.status);
      } catch (e) { if (e.message === 'AUTH' || /^HTTP 4(0[0-7]|1\d|2[0-4])/.test(e.message) || i === tries - 1) throw e; }
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
  };
  try {
    say('Trợ lý 766: đang lấy bảng điểm…');
    const d = await get('/api/v1/dashboard?fast=true'); const names = {};
    const node = n => [n.departmentId, n.apiScore, n.apiMaxScore, (n.metrics || []).map(m => { names[m.code] = m.name; return [m.code, m.numerator, m.denominator, m.ratio, m.apiScore, m.apiMaxScore, m.extras && m.extras.applicable === false ? 0 : 1]; })];
    const snaps = {};
    for (const k in d.snapshots) {
      const s = d.snapshots[k]; if (!s || !s.datasets || !/:all$/.test(k)) continue;
      snaps[k.replace(/:all$/, '')] = { agg: s.provinceAggregatedScore, groups: s.datasets.map(g => ({ g: g.group, label: g.label, root: g.root ? node(g.root) : null, rows: (g.children || []).map(node) })) };
    }
    /* đơn vị của người dùng + danh sách đơn vị cần lấy chi tiết:
       hỏi cửa sổ app (nếu còn liên kết), hoặc đọc từ #tl766=<đơn vị>&d=<id,id…>, hoặc đơn vị đang chọn trên trang */
    const op = window.opener && !window.opener.closed ? window.opener : null;
    let unit = (location.hash.match(/tl766=([\w-]+)/) || [])[1] || null;
    let extra = ((location.hash.match(/[&#]d=([\w,-]+)/) || [])[1] || '').split(',').filter(Boolean);
    let have = {}; const today = new Date().toLocaleDateString('sv-SE');
    if (op) { const r = await new Promise(res => { const h = e => { if (e.data && e.data.type === 'tl766-unit') { removeEventListener('message', h); res(e.data); } }; addEventListener('message', h); op.postMessage({ type: 'tl766-hello' }, '*'); setTimeout(() => res(null), 1500); }); if (r) { unit = r.unitId || unit; if (r.detail && r.detail.length) extra = r.detail; if (r.haveDay === today && r.have) have = r.have; } }
    const root = d.province && d.province.id;
    const yp = (d.periods || []).find(p => p.type === 'year'); const year = yp ? yp.year : new Date().getFullYear();
    const lv = {}; (d.units || []).forEach(u => lv[u.departmentId] = u.departmentLevel);
    if (unit && !lv[unit]) unit = null; // đơn vị không thuộc tỉnh của tài khoản
    if (!unit) { const us = document.getElementById('unit-select'); if (us && lv[us.value] && lv[us.value] !== 'PROVINCE_TOTAL') unit = us.value; } // đơn vị đang chọn trên trang bochiso766
    const pick = L => (unit && lv[unit] === L) ? unit : ((d.units || []).find(u => u.departmentLevel === L) || {}).departmentId;
    /* lịch sử điểm theo ngày của cả nhóm cùng cấp */
    const hist = {}; const G = d.groupOrder || [];
    for (const L of ['COMMUNE', 'PROVINCE']) {
      const uid = pick(L); if (!uid || !root) continue;
      say('Trợ lý 766: đang lấy lịch sử điểm ' + (L === 'COMMUNE' ? 'xã/phường' : 'sở/ngành') + '…');
      try {
        const h = await get('/api/v1/dashboard/daily-history?root_department_id=' + root + '&unit_id=' + uid + '&period_type=year&year=' + year + '&limit=366&include_peers=true');
        const ids = new Set([uid]); (h.days || []).forEach(x => Object.keys(x.peerScores || {}).forEach(i => ids.add(i)));
        const I = [...ids];
        hist[L] = { ids: I, groups: G, days: (h.days || []).map(x => [x.reportDate, I.map(i => { const p = x.peerScores && x.peerScores[i]; if (p) return [p.totalScore, p.rank].concat(G.map(g => p.groups ? p.groups[g] : null)); if (i === uid) return [x.totalScore, x.rank].concat(G.map(g => x.groups && x.groups[g] ? x.groups[g].score : null)); return null; })]) };
      } catch (e) { if (e.message === 'AUTH') throw e; }
    }
    /* đơn vị đứng đầu ở từng nhóm và từng chỉ tiêu (kỳ năm), trong cùng cấp với các đơn vị được chọn */
    const ok = id => lv[id] && lv[id] !== 'PROVINCE_TOTAL';
    const chosen = [...new Set([unit, ...extra].filter(ok))];
    const ys = d.snapshots['year-' + year + ':all']; const leaders = [];
    if (ys && ys.datasets) {
      for (const L of [...new Set(chosen.map(id => lv[id]))]) {
        const tot = {}; ys.datasets.forEach(g => (g.children || []).forEach(c => { if (lv[c.departmentId] === L) tot[c.departmentId] = (tot[c.departmentId] || 0) + (c.apiScore || 0); }));
        for (const g of ys.datasets) {
          const C = (g.children || []).filter(c => lv[c.departmentId] === L && c.apiScore != null);
          if (C.length) { const b = C.slice().sort((a, c) => (c.apiScore - a.apiScore) || (tot[c.departmentId] - tot[a.departmentId]))[0]; leaders.push({ k: 'g', key: g.group, level: L, unit: b.departmentId, score: b.apiScore }); }
          const codes = [...new Set(C.flatMap(c => (c.metrics || []).map(m => m.code)))];
          for (const code of codes) {
            const M = C.map(c => ({ id: c.departmentId, m: (c.metrics || []).find(m => m.code === code) })).filter(x => x.m && x.m.apiScore != null && !(x.m.extras && x.m.extras.applicable === false));
            if (!M.length) continue;
            const b = M.sort((a, c) => (c.m.apiScore - a.m.apiScore) || ((c.m.ratio || 0) - (a.m.ratio || 0)) || (tot[c.id] - tot[a.id]))[0];
            leaders.push({ k: 'm', key: code, group: g.group, level: L, unit: b.id, score: b.m.apiScore, ratio: b.m.ratio });
          }
        }
      }
    }
    const targets = [...new Set([...chosen, ...leaders.map(x => x.unit)])];
    /* chi tiết theo thủ tục: mọi kỳ cho từng đơn vị đích; 3 bảng phụ (DVC trực tuyến, phí/lệ phí, dữ liệu dân cư) cho kỳ năm */
    const dict = {}; const details = {}; const KEYS = ['received', 'onTime', 'overdue', 'online', 'digitized', 'electronic', 'financial', 'paid', 'population', 'reused', 'shared', 'synced', 'avgDays'];
    const nm = r => { if (r.code && !dict[r.code]) dict[r.code] = [r.name, r.field]; return r.code; };
    const P = (d.periods || []).filter(p => p.type && p.year);
    const jobs = []; let fail = 0, skipped = 0;
    for (const id of targets) {
      details[id] = { per: {} };
      for (const p of P) {
        const hv = have[id] || [];
        if (hv.includes(p.id) && (p.type !== 'year' || hv.includes('_y'))) { skipped++; continue; } /* đã có trong lần đồng bộ trước cùng ngày */
        jobs.push(async () => {
        const q = 'root_department_id=' + root + '&unit_id=' + id + '&period_type=' + p.type + '&year=' + p.year + (p.value != null ? '&period_value=' + p.value : '');
        const f = await get('/api/v1/formality-ledger?' + q).catch(e => { if (e.message === 'AUTH') throw e; fail++; return null; });
        if (!f || !f.rows) return;
        details[id].per[p.id] = { date: f.date, rows: f.rows.map(r => { const m = {}; KEYS.forEach(k => { const v = r.metrics && r.metrics[k]; if (v && (v[0] != null || v[1] != null)) m[k] = v; }); return [nm(r), m, (r.onlineComponents || []).reduce((o, c) => (o[c.code] = [c.numerator, c.denominator], o), {})]; }) };
        if (p.type === 'year') {
          const qd = q + '&report_date=' + f.date;
          const sub = u => get(u).catch(e => { if (e.message === 'AUTH') throw e; fail++; return null; });
          const os = await sub('/api/v1/formality-ledger/online-services?' + qd + '&indicator=3.2');
          const fee = await sub('/api/v1/formality-ledger/fee-procedures?' + qd + '&indicator=3.5');
          const pop = await sub('/api/v1/formality-ledger/population-procedures?' + qd);
          if (os && os.rows) details[id].os = { summary: os.summary, rows: os.rows.map(r => [nm(r), r.services, r.withOnline, r.withoutOnline, r.online, r.received, r.group, r.status]) };
          if (fee && fee.rows) details[id].fee = { summary: fee.summary, rows: fee.rows.filter(r => r.status !== 'no-dossiers').map(r => [nm(r), r.received, r.financial, r.paid, r.status]) };
          if (pop && pop.rows) details[id].pop = { summary: pop.summary, catalog: pop.catalogSummary, rows: pop.rows.map(r => [nm(r), r.received, r.used, r.remaining, r.status]) };
        }
        });
      }
    }
    /* chạy chậm, tối đa 2 lượt cùng lúc, để không gây quá tải máy chủ bochiso766 */
    let done = 0; const total = jobs.length; const queue = jobs.slice();
    const worker = async () => { while (queue.length) { const j = queue.shift(); await j(); done++; say(`Trợ lý 766: đang lấy chi tiết ${targets.length} đơn vị… ${done}/${total}${fail ? ' · lỗi ' + fail : ''} (giữ tab này mở, ở phía trước)`); await new Promise(r => setTimeout(r, 200)); } };
    await Promise.all([worker(), worker()]);
    /* tương thích bản cũ: bảng thủ tục kỳ năm của đơn vị chính */
    const yd = unit && details[unit] && details[unit].per['year-' + year];
    const ledger = yd ? { unit, date: yd.date, rows: yd.rows.map(([c, m, oc]) => [c, (dict[c] || [])[0], (dict[c] || [])[1], m, oc]) } : null;
    const out = { v: 3, kind: 'bcs766', at: new Date().toISOString(), year, province: d.province, periods: d.periods, groupOrder: d.groupOrder, groupLabels: d.groupLabels, names, units: (d.units || []).map(u => [u.departmentId, u.departmentName, u.departmentLevel]), snaps, hist, ledger, unit, chosen, leaders, details, dict, fail, skipped };
    const tail = fail ? `\nCòn ${fail} phần chưa lấy được (máy chủ bận). Bấm dấu trang lần nữa để lấy tiếp phần còn thiếu.` : '';
    if (op) {
      op.postMessage({ type: 'tl766-sync', data: out }, '*');
      say('Trợ lý 766: đã gửi dữ liệu.' + (fail ? ` Thiếu ${fail} phần — bấm lại để lấy tiếp.` : ' Có thể đóng tab này.'));
      alert('Đã gửi dữ liệu sang Trợ lý Chỉ số 766.' + (tail || ' Bạn có thể đóng tab này.'));
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
      a.download = 'troly766-du-lieu-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click();
      say('Trợ lý 766: đã tải tệp dữ liệu.');
      alert('Đã tải tệp dữ liệu. Mở Trợ lý Chỉ số 766 › Đồng bộ › Nạp tệp.');
    }
  } catch (e) { say('Trợ lý 766: lỗi.'); alert(e.message === 'AUTH' ? 'Bạn chưa đăng nhập bochiso766.com. Hãy đăng nhập bằng Gmail rồi bấm lại.' : 'Lỗi khi lấy dữ liệu: ' + e.message); }
}
const BOOKMARKLET = 'javascript:' + encodeURIComponent('(' + bochiBookmarklet.toString() + ')()');

function indexBochi(b) {
  b.unitIndex = {}; b.units.forEach(u => b.unitIndex[u[0]] = u);
  for (const L in (b.hist || {})) {
    const h = b.hist[L]; h.days.sort((a, c) => a[0] < c[0] ? -1 : 1);
    h.pos = {}; h.ids.forEach((id, i) => h.pos[id] = i);
  }
  return b;
}
async function acceptBochi(data, how) {
  if (!data || data.kind !== 'bcs766' || !data.snaps || !data.units) { toast('Đồng bộ thất bại: dữ liệu nhận được không đúng định dạng bochiso766.', 5000, 'err'); return false; }
  /* gộp chi tiết của lần đồng bộ trước trong cùng ngày, cùng tỉnh (lần bấm sau chỉ lấy phần còn thiếu) */
  const old = S.bochi;
  if (old?.details && data.details && old.province?.id === data.province?.id && new Date(old.at).toLocaleDateString('sv-SE') === new Date(data.at).toLocaleDateString('sv-SE')) {
    for (const [id, D] of Object.entries(old.details)) {
      const N = data.details[id] || (data.details[id] = { per: {} });
      for (const [pid, P] of Object.entries(D.per)) if (!N.per[pid]) N.per[pid] = P;
      for (const k of ['os', 'fee', 'pop']) if (!N[k] && D[k]) N[k] = D[k];
    }
    data.dict = { ...(old.dict || {}), ...(data.dict || {}) };
    if (!data.ledger && old.ledger?.unit === data.unit) data.ledger = old.ledger;
  }
  indexBochi(data);
  S.bochi = data; for (const k in _targets) delete _targets[k]; _ledCache.clear(); _leadCache.clear();
  if (data.fail) setTimeout(() => toast(`Còn ${data.fail} phần chi tiết chưa lấy được vì máy chủ bochiso766 bận. Bấm dấu trang lần nữa để lấy tiếp.`, 7000, 'err'), 4200);
  await store.set('bochi', data);
  if (data.province && !S.cfg.provinceId) { S.cfg.provinceId = data.province.id; S.cfg.provinceName = data.province.name; await saveCfg(); }
  toast(`Đồng bộ thành công (${how}): ${data.province?.name || ''}, ${Object.keys(data.snaps).length} kỳ`, 4000, 'ok');
  route();
  return true;
}
window.addEventListener('message', e => {
  if (e.origin !== 'https://bochiso766.com') return;
  if (e.data && e.data.type === 'tl766-hello' && e.source) {
    const b = S.bochi, have = {};
    if (b?.details) for (const [id, D] of Object.entries(b.details)) have[id] = [...Object.keys(D.per), ...(D.os && D.fee && D.pop ? ['_y'] : [])];
    e.source.postMessage({ type: 'tl766-unit', unitId: S.cfg.unitId, detail: S.cfg.detailUnits || [], have, haveDay: b ? new Date(b.at).toLocaleDateString('sv-SE') : null }, 'https://bochiso766.com');
  }
  if (e.data && e.data.type === 'tl766-sync') acceptBochi(e.data.data, 'tự động');
});

/* ---------- vẽ biểu đồ nhỏ ---------- */
function barRow(label, v, m, sub = '', href = '') {
  const pct = m ? Math.max(0, Math.min(100, v / m * 100)) : 0;
  return `<div class="metric" ${href ? `data-go="${href}" style="cursor:pointer"` : ''}>
    <div class="between"><span>${esc(label)}</span><b>${fmt(v)} / ${fmt(m)}</b></div>
    <div class="bar"><i class="${pct >= 99.9 ? 'full' : ''}" style="width:${pct}%"></i></div>
    ${sub ? `<div class="tiny muted">${sub}</div>` : ''}</div>`;
}
function histogram(scores) {
  const bins = [0, 0, 0, 0, 0]; scores.forEach(s => bins[Math.min(4, Math.floor((s || 0) / 20))]++);
  const mx = Math.max(1, ...bins);
  return `<div class="hist">${bins.map((b, i) => `<div>${b}<i style="height:${b / mx * 80}px"></i>${i * 20}–${i * 20 + 20}</div>`).join('')}</div>`;
}
function heatColor(r) { // r: 0..1 — dưới 40% đỏ, ~65% vàng, 100% xanh
  const t = Math.max(0, Math.min(1, (r - 0.4) / 0.6));
  const h = Math.round(t * 115);
  return `hsl(${h},${58 + Math.round((1 - Math.abs(t - 0.5) * 2) * 12)}%,${74 + Math.round(t * 2)}%)`;
}
/* khung xương khi đang tải */
const loading = (t = 'Đang tải số liệu…') => `<div class="skel" aria-busy="true" aria-label="${t}">
  <div class="kpis">${'<div class="kpi"><i class="sk w40"></i><i class="sk w70 h24"></i><i class="sk w50"></i></div>'.repeat(4)}</div>
  <div class="card"><i class="sk w30 h18"></i>${'<i class="sk w100"></i>'.repeat(5)}</div><div class="tiny muted" style="text-align:center">${t}</div></div>`;
const loadingMini = (t = 'Đang tải…') => `<div class="empty"><span class="spin"></span> ${t}</div>`;
/* thông báo lỗi dễ hiểu */
function friendlyErr(e) {
  const m = String(e?.message || e || '');
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Không kết nối được Cổng Dịch vụ công quốc gia. Kiểm tra mạng rồi thử lại; số liệu đã tải trước đó vẫn xem được.';
  if (/HTTP 5\d\d/.test(m)) return 'Máy chủ Cổng Dịch vụ công đang bận hoặc lỗi. Vui lòng thử lại sau ít phút.';
  if (/HTTP 4\d\d/.test(m)) return 'Yêu cầu số liệu không hợp lệ cho kỳ hoặc đơn vị này.';
  return 'Đã có lỗi khi xử lý số liệu.';
}
const errBox = e => `<div class="card state err"><div class="stateic">⚠</div><div><b>Không tải được số liệu</b><div class="small">${friendlyErr(e)}</div><div class="tiny muted">Chi tiết kỹ thuật: ${esc(e?.message || e)}</div><button class="btn sm" style="margin-top:10px" onclick="route()">Thử lại</button></div></div>`;
const emptyBox = (title, body = '', act = '') => `<div class="card state"><div class="stateic">○</div><div><b>${title}</b>${body ? `<div class="small muted">${body}</div>` : ''}${act}</div></div>`;
/* dải thẻ chỉ số chính đầu trang */
const kpis = items => `<div class="kpis">${items.filter(Boolean).map(k => `<div class="kpi ${k.tone || ''}"><div class="kl">${k.l}</div><div class="kv">${k.v}</div>${k.s ? `<div class="ks">${k.s}</div>` : ''}</div>`).join('')}</div>`;
const arrow = (d, dec = 2, unit = '') => d == null ? '' : Math.abs(d) < 0.005 ? `<span class="muted">= 0${unit}</span>` : `<span class="${d > 0 ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d), dec)}${unit}</span>`;
const srcLine = (at, offline) => `<div class="tiny muted" style="text-align:center;margin:6px 0 10px">${offline ? '<span class="tag">Ngoại tuyến</span> ' : ''}Số liệu lúc ${new Date(at).toLocaleString('vi-VN')} · Nguồn: Cổng DVCQG</div>`;
const needBochi = () => `<div class="card tint"><h2>Cần dữ liệu chi tiết chỉ tiêu</h2><div class="small">Tính năng này dùng tử số/mẫu số từng chỉ tiêu. Hãy đăng nhập bochiso766.com bằng Gmail của bạn và đồng bộ một lần.</div><a class="btn sm" style="margin-top:10px" href="#/sync">Đồng bộ bochiso766</a></div>`;

/* ---------- chọn đơn vị ---------- */
async function unitPicker(target) {
  const el = typeof target === 'string' ? $(target) : target;
  el.innerHTML = loading();
  try {
    const { list } = await getProvinces();
    await rememberNames(list);
    const provOpts = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(p => `<option value="${p.id}" ${p.id === S.cfg.provinceId ? 'selected' : ''}>${esc(shortName(p.name))}</option>`).join('');
    el.innerHTML = `<div class="row wrap"><select id="pkProv" class="grow"><option value="">— Chọn tỉnh/thành —</option>${provOpts}</select>
      <select id="pkUnit" class="grow"><option value="">— Chọn đơn vị —</option></select>
      <button class="btn" id="pkSave">Lưu</button></div>`;
    const fill = async () => {
      const pid = $('#pkProv').value; const su = $('#pkUnit');
      su.innerHTML = '<option value="">Đang tải…</option>';
      if (!pid) { su.innerHTML = '<option value="">— Chọn đơn vị —</option>'; return; }
      const u = await getUnits(pid);
      const opt = (x) => `<option value="${x.id}" ${x.id === S.cfg.unitId ? 'selected' : ''}>${esc(shortName(x.name))}</option>`;
      su.innerHTML = `<option value="${pid}">Cấp tỉnh (toàn tỉnh)</option><optgroup label="Xã/phường">${u.commune.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(opt).join('')}</optgroup><optgroup label="Sở/ngành">${u.agency.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(opt).join('')}</optgroup>`;
      if (S.cfg.unitId && su.querySelector(`option[value="${S.cfg.unitId}"]`)) su.value = S.cfg.unitId;
    };
    $('#pkProv').onchange = fill; if (S.cfg.provinceId) fill();
    $('#pkSave').onclick = async () => {
      const pid = $('#pkProv').value, uid = $('#pkUnit').value;
      if (!pid || !uid) return toast('Hãy chọn tỉnh và đơn vị');
      S.cfg.provinceId = pid; S.cfg.provinceName = $('#pkProv').selectedOptions[0].textContent;
      S.cfg.unitId = uid; S.cfg.unitName = $('#pkUnit').selectedOptions[0].textContent;
      await saveCfg(); toast('Đã lưu đơn vị của bạn'); location.hash = '#/home'; route();
    };
  } catch (e) { el.innerHTML = errBox(e); }
}

/* ================= CÁC MÀN HÌNH ================= */
const V = {};

V.intro = (_, step = 0) => {
  const slides = [
    { i: '⚖︎', t: 'Mô phỏng tăng hạng', b: ['Chọn đơn vị, nhập số hồ sơ cần thêm cho từng chỉ tiêu: app tính ngay tổng điểm và thứ hạng dự kiến.', 'Nút "Tự động" tìm cách ít hồ sơ nhất để lên hạng mong muốn hoặc đạt mức điểm đặt ra.'] },
    { i: '🔔︎', t: 'Thông báo khi đổi hạng', b: ['Mỗi lần mở app, số liệu được so với hôm trước; đơn vị bạn và đơn vị theo dõi đổi điểm, đổi hạng sẽ được ghi vào hộp thông báo.', 'Có thể bật thông báo của trình duyệt (bản APK sẽ có thông báo nền).'] },
    { i: '✦', t: 'Gợi ý và báo cáo', b: ['Xếp hạng 34 tỉnh/thành, xã/phường, sở/ngành lấy công khai từ Cổng DVCQG; số liệu đã tải xem được khi mất mạng.', 'Đăng nhập bochiso766.com bằng Gmail để có chi tiết chỉ tiêu: gợi ý cải thiện, mô phỏng, so sánh, báo cáo.'] },
  ];
  const s = slides[step];
  return `<div class="slide">
    <div class="between"><span></span><a href="#/home" data-act="introDone" class="small">Bỏ qua</a></div>
    <div class="ico">${s.i}</div><h2 style="font-size:22px">${s.t}</h2>
    <ul>${s.b.map(x => `<li>${x}</li>`).join('')}</ul>
    <div class="between" style="margin-top:40px"><div class="dots">${slides.map((_, i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>
    ${step < 2 ? `<a class="btn soft" href="#/intro/${step + 1}">Tiếp</a>` : `<a class="btn" href="#/home" data-act="introDone">Bắt đầu</a>`}</div></div>`;
};

V.home = async () => {
  if (!S.cfg.unitId) return `<div class="card tint"><h2>Chào bạn 👋</h2><div class="small">Chọn đơn vị của bạn để xem điểm, thứ hạng và việc nên làm. Có thể đổi lại trong Tài khoản.</div></div><div class="card"><h2>Đơn vị của bạn</h2><div id="picker"></div></div>`
    + `<div id="nat"></div>`;
  return `<div class="dash">
    <div class="c7" id="meCard">${loading()}</div>
    <div class="c5" id="trendHome"></div>
    <div class="c7" id="todo"></div>
    <div class="c5" id="groups"></div>
    <div class="c5" id="watch"></div>
    <div class="c7" id="nat"></div></div>`;
};
V.home.after = async () => {
  if (!S.cfg.unitId) { unitPicker('#picker'); natCard($('#nat')); return; }
  const p = curPeriod();
  try {
    const isProv = S.cfg.unitId === S.cfg.provinceId;
    const [P, U] = await Promise.all([getProvinces(p), isProv ? null : getUnits(S.cfg.provinceId, p)]);
    await rememberNames(P.list); if (U) await rememberNames(U.all);
    const peers = isProv ? P.list : (U.commune.find(x => x.id === S.cfg.unitId) ? U.commune : U.agency);
    const me = peers.find(x => x.id === S.cfg.unitId);
    if (!me) { $('#meCard').innerHTML = `<div class="card">Kỳ ${esc(p.label)} chưa có số liệu cho ${esc(S.cfg.unitName)}.</div>`; return; }
    const prev = await prevMap(p.id, isProv ? 'P' : S.cfg.provinceId);
    const above = peers.filter(x => x.score > me.score).sort((a, b) => a.score - b.score)[0];
    const below = peers.filter(x => x.score < me.score).sort((a, b) => b.score - a.score)[0];
    const avg = peers.reduce((a, x) => a + x.score, 0) / peers.length;
    $('#meCard').innerHTML = `<div class="card hero">
      <div class="between"><div><b style="font-size:18px">${esc(me.name)}</b><div class="tiny muted">${isProv ? 'Tỉnh/thành' : me.kind === 'COMMUNE' ? 'Xã/phường' : 'Sở/ngành'} · ${esc(p.label)}</div></div><a class="btn ghost sm" href="#/unit/${me.id}">Tổng quan ›</a></div>
      <div class="herostats"><div><div class="tiny muted">Tổng điểm</div><span class="big pri">${fmt(me.score)}</span><span class="muted"> /100</span></div>
      <div><div class="tiny muted">Xếp hạng ${isProv ? 'cả nước' : 'trong tỉnh'}</div><span class="big">${me.rank}</span><span class="muted"> /${peers.length}</span></div>
      <div><div class="tiny muted">Trung bình cùng cấp</div><span class="big">${fmt(avg)}</span></div></div>
      <div class="small" style="margin-top:10px">So với hôm trước: ${deltaTxt(me, prev?.[me.id])}</div>
      <div class="small muted" style="margin-top:4px">${above ? `Cần ${sign(above.score - me.score)} điểm để lên hạng ${above.rank}` : 'Đang dẫn đầu'}${below ? ` · hơn hạng ${below.rank} là ${fmt(me.score - below.score)}` : ''}</div>
      <div class="tiny muted" style="margin-top:10px">${(isProv ? P.offline : U.offline) ? 'Ngoại tuyến · ' : ''}Số liệu lúc ${new Date(isProv ? P.at : U.at).toLocaleString('vi-VN')} · Nguồn: Cổng DVCQG</div>
    </div>`;
    const hs = S.bochi && histOf(me.id);
    if (hs && hs.days.length > 1) {
      const D = hs.days.slice(-30);
      $('#trendHome').innerHTML = `<div class="card"><div class="between"><h2>Xu hướng 30 ngày</h2><a class="small" href="#/unit/${me.id}">Tổng quan ›</a></div>${lineChart({ labels: D.map(d => d[0]), series: [{ name: 'Tổng điểm', color: '#3d5a8c', values: D.map(d => d[1][hs.pos][0]) }], h: 170 })}</div>`;
    }
    watchCard($('#watch'), p, P, U);
    todoCard($('#todo'), p, me, peers);
    groupCard($('#groups'), p, me, P);
  } catch (e) { $('#meCard').innerHTML = errBox(e); }
  natCard($('#nat'));
};
function todoCard(el, p, me, peers) {
  const det = unitDetail(p.id, me.id);
  if (!det) { el.innerHTML = S.bochi ? bochiPeriodNote(p.id) : needBochi(); return; }
  const sg = suggestions(det);
  const level = levelOf(me.id); const bp = level ? peerTotals(p.id, level) : [];
  let best = '';
  const cur = bp.find(x => x.id === me.id);
  if (cur && cur.rank > 1) {
    const tgt = bp.filter(x => x.score > cur.score).sort((a, b) => a.score - b.score)[0];
    const pl = planFor(det, tgt.score - det.total + 0.0001);
    if (pl.ok) {
      const ns = simulate(det, pl.plan), nr = rankWith(bp, me.id, ns);
      const items = Object.entries(pl.plan).map(([c, x]) => { const m = det.groups.flatMap(g => g.metrics).find(m => m.code === c); return `<div class="between small"><span>${esc(m.name)}</span><b>+${fmtInt(x)} hồ sơ</b></div>`; }).join('');
      best = `<h2>⚑ Việc nên làm để lên hạng ${nr}</h2>${items}<div class="tiny muted" style="margin:4px 0 8px">Dự kiến ${fmt(ns)} điểm (${sign(ns - det.total)}), hạng ${nr}/${bp.length}. Ước tính theo công thức điểm của Cổng DVCQG.</div><a class="btn sm" href="#/sim">⚖︎ Mở trong mô phỏng</a><hr style="border:0;border-top:1px solid var(--line);margin:12px 0">`;
    }
  }
  const stale = Math.abs(det.total - me.score) > 0.009 ? `<div class="small warn" style="margin-bottom:10px">⚠ Dữ liệu chi tiết (bochiso766, đồng bộ ${new Date(S.bochi.at).toLocaleDateString('vi-VN')}) là ${fmt(det.total)} điểm, Cổng hiện là ${fmt(me.score)}. <a href="#/sync">Đồng bộ lại</a> để gợi ý chính xác.</div>` : '';
  el.innerHTML = `<div class="card tint">${stale}${best}<div class="between"><b class="small">Chỉ tiêu mất nhiều điểm nhất</b><a class="small" href="#/suggest">Xem tất cả (${sg.length})</a></div>
    ${sg.slice(0, 3).map(sugRow).join('') || '<div class="small muted">Không mất điểm chỉ tiêu nào 🎉</div>'}</div>`;
}
function sugRow(m) {
  const hint = m.den ? `Hiện ${fmtInt(m.num)}/${fmtInt(m.den)}${m.target < 1 ? ` (đạt ${Math.round(m.target * 100)}% là đủ điểm)` : ''}. Cần thêm ${fmtInt(m.need)} hồ sơ/thủ tục để đạt ${fmt(m.mx)} điểm; mỗi hồ sơ ${sign(m.gain, 4)} điểm.` : 'Chỉ tiêu không tính theo số hồ sơ.';
  return `<div class="metric"><div class="between"><b class="small">${esc(m.name)}</b><b class="bad">−${fmt(m.lost)} điểm</b></div><div class="tiny muted">${hint}</div></div>`;
}
function groupCard(el, p, me, P) {
  const det = unitDetail(p.id, me.id);
  if (det) {
    el.innerHTML = `<div class="card"><div class="between"><h2>Điểm theo nhóm chỉ số</h2><a class="small" href="#/unit/${me.id}">Tổng quan ›</a></div>${det.groups.map(g => barRow(gm(g.g).s, g.s, g.mx, `${Math.round((g.s / (g.mx || 1)) * 100)}% điểm tối đa · bấm để xem chỉ tiêu`, `#/group/${me.id}/${g.g}`)).join('')}</div>`;
  } else {
    const pr = P.list.find(x => x.id === me.id);
    if (pr) el.innerHTML = `<div class="card"><h2>Điểm theo nhóm chỉ số</h2>${G5.map(g => barRow(g.l, pr.groups[g.k].v, pr.groups[g.k].m)).join('')}</div>`;
    else el.innerHTML = '';
  }
}
async function watchCard(el, p, P, U) {
  const ids = S.cfg.watch; const all = [...P.list, ...(U ? U.all : [])];
  const meIn = all.find(x => x.id === S.cfg.unitId);
  const rows = ids.map(id => all.find(x => x.id === id)).filter(Boolean);
  const sugg = U ? (U.commune.find(x => x.id === S.cfg.unitId) ? U.commune : U.agency).filter(x => Math.abs(x.rank - (meIn?.rank || 0)) === 1 && !ids.includes(x.id)) : [];
  el.innerHTML = `<div class="card"><h2>Đơn vị theo dõi</h2><div class="list">
    ${meIn ? itemRow(meIn, { me: true, noStar: true }) : ''}${rows.map(x => itemRow(x)).join('')}</div>
    ${rows.length ? '' : '<div class="small muted" style="margin-top:8px">Chưa theo dõi đơn vị nào. Bấm ☆ trong màn Xếp hạng, hoặc chọn gợi ý dưới đây.</div>'}
    ${sugg.length ? `<div class="row wrap" style="margin-top:8px">${sugg.map(x => `<button class="btn soft sm" data-watch="${x.id}">+ ${esc(shortName(x.name))} (hạng ${x.rank})</button>`).join('')}</div>` : ''}
    <div class="tiny muted" style="margin-top:6px">Tối đa 9 đơn vị · ${esc(p.label)}</div></div>`;
}
function itemRow(x, o = {}) {
  const on = S.cfg.watch.includes(x.id);
  const href = o.href || (x.kind ? `#/unit/${x.id}` : `#/rank/commune/${x.id}`);
  return `<div class="item ${o.me ? 'me' : ''}" data-go="${href}"><div class="rk ${x.rank <= 3 ? 'top' : ''}">${x.rank}</div>
    <div class="grow"><div>${esc(x.name)}</div>${o.sub ? `<div class="tiny muted">${o.sub}</div>` : ''}</div>
    <span class="score">${fmt(o.value ?? x.score)}</span>${o.noStar ? '' : `<button class="star ${on ? 'on' : ''}" data-watch="${x.id}" title="Theo dõi">${on ? '★' : '☆'}</button>`}</div>`;
}
async function natCard(el) {
  if (!el) return;
  try {
    const P = await getProvinces();
    const s = P.list.map(x => x.score); const avg = s.reduce((a, b) => a + b, 0) / s.length;
    const top = P.list[0], low = P.list[P.list.length - 1]; const d = P.data;
    const on = d.donuts?.onlineDossier?.find(x => x.code === 'ONLINE');
    el.innerHTML = `<div class="card"><h2>Toàn cảnh ${esc(curPeriod().label)}</h2>
      <div class="stats"><div class="stat"><div class="tiny muted">Trung bình</div><div class="v">${fmt(avg)}</div><div class="tiny muted">${s.length} tỉnh/thành</div></div>
      <div class="stat"><div class="tiny muted">Cao nhất</div><div class="v">${fmt(top.score)}</div><div class="tiny muted">${esc(shortName(top.name))}</div></div>
      <div class="stat"><div class="tiny muted">Thấp nhất</div><div class="v">${fmt(low.score)}</div><div class="tiny muted">${esc(shortName(low.name))}</div></div>
      ${on ? `<div class="stat"><div class="tiny muted">Hồ sơ trực tuyến</div><div class="v">${fmt(on.percent, 1)}%</div><div class="tiny muted">${fmtInt(on.value)} hồ sơ</div></div>` : ''}</div>
      <div class="small muted" style="margin-top:12px">Phân bố điểm (thang 100)</div>${histogram(s)}
      ${d.radar ? `<div class="small muted" style="margin-top:12px">Điểm trung bình cả nước theo nhóm</div>${d.radar.map(r => barRow(r.name, r.score, r.maxScore)).join('')}` : ''}
    </div>`;
  } catch (e) { el.innerHTML = ''; }
}

/* ----- Xếp hạng ----- */
V.rank = async (args) => {
  const tab = args[0] || (S.cfg.provinceId ? 'commune' : 'province');
  const pid = args[1] || S.cfg.provinceId;
  return `<div class="seg">${[['province', 'Tỉnh/TP'], ['commune', 'Xã/phường'], ['agency', 'Sở/ngành']].map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-go="#/rank/${k}${k !== 'province' && pid ? '/' + pid : ''}">${l}</button>`).join('')}</div>
    <div class="row wrap" style="margin-bottom:8px">${tab !== 'province' ? '<select id="rkProv" class="grow"></select>' : ''}
    <select id="rkGroup" class="grow"><option value="">Tổng điểm</option>${tab === 'province' ? G5.map(g => `<option value="${g.k}">${g.l}</option>`).join('')
      : (S.bochi && S.bochi.province?.id === pid && snapFor(curPeriod().id) ? (S.bochi.groupOrder || []).map(g => `<option value="b:${g}" ${UI.rkGroup === g ? 'selected' : ''}>${esc(gm(g).s)}</option>`).join('') : '<option disabled>Theo nhóm: cần đồng bộ bochiso766 của tỉnh này</option>')}</select>
    <input id="rkQ" type="search" class="grow" placeholder="🔍 Tìm…" aria-label="Tìm đơn vị"></div>
    <div id="rkKpi"></div><div id="rkChg"></div><div id="rkList">${loading()}</div>`;
};
V.rank.after = async (args) => {
  const tab = args[0] || (S.cfg.provinceId ? 'commune' : 'province');
  let pid = args[1] || S.cfg.provinceId; const p = curPeriod();
  try {
    const P = await getProvinces(p); await rememberNames(P.list);
    if (tab !== 'province') {
      if (!pid) pid = P.list[0].id;
      $('#rkProv').innerHTML = P.list.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(x => `<option value="${x.id}" ${x.id === pid ? 'selected' : ''}>${esc(shortName(x.name))}</option>`).join('');
      $('#rkProv').onchange = e => location.hash = `#/rank/${tab}/${e.target.value}`;
    }
    let list, scope, at, offline;
    if (tab === 'province') { list = P.list; scope = 'P'; at = P.at; offline = P.offline; }
    else { const U = await getUnits(pid, p); await rememberNames(U.all); list = U[tab]; scope = pid; at = U.at; offline = U.offline; }
    const prev = await prevMap(p.id, scope);
    const chg = list.filter(x => prev?.[x.id] && (prev[x.id][1] !== x.rank || Math.abs(prev[x.id][0] - x.score) >= 0.01));
    const myIn = list.find(x => x.id === S.cfg.unitId || x.id === S.cfg.provinceId);
    const avgL = list.length ? list.reduce((a, x) => a + x.score, 0) / list.length : null;
    $('#rkKpi').innerHTML = kpis([
      { l: tab === 'province' ? 'Số tỉnh/thành' : tab === 'commune' ? 'Số xã/phường' : 'Số sở/ngành', v: fmtInt(list.length), s: esc(p.label) },
      list[0] ? { l: 'Cao nhất', v: fmt(list[0].score), s: esc(shortName(list[0].name)) } : null,
      { l: 'Trung bình', v: fmt(avgL), s: list.length ? `Thấp nhất ${fmt(list[list.length - 1].score)}` : '' },
      myIn ? { l: 'Đơn vị của tôi', v: `Hạng ${myIn.rank} <small>/ ${list.length}</small>`, s: `${esc(shortName(myIn.name))} · ${fmt(myIn.score)} điểm`, tone: 'pri' } : { l: 'Biến động hôm nay', v: fmtInt(chg.length), s: 'đơn vị đổi điểm/hạng' },
    ]);
    $('#rkChg').innerHTML = `<details class="card" ${chg.length ? 'open' : ''}><summary><b>Biến động so với hôm trước</b> <span class="tag">${prev ? chg.length + ' đơn vị' : 'chưa có'}</span></summary><div style="margin-top:8px">${!prev ? '<div class="small muted">Chưa có số liệu hôm trước trên máy này. Mở app mỗi ngày để theo dõi biến động.</div>' : chg.length ? chg.slice(0, 8).map(x => `<div class="between small" style="padding:4px 0"><span>${esc(shortName(x.name))}</span><span>${deltaTxt(x, prev[x.id])}</span></div>`).join('') : '<div class="small muted">Chưa có đơn vị nào đổi điểm hay hạng. Cổng thường cập nhật số liệu vào ngày làm việc.</div>'}</div></details>`;
    let lim = 30;
    $('#rkList').addEventListener('click', e => {
      const m = e.target.closest('[data-more]'); if (!m) return;
      const k = m.dataset.more; lim = k === 'all' ? 1e9 : k === 'me' ? +m.dataset.idx + 10 : lim + 30; draw();
      if (k === 'me') $('#rkList .item.me')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    const draw = () => {
      const q = $('#rkQ').value.trim().toLowerCase(), g = $('#rkGroup').value;
      let L = list, bg = null;
      if (g.startsWith('b:')) {
        bg = g.slice(2); UI.rkGroup = bg;
        const cg = cohortGroup(p.id, tab === 'commune' ? 'COMMUNE' : 'PROVINCE', bg); const by = {}; cg.forEach(c => by[c.id] = c);
        L = rankList(list.filter(x => by[x.id]).map(x => ({ ...x, gv: by[x.id].score, gmx: by[x.id].mx })), 'gv');
      } else if (g) { UI.rkGroup = null; L = rankList(list.map(x => ({ ...x, gv: x.groups[g].v })), 'gv'); }
      else UI.rkGroup = null;
      const matched = L.filter(x => !q || x.name.toLowerCase().includes(q));
      // luôn giữ đơn vị của tôi trong phần đang hiện
      const meIdx = matched.findIndex(x => x.id === S.cfg.unitId || x.id === S.cfg.provinceId);
      const shown = matched.slice(0, lim);
      const moreBtns = matched.length > shown.length ? `<div class="morebtn"><button class="btn ghost" data-more="30">Xem thêm 30 (còn ${matched.length - shown.length})</button><button class="btn ghost" data-more="all">Hiện tất cả ${matched.length}</button>${meIdx >= shown.length ? `<button class="btn soft" data-more="me" data-idx="${meIdx}">◎ Đến đơn vị của tôi (hạng ${matched[meIdx].rank})</button>` : ''}</div>` : '';
      $('#rkList').innerHTML = srcLine(at, offline) + (bg ? `<div class="tiny muted" style="margin:-4px 0 8px;text-align:center">Xếp theo nhóm <b>${esc(gm(bg).s)}</b> · nguồn bochiso766 · bấm đơn vị để xem chi tiết nhóm</div>` : '') + `<div class="list">${shown.map(x => itemRow(x, {
        me: x.id === S.cfg.unitId || x.id === S.cfg.provinceId, value: g ? x.gv : x.score,
        sub: bg ? `Tổng điểm ${fmt(x.score)} · hạng tổng ${list.find(y => y.id === x.id)?.rank}` : prev?.[x.id] ? `Hôm trước: hạng ${prev[x.id][1]}, ${fmt(prev[x.id][0])} điểm` : '',
        href: tab === 'province' ? `#/rank/commune/${x.id}` : bg ? `#/group/${x.id}/${bg}` : `#/unit/${x.id}/${pid}`,
      })).join('')}</div>` + moreBtns + (shown.length ? '' : emptyBox('Không tìm thấy đơn vị', 'Thử gõ tên khác hoặc xoá ô tìm kiếm.'));
    };
    $('#rkQ').oninput = () => { lim = 30; draw(); }; $('#rkGroup').onchange = () => { lim = 30; draw(); }; draw();
  } catch (e) { $('#rkList').innerHTML = errBox(e); }
};

/* ================= TỔNG QUAN ĐI SÂU ================= */
const GMETA = {
  'transparency': { s: 'Công khai, minh bạch', t: 'Công khai', c: '#3b6fd8', i: '⛨' },
  'dvc-progress-tree': { s: 'Tiến độ giải quyết', t: 'Tiến độ', c: '#17936a', i: '◷' },
  'provide-online-tree': { s: 'Dịch vụ công trực tuyến', t: 'DVC trực tuyến', c: '#d23f86', i: '▭' },
  'formality-online-payment-tree': { s: 'Thanh toán trực tuyến', t: 'Thanh toán', c: '#1e98b0', i: '▬' },
  'dossier-digitized': { s: 'Số hóa hồ sơ', t: 'Số hóa', c: '#7c55d6', i: '▤' },
  'handling-satisfaction': { s: 'Mức độ hài lòng', t: 'Hài lòng', c: '#df8418', i: '☆' },
};
const gm = g => GMETA[g] || { s: S.bochi?.groupLabels?.[g] || g, t: S.bochi?.groupLabels?.[g] || g, c: '#3d5a8c', i: '•' };
const UI = { trend: 'total', range: 30, cmp: {}, gtab: 'now' };
const median = a => { const s = a.filter(v => v != null).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ddmm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
function rating(r) { // r: phần trăm điểm đạt
  if (r >= 90) return ['Xuất sắc', '#1b8a3a']; if (r >= 80) return ['Tốt', '#5dae2c'];
  if (r >= 70) return ['Khá', '#d9a10b']; if (r >= 50) return ['Trung bình', '#e07b1a']; return ['Yếu', '#d33b3b'];
}
function cohortGroup(pid, level, g) {
  const snap = snapFor(pid); const grp = snap?.groups.find(x => x.g === g); if (!grp) return [];
  return rankList(grp.rows.filter(r => levelOf(r[0]) === level && r[1] != null).map(r => ({ id: r[0], name: S.bochi.unitIndex[r[0]]?.[1] || r[0], score: r[1], mx: r[2] })));
}
function histOf(id) {
  const level = levelOf(id); const H = level && S.bochi?.hist?.[level]; if (!H || H.pos[id] == null) return null;
  const pos = H.pos[id]; const days = H.days.filter(d => d[1][pos]);
  return { H, pos, days, level };
}
function gauge(v, mx) {
  const r = mx ? v / mx : 0; const [lb, col] = rating(r * 100);
  return `<svg viewBox="0 0 220 170" class="gauge" role="img" aria-label="${fmt(v)} trên ${fmt(mx)} điểm">
    <circle cx="110" cy="105" r="80" pathLength="100" fill="none" stroke="var(--chip)" stroke-width="16" stroke-linecap="round" stroke-dasharray="75 100" transform="rotate(135 110 105)"/>
    <circle cx="110" cy="105" r="80" pathLength="100" fill="none" stroke="${col}" stroke-width="16" stroke-linecap="round" stroke-dasharray="${Math.max(0.5, 75 * r)} 100" transform="rotate(135 110 105)"/>
    <text x="110" y="108" text-anchor="middle" font-size="40" font-weight="800" fill="${col}">${fmt(v)}</text>
    <text x="110" y="132" text-anchor="middle" font-size="12" fill="var(--muted)">trên ${fmt(mx)} điểm</text></svg>`;
}
/* Biểu đồ đường: vẽ theo đúng bề rộng khung (chữ không bị co), chạm/di chuột để xem số liệu từng ngày */
const CHARTS = new Map(); let chartSeq = 0;
function lineChart(cfg) {
  const { labels, series } = cfg; const all = series.flatMap(s => s.values).filter(v => v != null);
  if (!labels.length || !all.length) return '<div class="empty small">Chưa có số liệu lịch sử.</div>';
  const id = 'c' + (++chartSeq); CHARTS.set(id, cfg);
  return `<div class="chartbox" data-cid="${id}" style="min-height:${cfg.h || 220}px" role="img" aria-label="Biểu đồ ${esc(series.map(s => s.name).join(', '))}"></div>
    <div class="row wrap tiny muted" style="gap:14px;margin-top:4px">${series.map(s => `<span><i class="lg" style="background:${s.color}${s.dash ? ';opacity:.7' : ''}"></i>${esc(s.name)}</span>`).join('')}${cfg.yLabel ? `<span>· Trục dọc: ${esc(cfg.yLabel)}</span>` : ''}</div>`;
}
function drawChart(box) {
  const cfg = CHARTS.get(box.dataset.cid); if (!cfg) return;
  const W = Math.max(260, Math.round(box.clientWidth)); if (box._w === W) return; box._w = W;
  const { labels, series, h = 220, invert = false } = cfg; const n = labels.length;
  const H = W < 480 ? Math.round(h * 0.85) : h, pl = 44, pr = 12, pt = 12, pb = 28;
  const all = series.flatMap(s => s.values).filter(v => v != null);
  let lo = Math.min(...all), hi = Math.max(...all); const pad = Math.max((hi - lo) * 0.12, invert ? 1 : 0.25); lo -= pad; hi += pad;
  if (invert) lo = Math.max(0.5, lo);
  const X = i => pl + (W - pl - pr) * (n === 1 ? 0.5 : i / (n - 1));
  const Y = v => invert ? pt + (v - lo) / (hi - lo) * (H - pt - pb) : H - pb - (v - lo) / (hi - lo) * (H - pt - pb);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; const y = Y(v); g += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="var(--line)"/><text class="axl" x="${pl - 6}" y="${y + 4}" text-anchor="end">${fmt(v, invert ? 0 : 1)}</text>`; }
  const nt = Math.max(2, Math.min(n, Math.floor((W - pl - pr) / 70)));
  const ticks = [...new Set([...Array(nt).keys()].map(k => Math.round(k * (n - 1) / (nt - 1 || 1))))];
  ticks.forEach(i => g += `<text class="axl" x="${X(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${ddmm(labels[i])}</text>`);
  for (const s of series) {
    let d = '', pen = false;
    s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true; });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.thin ? 1.5 : 2.5}" ${s.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
    const li = s.values.map((v, i) => v == null ? -1 : i).filter(i => i >= 0).pop();
    if (li != null && !s.thin) g += `<circle cx="${X(li)}" cy="${Y(s.values[li])}" r="4" fill="${s.color}"/>`;
  }
  g += `<line class="cguide" x1="0" x2="0" y1="${pt}" y2="${H - pb}" visibility="hidden"/>` + series.filter(s => !s.thin).map((s, k) => `<circle class="cdot" data-k="${k}" r="5" fill="${s.color}" stroke="var(--card)" stroke-width="2" visibility="hidden"/>`).join('');
  box.innerHTML = `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${g}</svg><div class="ctip"></div>`;
  box._geo = { X, Y, n, pl, pr, W };
}
function drawCharts(force) { $$('.chartbox[data-cid]').forEach(b => { if (force) b._w = 0; drawChart(b); }); }
new MutationObserver(() => requestAnimationFrame(() => drawCharts())).observe(document.getElementById('view'), { childList: true, subtree: true });
window.addEventListener('resize', () => { clearTimeout(drawCharts._t); drawCharts._t = setTimeout(() => drawCharts(), 150); });
function chartHover(e) {
  const box = e.target.closest?.('.chartbox'); if (!box || !box._geo) return;
  const cfg = CHARTS.get(box.dataset.cid); const { X, Y, n, pl, pr, W } = box._geo;
  const r = box.getBoundingClientRect(); const x = e.clientX - r.left;
  const i = Math.max(0, Math.min(n - 1, Math.round((x - pl) / ((W - pl - pr) / Math.max(1, n - 1)))));
  const gx = X(i); const gl = box.querySelector('.cguide'); gl.setAttribute('x1', gx); gl.setAttribute('x2', gx); gl.setAttribute('visibility', 'visible');
  const solid = cfg.series.filter(s => !s.thin);
  box.querySelectorAll('.cdot').forEach(c => { const v = solid[+c.dataset.k].values[i]; if (v == null) { c.setAttribute('visibility', 'hidden'); return; } c.setAttribute('cx', gx); c.setAttribute('cy', Y(v)); c.setAttribute('visibility', 'visible'); });
  const tip = box.querySelector('.ctip');
  tip.innerHTML = `<b>${cfg.labels[i].split('-').reverse().join('/')}</b>` + cfg.series.map(s => `<div><span><i class="lg" style="background:${s.color}"></i>${esc(s.name)}</span><b>${s.values[i] == null ? '–' : fmt(s.values[i], cfg.dec ?? 2)}</b></div>`).join('');
  tip.style.display = 'block';
  const tw = tip.offsetWidth; tip.style.left = Math.min(Math.max(4, gx + 12), r.width - tw - 4) + 'px'; tip.style.top = '6px';
}
function chartLeave(e) { const box = e.target.closest?.('.chartbox'); if (!box) return; const t = box.querySelector('.ctip'); if (t) t.style.display = 'none'; box.querySelectorAll('.cguide,.cdot').forEach(x => x.setAttribute('visibility', 'hidden')); }
document.addEventListener('pointermove', chartHover);
document.addEventListener('pointerdown', chartHover);
document.addEventListener('pointerout', e => { if (e.target.closest?.('.chartbox') && !e.relatedTarget?.closest?.('.chartbox')) chartLeave(e); });
function radar(items) {
  const N = items.length, cx = 160, cy = 130, R = 80; const pt = (i, r) => { const a = -Math.PI / 2 + i * 2 * Math.PI / N; return [cx + Math.cos(a) * R * r, cy + Math.sin(a) * R * r]; };
  let g = '';
  [0.25, 0.5, 0.75, 1].forEach(r => g += `<polygon points="${items.map((_, i) => pt(i, r).join(',')).join(' ')}" fill="none" stroke="var(--line)"/>`);
  items.forEach((it, i) => { const [x, y] = pt(i, 1); g += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="var(--line)"/>`; const [lx, ly] = pt(i, 1.2); g += `<text x="${lx}" y="${ly}" font-size="10.5" text-anchor="${Math.abs(lx - cx) < 8 ? 'middle' : lx > cx ? 'start' : 'end'}" fill="var(--muted)">${esc(it.label)}</text>`; });
  g += `<polygon points="${items.map((it, i) => pt(i, Math.max(0.02, it.r)).join(',')).join(' ')}" fill="var(--pri)" fill-opacity=".22" stroke="var(--pri)" stroke-width="2"/>`;
  items.forEach((it, i) => { const [x, y] = pt(i, Math.max(0.02, it.r)); g += `<circle cx="${x}" cy="${y}" r="4" fill="${it.c}"><title>${esc(it.label)}: ${fmt(it.r * 100, 1)}%</title></circle>`; });
  return `<svg viewBox="0 0 320 260" class="radar">${g}</svg>`;
}
/* Ánh xạ chỉ tiêu → cột của bảng phân tích theo thủ tục (đã đối chiếu: tổng các dòng = tử/mẫu số của đơn vị) */
const LEDGER = {
  ON_TIME_AHEAD_OF_SCHEDULE: 'onTime', ORIGINAL_RESULT_AVAILABLE: 'electronic', SO_HOA_GIAY_TO_GIAI_QUYET: 'digitized',
  REUSED_DIGITIZED_DATA: 'reused', SYNCED_WITH_DVCQG_PERSONAL_STORAGE: 'shared', CITIZEN_DATA_CONNECTED_DOSSIER: 'population',
  DOSSIER_ONLINE_PAYMENT: 'paid', DOSSIER_ONLINE_CHANNEL: 'oc:DOSSIER_ONLINE_CHANNEL', ONLINE_SERVICE_HAS_DOSSIER: 'oc:ONLINE_SERVICE_HAS_DOSSIER',
  FORMALITY_ONLINE_PAYMENT: 'tthc-paid', FORMALITY_FEE_DOSSIER: 'tthc-paid',
};
/* Bảng thủ tục của một đơn vị cho kỳ đang xem (dữ liệu bản 3: nhiều đơn vị, mọi kỳ; bản cũ: chỉ đơn vị chính, kỳ năm) */
const _ledCache = new Map();
function ledgerFor(id, pid = curPeriod().id) {
  const b = S.bochi; if (!b) return null;
  const D = b.details?.[id];
  if (D) {
    const yk = 'year-' + (b.year || new Date().getFullYear());
    const usePid = D.per[pid] ? pid : D.per[yk] ? yk : null; if (!usePid) return null;
    const ck = id + '|' + usePid + '|' + b.at; if (_ledCache.has(ck)) return _ledCache.get(ck);
    const P = D.per[usePid];
    const led = { unit: id, pid: usePid, date: P.date, rows: P.rows.map(([c, m, oc]) => [c, (b.dict[c] || [])[0] || c, (b.dict[c] || [])[1] || '', m, oc]) };
    _ledCache.set(ck, led); return led;
  }
  return b.ledger && b.ledger.unit === id ? b.ledger : null;
}
const hasDetail = id => !!(S.bochi?.details?.[id] || (S.bochi?.ledger && S.bochi.ledger.unit === id));
/* Hàng thủ tục cho một chỉ tiêu: ưu tiên bảng chuyên biệt (DVC trực tuyến, phí/lệ phí) nếu có */
function detailRows(id, code) {
  const b = S.bochi, D = b?.details?.[id], dict = b?.dict || {};
  const nm = c => (dict[c] || [])[0] || c, fd = c => (dict[c] || [])[1] || '';
  if (code === 'ONLINE_SERVICE_HAS_DOSSIER' && D?.os) return D.os.rows.filter(r => r[1]).map(([c, services, withOn, withoutOn, online, received]) => ({ code: c, name: nm(c), field: fd(c), num: withOn || 0, den: services, miss: services - (withOn || 0), note: `${fmtInt(received)} hồ sơ, ${fmtInt(online)} trực tuyến` })).sort((a, b) => b.miss - a.miss || b.den - a.den);
  if (code === 'FORMALITY_ONLINE_PAYMENT' && D?.fee) return D.fee.rows.filter(r => r[4] === 'financial').map(([c, rec, fin, paid]) => ({ code: c, name: nm(c), field: fd(c), num: paid > 0 ? 1 : 0, den: 1, miss: paid > 0 ? 0 : 1, note: `${fmtInt(paid)}/${fmtInt(fin)} hồ sơ có phí đã thanh toán trực tuyến` })).sort((a, b) => b.miss - a.miss);
  return ledgerRows(ledgerFor(id), code);
}
function ledgerRows(led, code) {
  const key = LEDGER[code]; if (!key || !led) return null;
  const out = [];
  for (const [c, name, field, m, oc] of led.rows) {
    let num, den, note = '';
    if (key.startsWith('oc:')) { const v = oc?.[key.slice(3)]; if (!v) continue; [num, den] = v; }
    else if (key === 'tthc-paid') { const f = m.financial?.[0] || 0; if (!f) continue; const pd = m.paid?.[0] || 0; num = pd > 0 ? 1 : 0; den = 1; note = `${fmtInt(pd)}/${fmtInt(f)} hồ sơ đã thanh toán trực tuyến`; }
    else { const v = m[key]; if (!v) continue; [num, den] = v; }
    if (!den) continue;
    out.push({ code: c, name, field, num: num || 0, den, miss: den - (num || 0), note });
  }
  return out.sort((a, b) => b.miss - a.miss || b.den - a.den);
}
function tthcTable(rows, title, metric) {
  const tot = rows.reduce((a, r) => [a[0] + r.num, a[1] + r.den], [0, 0]);
  const off = metric && metric.den != null && (tot[0] !== metric.num || tot[1] !== metric.den);
  return `<div class="card" id="tthcCard"><div class="between"><h2>${esc(title)}</h2><button class="btn ghost sm" data-close-tthc>Đóng</button></div>
    ${off ? `<div class="small warn" style="margin-bottom:8px">⚠ Danh sách theo hồ sơ thực tế (${fmtInt(tot[0])}/${fmtInt(tot[1])}) khác số Cổng DVCQG dùng để tính điểm (${fmtInt(metric.num)}/${fmtInt(metric.den)}): Cổng tính trên danh mục thủ tục/dịch vụ, gồm cả thủ tục chưa phát sinh hồ sơ. Dùng để tham khảo.</div>` : ''}
    <input id="tthcQ" placeholder="🔍 Tìm mã hoặc tên thủ tục" style="width:100%;margin-bottom:8px">
    <div class="scroll"><table id="tthcT"><tr><th>#</th><th class="l">Mã</th><th class="l">Thủ tục</th><th class="l">Lĩnh vực</th><th>Đạt</th><th>Tổng</th><th>Tỷ lệ</th><th>Chưa đạt</th></tr>
    <tr style="background:var(--pri-2)"><td></td><td class="l" colspan="3"><b>Toàn bộ · ${rows.length} TTHC</b></td><td><b>${fmtInt(tot[0])}</b></td><td><b>${fmtInt(tot[1])}</b></td><td><b>${fmt(tot[1] ? tot[0] / tot[1] * 100 : 0, 1)}%</b></td><td><b>${fmtInt(tot[1] - tot[0])}</b></td></tr>
    ${rows.map((r, i) => `<tr data-q="${esc((r.code + ' ' + r.name).toLowerCase())}"><td>${i + 1}</td><td class="l">${esc(r.code)}</td><td class="l wrapcell">${esc(r.name)}${r.note ? `<div class="tiny muted">${esc(r.note)}</div>` : ''}</td><td class="l wrapcell sm">${esc(r.field)}</td><td>${fmtInt(r.num)}</td><td>${fmtInt(r.den)}</td><td>${fmt(r.num / r.den * 100, 1)}%</td><td class="${r.miss ? 'bad' : ''}">${fmtInt(r.miss)}</td></tr>`).join('')}</table></div>
    <div class="tiny muted" style="margin-top:6px">Sắp theo số chưa đạt giảm dần: xử lý các thủ tục đầu bảng sẽ cải thiện điểm nhanh nhất.</div></div>`;
}
/* ---------- hộp thoại ---------- */
function openModal(title, html) {
  const d = $('#modal'); $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html;
  if (!d.open) { d.showModal ? d.showModal() : d.setAttribute('open', ''); }
  $('#modalBody').scrollTop = 0;
}
function closeModal() { const d = $('#modal'); if (d.open) d.close ? d.close() : d.removeAttribute('open'); }
/* ---------- Đơn vị đứng đầu (theo kỳ đang xem, trong cùng cấp) ---------- */
const _leadCache = new Map();
function leadersFor(pid, level) {
  const snap = snapFor(pid); if (!snap || !level) return null;
  const ck = pid + '|' + level + '|' + S.bochi.at; if (_leadCache.has(ck)) return _leadCache.get(ck);
  const tot = {}; snap.groups.forEach(g => g.rows.forEach(r => { if (levelOf(r[0]) === level) tot[r[0]] = (tot[r[0]] || 0) + (r[1] || 0); }));
  const out = { groups: {}, metrics: {} };
  for (const g of snap.groups) {
    const R = g.rows.filter(r => levelOf(r[0]) === level && r[1] != null);
    if (R.length) { const b = R.slice().sort((a, c) => (c[1] - a[1]) || (tot[c[0]] - tot[a[0]]))[0]; out.groups[g.g] = { id: b[0], score: b[1], mx: b[2], tied: R.filter(r => Math.abs(r[1] - b[1]) < 1e-9).length }; }
    const codes = [...new Set(R.flatMap(r => r[3].map(m => m[0])))];
    for (const code of codes) {
      const M = R.map(r => ({ id: r[0], m: r[3].find(m => m[0] === code) })).filter(x => x.m && x.m[4] != null && x.m[6]);
      if (!M.length) continue;
      M.sort((a, c) => (c.m[4] - a.m[4]) || ((c.m[3] || 0) - (a.m[3] || 0)) || (tot[c.id] - tot[a.id]));
      const b = M[0]; out.metrics[code] = { id: b.id, num: b.m[1], den: b.m[2], ratio: b.m[3], s: b.m[4], mx: b.m[5], group: g.g, tied: M.filter(x => Math.abs(x.m[4] - b.m[4]) < 1e-9).length };
    }
  }
  _leadCache.set(ck, out); return out;
}
/* So sánh từng thủ tục: đơn vị A với đơn vị đứng đầu (B) cho một chỉ tiêu */
function openCompareModal(x, aId, bId) {
  const A = S.bochi.unitIndex[aId]?.[1] || '', B = S.bochi.unitIndex[bId]?.[1] || '';
  const ra = hasDetail(aId) ? detailRows(aId, x.code) : null, rb = hasDetail(bId) ? detailRows(bId, x.code) : null;
  const L = leadersFor(curPeriod().id, levelOf(aId))?.metrics[x.code];
  const head = `<div class="kpis mk">
      <div class="kpi"><div class="kl">${esc(shortName(A))}</div><div class="kv">${fmtInt(x.num)} <small>/ ${fmtInt(x.den)}</small></div><div class="ks">${fmt(x.ratio)}% · ${fmt(x.s)}/${fmt(x.mx)} điểm</div></div>
      <div class="kpi pri"><div class="kl">Đứng đầu: ${esc(shortName(B))}</div><div class="kv">${L ? fmtInt(L.num) : '–'} <small>/ ${L ? fmtInt(L.den) : '–'}</small></div><div class="ks">${L ? fmt(L.ratio) + '% · ' + fmt(L.s) + '/' + fmt(L.mx) + ' điểm' : ''}${L && L.tied > 1 ? ` · ${L.tied} đơn vị cùng điểm cao nhất` : ''}</div></div>
      <div class="kpi"><div class="kl">Chênh lệch</div><div class="kv">${L ? arrow((x.s ?? 0) - L.s) : '–'}</div><div class="ks">${L ? 'tỷ lệ ' + arrow((x.ratio ?? 0) - (L.ratio ?? 0), 2, ' điểm %') : ''}</div></div></div>`;
  if (!ra || !rb) {
    openModal('So với đơn vị đứng đầu — ' + x.name, head + emptyBox('Chưa có chi tiết theo thủ tục để so sánh',
      `Cần chi tiết của ${!ra ? `<b>${esc(shortName(A))}</b>` : ''}${!ra && !rb ? ' và ' : ''}${!rb ? `<b>${esc(shortName(B))}</b>` : ''}. Bản đồng bộ mới tự lấy chi tiết cho các đơn vị đứng đầu và danh sách bạn chọn.`,
      `<div class="row wrap" style="margin-top:10px">${[!ra && aId, !rb && bId].filter(Boolean).map(i => `<button class="btn" data-adddetail="${i}">+ Thêm ${esc(shortName(S.bochi.unitIndex[i]?.[1] || ''))}</button>`).join('')}<a class="btn ghost" href="#/sync" data-close-modal>⟳ Đồng bộ</a></div>`));
    return;
  }
  const mb = {}; rb.forEach(r => mb[r.code] = r); const ma = {}; ra.forEach(r => ma[r.code] = r);
  const codes = [...new Set([...ra.map(r => r.code), ...rb.map(r => r.code)])];
  const dict = S.bochi.dict || {};
  const rows = codes.map(c => { const a = ma[c], b = mb[c]; return { code: c, name: (a || b).name, field: (a || b).field, a, b, ra: a ? a.num / a.den : null, rb: b ? b.num / b.den : null }; })
    .map(r => ({ ...r, gap: r.ra != null && r.rb != null ? r.ra - r.rb : null }));
  const st = { f: 'both', q: '', sort: 'amiss', dir: -1 };
  openModal('So với đơn vị đứng đầu — ' + x.name, head + `<div class="tiny muted" style="margin:-4px 0 8px">Tỷ lệ đạt theo từng thủ tục của hai đơn vị (${esc(curPeriod().label)}). Đỏ: đơn vị của bạn thấp hơn đơn vị đứng đầu từ 5 điểm % trở lên.</div>
    <div class="row wrap" style="margin-bottom:10px"><div class="seg mini" id="cTabs"><button data-cf="both">Cả hai cùng có</button><button data-cf="a">Chỉ ${esc(shortName(A))}</button><button data-cf="b">Chỉ đơn vị đứng đầu</button><button data-cf="all">Tất cả</button></div>
    <input id="cQ" type="search" class="grow" placeholder="🔍 Mã hoặc tên thủ tục"><button class="btn ghost" id="cX">⤓ Excel</button></div><div id="cT"></div>`);
  const pct = v => v == null ? '–' : fmt(v * 100, 1) + '%';
  const val = (r, k) => k === 'amiss' ? (r.a ? r.a.miss : -1) : k === 'gap' ? (r.gap ?? -9) : k === 'ra' ? (r.ra ?? -1) : k === 'rb' ? (r.rb ?? -1) : k === 'name' ? r.name : r.code;
  const draw = () => {
    $$('#cTabs button').forEach(b => b.classList.toggle('on', b.dataset.cf === st.f));
    const q = norm(st.q).trim();
    const Lr = rows.filter(r => (st.f === 'all' || (st.f === 'both' ? r.a && r.b : st.f === 'a' ? r.a && !r.b : !r.a && r.b)) && (!q || norm(r.code + ' ' + r.name).includes(q)))
      .sort((p, q2) => { const va = val(p, st.sort), vb = val(q2, st.sort); return (typeof va === 'string' ? va.localeCompare(vb, 'vi') : va - vb) * st.dir; });
    const th = (k, t, c = '') => `<th class="clk ${c}" data-cs="${k}">${t}${st.sort === k ? (st.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`;
    $('#cT').innerHTML = Lr.length ? `<div class="scroll" style="max-height:60vh"><table class="mt"><thead><tr>${th('code', 'Mã', 'l')}${th('name', 'Thủ tục', 'l')}<th>Của tôi<br><span class="muted">đạt/tổng</span></th>${th('ra', 'Tỷ lệ')}${th('amiss', 'Chưa đạt')}<th>Đứng đầu<br><span class="muted">đạt/tổng</span></th>${th('rb', 'Tỷ lệ')}${th('gap', 'Chênh')}</tr></thead><tbody>
      ${Lr.map(r => `<tr><td class="l">${esc(r.code)}</td><td class="l wrapcell">${esc(r.name)}<div class="tiny muted">${esc(r.field)}</div></td>
        <td>${r.a ? fmtInt(r.a.num) + '/' + fmtInt(r.a.den) : '–'}</td><td>${pct(r.ra)}</td><td class="${r.a?.miss ? 'bad' : ''}">${r.a ? fmtInt(r.a.miss) : '–'}</td>
        <td>${r.b ? fmtInt(r.b.num) + '/' + fmtInt(r.b.den) : '–'}</td><td>${pct(r.rb)}</td><td class="${r.gap != null && r.gap <= -0.05 ? 'bad' : r.gap != null && r.gap >= 0.05 ? 'good' : 'muted'}">${r.gap == null ? '–' : (r.gap >= 0 ? '+' : '−') + fmt(Math.abs(r.gap) * 100, 1)}</td></tr>`).join('')}</tbody></table></div><div class="tiny muted" style="margin-top:6px">${Lr.length} thủ tục</div>`
      : emptyBox('Không có thủ tục phù hợp', 'Đổi thẻ lọc hoặc ô tìm kiếm.');
  };
  draw();
  const mbody = $('#modalBody');
  mbody.onclick = e => { const t = e.target.closest('[data-cf]'); if (t) { st.f = t.dataset.cf; draw(); return; } const s = e.target.closest('[data-cs]'); if (s) { const k = s.dataset.cs; if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = ['code', 'name'].includes(k) ? 1 : -1; } draw(); } };
  $('#cQ').oninput = e => { st.q = e.target.value; draw(); };
  $('#cX').onclick = () => download(`so-sanh-dung-dau-${x.code}.csv`, csv([['Mã', 'Thủ tục', 'Lĩnh vực', 'Của tôi - đạt', 'Của tôi - tổng', 'Của tôi - tỷ lệ %', 'Đứng đầu - đạt', 'Đứng đầu - tổng', 'Đứng đầu - tỷ lệ %', 'Chênh (điểm %)'], ...rows.map(r => [r.code, r.name, r.field, r.a?.num, r.a?.den, r.ra != null ? Math.round(r.ra * 1000) / 10 : '', r.b?.num, r.b?.den, r.rb != null ? Math.round(r.rb * 1000) / 10 : '', r.gap != null ? Math.round(r.gap * 1000) / 10 : ''])]));
}
/* ----- So với đơn vị đứng đầu ----- */
V.leaders = async () => `<div id="ld">${loading()}</div>`;
V.leaders.after = async (args) => {
  const id = args[0] || S.cfg.unitId, p = curPeriod(), el = $('#ld');
  if (!S.bochi) { el.innerHTML = needBochi(); return; }
  const det = unitDetail(p.id, id), level = levelOf(id);
  if (!det || !['COMMUNE', 'PROVINCE'].includes(level)) { el.innerHTML = bochiPeriodNote(p.id) || emptyBox('Chưa có dữ liệu cho đơn vị này', 'Chọn một xã, phường hoặc sở, ngành thuộc tỉnh đã đồng bộ.'); return; }
  const LD = leadersFor(p.id, level); const name = S.bochi.unitIndex[id]?.[1] || '';
  const peers = peerTotals(p.id, level); const top = peers[0], me = peers.find(x => x.id === id);
  const ms = det.groups.flatMap(g => g.metrics.filter(m => m.app && LD.metrics[m.code]).map(m => ({ ...m, g: g.g, L: LD.metrics[m.code] })));
  const leadN = ms.filter(m => m.L.id === id || Math.abs((m.s ?? 0) - m.L.s) < 1e-9).length;
  const gapSum = ms.reduce((a, m) => a + Math.max(0, m.L.s - (m.s ?? 0)), 0);
  const picks = [...new Set([S.cfg.unitId, ...(S.cfg.detailUnits || [])].filter(Boolean))].filter(u => levelOf(u) === level);
  setTitle('So với đơn vị đứng đầu'); setSub(`${esc(name)} · ${esc(p.label)} · so với đơn vị đứng đầu ở từng nhóm, từng chỉ tiêu (${level === 'COMMUNE' ? 'xã, phường' : 'sở, ngành'})`);
  el.innerHTML = (picks.length > 1 ? `<div class="seg mini" style="margin-bottom:12px;overflow-x:auto">${picks.map(u => `<button class="${u === id ? 'on' : ''}" data-go="#/leaders/${u}">${esc(shortName(S.bochi.unitIndex[u]?.[1] || ''))}</button>`).join('')}</div>` : '')
    + kpis([
      { l: 'Tổng điểm', v: `${fmt(det.total)} <small>/ ${fmt(det.max)}</small>`, s: `Hạng ${me?.rank}/${peers.length}`, tone: 'pri' },
      top ? { l: 'Đứng đầu tổng điểm', v: fmt(top.score), s: top.id === id ? 'Chính là đơn vị này 🎉' : `${esc(shortName(top.name))} · hơn ${fmt(top.score - det.total)}đ` } : null,
      { l: 'Chỉ tiêu ngang đơn vị đứng đầu', v: `${leadN} <small>/ ${ms.length}</small>`, s: 'đạt điểm bằng đơn vị dẫn đầu' },
      { l: 'Tổng điểm kém đơn vị đứng đầu', v: `<span class="bad">${fmt(gapSum)}</span> <small>điểm</small>`, s: 'cộng dồn các chỉ tiêu còn thua' },
    ])
    + det.groups.map(g => { const GL = LD.groups[g.g]; const gm1 = ms.filter(m => m.g === g.g); return `<div class="card"><div class="between" style="flex-wrap:wrap"><h2 style="margin:0"><span class="lg" style="background:${gm(g.g).c};width:10px;height:10px;border-radius:3px"></span>${esc(gm(g.g).s)}</h2>
      <div class="small">Bạn <b>${fmt(g.s)}</b>/${fmt(g.mx)} · Đứng đầu: ${GL ? `<b>${esc(shortName(S.bochi.unitIndex[GL.id]?.[1] || ''))}</b> ${fmt(GL.score)}${GL.tied > 1 ? ` <span class="muted">(${GL.tied} đơn vị cùng điểm)</span>` : ''}` : '–'} ${GL ? arrow(g.s - GL.score) : ''}</div></div>
      <div class="scroll" style="margin-top:8px"><table><thead><tr><th class="l">Chỉ tiêu</th><th>Của bạn</th><th>Điểm</th><th class="l">Đơn vị đứng đầu</th><th>Đứng đầu</th><th>Điểm</th><th>Chênh</th><th></th></tr></thead><tbody>
      ${gm1.map(m => { const L = m.L, self = L.id === id || Math.abs((m.s ?? 0) - L.s) < 1e-9; return `<tr><td class="l wrapcell">${esc(m.name)}</td>
        <td>${m.den != null ? fmtInt(m.num) + '/' + fmtInt(m.den) : '–'}<div class="tiny muted">${m.ratio != null ? fmt(m.ratio) + '%' : ''}</div></td><td><b>${fmt(m.s)}</b></td>
        <td class="l">${self && L.id === id ? '<span class="tag" style="background:#e3f5e9;color:#18794e">★ Bạn dẫn đầu</span>' : esc(shortName(S.bochi.unitIndex[L.id]?.[1] || ''))}${L.tied > 1 ? `<div class="tiny muted">${L.tied} đơn vị cùng điểm cao nhất</div>` : ''}</td>
        <td>${L.den != null ? fmtInt(L.num) + '/' + fmtInt(L.den) : '–'}<div class="tiny muted">${L.ratio != null ? fmt(L.ratio) + '%' : ''}</div></td><td><b>${fmt(L.s)}</b></td>
        <td>${self ? '<span class="good">✓</span>' : arrow((m.s ?? 0) - L.s)}</td>
        <td>${L.id !== id && LEDGER[m.code] ? `<button class="btn ghost sm" data-cmp="${m.code}">So sánh thủ tục</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div></div>`; }).join('')
    + `<div class="tiny muted">"Đơn vị đứng đầu": điểm chỉ tiêu cao nhất trong cùng cấp; nếu nhiều đơn vị cùng điểm, chọn đơn vị có tỷ lệ cao hơn, rồi tổng điểm cao hơn.</div>`;
  el.onclick = e => { const c = e.target.closest('[data-cmp]'); if (c) { const m = ms.find(x => x.code === c.dataset.cmp); openCompareModal(m, id, m.L.id); } };
};
/* Bảng thủ tục liên quan tới một chỉ tiêu: bấm vào con số trong bảng chỉ tiêu thành phần */
function openTthcModal(x, unitId, mode = 'all') {
  const led = ledgerFor(unitId); const uname = S.bochi?.unitIndex?.[unitId]?.[1] || '';
  if (!led) {
    const have = Object.keys(S.bochi?.details || {}).map(i => shortName(S.bochi.unitIndex[i]?.[1] || '')).filter(Boolean);
    openModal(x.name, emptyBox('Chưa có số liệu theo thủ tục cho đơn vị này',
      `Chi tiết theo thủ tục chỉ lấy cho các đơn vị trong danh sách "Đơn vị lấy chi tiết" và các đơn vị đứng đầu. ${have.length ? `Hiện đã có: <b>${esc(have.slice(0, 12).join(', '))}${have.length > 12 ? '…' : ''}</b>.` : ''}`,
      `<div class="row wrap" style="margin-top:10px"><button class="btn" data-adddetail="${unitId}" data-close-modal>+ Thêm đơn vị này vào danh sách lấy chi tiết</button><a class="btn ghost" href="#/sync" data-close-modal>⟳ Đồng bộ</a></div>`));
    return;
  }
  const rows = detailRows(unitId, x.code) || [];
  const st = { tab: mode === 'miss' ? 'miss' : 'all', sort: mode === 'num' ? 'num' : mode === 'den' ? 'den' : 'miss', dir: -1, q: '', f: '', page: 0, per: 25 };
  const fields = [...new Set(rows.map(r => r.field))].sort((a, b) => a.localeCompare(b, 'vi'));
  const tot = rows.reduce((a, r) => [a[0] + r.num, a[1] + r.den], [0, 0]);
  const off = x.den != null && (tot[0] !== x.num || tot[1] !== x.den);
  const nMiss = rows.filter(r => r.miss > 0).length;
  const head = `<div class="tiny muted" style="margin-bottom:8px">${esc(uname)} · ${esc(curPeriod().label)} · số liệu theo thủ tục ngày ${esc((led.date || '').split('-').reverse().join('/'))}</div>
    <div class="kpis mk">
      <div class="kpi"><div class="kl">Số liệu Cổng (tính điểm)</div><div class="kv">${fmtInt(x.num)} <small>/ ${fmtInt(x.den)}</small></div><div class="ks">${fmt(x.ratio)}% · ${fmt(x.s)}/${fmt(x.mx)} điểm</div></div>
      <div class="kpi"><div class="kl">Theo thủ tục thực tế</div><div class="kv">${fmtInt(tot[0])} <small>/ ${fmtInt(tot[1])}</small></div><div class="ks">${rows.length} thủ tục</div></div>
      <div class="kpi"><div class="kl">Chưa đạt</div><div class="kv bad">${fmtInt(tot[1] - tot[0])}</div><div class="ks">ở ${nMiss} thủ tục</div></div></div>
    ${off ? `<details class="warnnote"><summary>⚠ Vì sao hai số khác nhau?</summary><div class="small">Cổng DVCQG tính chỉ tiêu này trên <b>danh mục thủ tục/dịch vụ</b> (gồm cả thủ tục chưa phát sinh hồ sơ hoặc tính theo quy tắc riêng), còn bảng dưới đây là <b>hồ sơ thực tế theo từng thủ tục</b>. Dùng bảng để biết thủ tục nào cần xử lý trước.</div></details>` : ''}
    <div class="row wrap" style="margin:10px 0">
      <div class="seg mini" id="mTabs"><button data-tab="all">Tất cả (${rows.length})</button><button data-tab="miss">Còn chưa đạt (${nMiss})</button><button data-tab="ok">Đã đủ (${rows.length - nMiss})</button></div>
      <input id="mQ" type="search" class="grow" placeholder="🔍 Mã hoặc tên thủ tục" style="min-width:180px">
      <select id="mF"><option value="">Tất cả lĩnh vực</option>${fields.map(f => `<option>${esc(f)}</option>`).join('')}</select>
      <button class="btn ghost" id="mXl">⤓ Excel</button></div>
    <div id="mTable"></div>`;
  openModal(x.name, head);
  const cols = [['code', 'Mã', 'l'], ['name', 'Thủ tục', 'l'], ['field', 'Lĩnh vực', 'l'], ['num', 'Đạt', ''], ['den', 'Tổng', ''], ['ratio', 'Tỷ lệ', ''], ['miss', 'Chưa đạt', '']];
  const val = (r, k) => k === 'ratio' ? r.num / r.den : r[k];
  const list = () => {
    const q = norm(st.q).trim();
    return rows.filter(r => (st.tab === 'all' || (st.tab === 'miss' ? r.miss > 0 : r.miss === 0)) && (!st.f || r.field === st.f) && (!q || norm(r.code + ' ' + r.name).includes(q)))
      .sort((a, b) => { const va = val(a, st.sort), vb = val(b, st.sort); return (typeof va === 'string' ? va.localeCompare(vb, 'vi') : va - vb) * st.dir; });
  };
  const draw = () => {
    $$('#mTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    const L = list(); const pages = Math.max(1, Math.ceil(L.length / st.per)); st.page = Math.min(st.page, pages - 1);
    const P = L.slice(st.page * st.per, (st.page + 1) * st.per); const sum = L.reduce((a, r) => [a[0] + r.num, a[1] + r.den], [0, 0]);
    $('#mTable').innerHTML = L.length ? `<div class="scroll" style="max-height:none"><table class="mt"><thead><tr><th>#</th>${cols.map(([k, t, c]) => `<th class="clk ${c}" data-s="${k}">${t}${st.sort === k ? (st.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead><tbody>
      <tr class="sumrow"><td></td><td class="l" colspan="3"><b>Cộng · ${L.length} thủ tục</b></td><td><b>${fmtInt(sum[0])}</b></td><td><b>${fmtInt(sum[1])}</b></td><td><b>${fmt(sum[1] ? sum[0] / sum[1] * 100 : 0, 1)}%</b></td><td><b>${fmtInt(sum[1] - sum[0])}</b></td></tr>
      ${P.map((r, i) => `<tr><td>${st.page * st.per + i + 1}</td><td class="l">${esc(r.code)}</td><td class="l wrapcell">${esc(r.name)}${r.note ? `<div class="tiny muted">${esc(r.note)}</div>` : ''}</td><td class="l wrapcell sm">${esc(r.field)}</td><td>${fmtInt(r.num)}</td><td>${fmtInt(r.den)}</td><td>${fmt(r.num / r.den * 100, 1)}%</td><td class="${r.miss ? 'bad' : 'good'}"><b>${r.miss ? fmtInt(r.miss) : '✓'}</b></td></tr>`).join('')}</tbody></table></div>
      <div class="between small" style="margin-top:10px;flex-wrap:wrap"><span class="muted">Hiển thị ${st.page * st.per + 1}–${st.page * st.per + P.length} / ${L.length} thủ tục</span>
      <span class="row"><select id="mPer">${[25, 50, 100].map(n => `<option ${n === st.per ? 'selected' : ''}>${n}</option>`).join('')}</select><span class="muted">/trang</span>
      <button class="btn ghost sm" data-pg="-1" ${st.page ? '' : 'disabled'}>‹</button><span>Trang ${st.page + 1}/${pages}</span><button class="btn ghost sm" data-pg="1" ${st.page < pages - 1 ? '' : 'disabled'}>›</button></span></div>`
      : emptyBox('Không có thủ tục phù hợp', 'Đổi thẻ lọc, lĩnh vực hoặc ô tìm kiếm.');
  };
  draw();
  const mb = $('#modalBody');
  mb.onclick = e => {
    const t = e.target.closest('[data-tab]'); if (t) { st.tab = t.dataset.tab; st.page = 0; draw(); return; }
    const s = e.target.closest('[data-s]'); if (s) { const k = s.dataset.s; if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = ['code', 'name', 'field'].includes(k) ? 1 : -1; } draw(); return; }
    const pg = e.target.closest('[data-pg]'); if (pg) { st.page += +pg.dataset.pg; draw(); }
  };
  mb.onchange = e => { if (e.target.id === 'mF') { st.f = e.target.value; st.page = 0; draw(); } if (e.target.id === 'mPer') { st.per = +e.target.value; st.page = 0; draw(); } };
  $('#mQ').oninput = e => { st.q = e.target.value; st.page = 0; draw(); };
  $('#mXl').onclick = () => download(`thu-tuc-${x.code}.csv`, csv([['Mã', 'Thủ tục', 'Lĩnh vực', 'Đạt', 'Tổng', 'Tỷ lệ %', 'Chưa đạt'], ...list().map(r => [r.code, r.name, r.field, r.num, r.den, Math.round(r.num / r.den * 1000) / 10, r.miss])]));
}
function bindTthcSearch() {
  const q = $('#tthcQ'); if (!q) return;
  q.oninput = () => { const v = q.value.trim().toLowerCase(); $$('#tthcT tr[data-q]').forEach(tr => tr.hidden = v && !tr.dataset.q.includes(v)); };
}

/* ----- Tổng quan đơn vị (đi sâu) ----- */
V.unit = async () => `<div id="ud">${loading()}</div>`;
V.unit.after = async (args) => {
  let id = args[0]; if (!id || id === 'me') id = S.cfg.unitId;
  const pid = args[1] || S.cfg.provinceId, p = curPeriod(), el = $('#ud');
  const det = unitDetail(p.id, id);
  if (!det || !['COMMUNE', 'PROVINCE'].includes(levelOf(id))) return unitPublic(el, id, pid, p);
  try {
    const level = levelOf(id); const name = S.bochi.unitIndex[id]?.[1] || '';
    setTitle(shortName(name));
    const peers = peerTotals(p.id, level), meB = peers.find(x => x.id === id), n = peers.length;
    const hs = histOf(id); const isYear = p.id.startsWith('year-');
    const days = hs ? hs.days : [];
    if (UI.cmp[id] == null || UI.cmp[id] >= days.length) UI.cmp[id] = Math.max(0, days.length - 2);
    const cmpRow = isYear && days.length > 1 ? days[UI.cmp[id]][1][hs.pos] : null;
    const gi = g => hs ? hs.H.groups.indexOf(g) : -1;
    const ratio = det.max ? det.total / det.max * 100 : 0; const [lb, col] = rating(ratio);
    const on = S.cfg.watch.includes(id);
    const dl = v => v == null ? '' : `<span class="${v > 0.004 ? 'good' : v < -0.004 ? 'bad' : 'muted'}">${sign(v) || '+0'} đ</span>`;
    setTitle(name);
    setSub(`${esc(p.label)} · ${level === 'COMMUNE' ? 'Xã/phường' : 'Sở/ngành'} · ${esc(S.bochi.province?.name || '')}`);
    setActs(`<div class="seg mini tabs"><button class="on">Tổng quan</button><button data-go="#/group/${id}/${det.groups[0].g}">Chi tiết điểm số</button></div><button class="star ${on ? 'on' : ''}" data-watch="${id}" title="Theo dõi">${on ? '★' : '☆'}</button>`);
    el.innerHTML = `<div class="ov">
        <div class="card ovmain"><div class="between"><h2>Điểm tổng hợp 766</h2><span class="tag" style="background:${col}22;color:${col}">${lb}</span></div>
          ${gauge(det.total, det.max)}
          <div class="tiny muted" style="text-align:center">Yếu &lt;50 · Trung bình 50–70 · Khá 70–80 · Tốt 80–90 · Xuất sắc ≥90 (% điểm tối đa)</div>
          <div class="ovstats"><div><div class="tiny muted">Thứ hạng cùng cấp</div><div class="v">${meB?.rank}/${n}</div><div class="tiny muted">Phân vị P${meB ? Math.round((n - meB.rank + 1) / n * 100) : '–'}</div></div>
          <div><div class="tiny muted">So với ngày</div>${isYear && days.length > 1 ? `<select id="cmpSel">${days.slice(0, -1).map((d, i) => `<option value="${i}" ${i === UI.cmp[id] ? 'selected' : ''}>${d[0].split('-').reverse().join('/')}</option>`).reverse().join('')}</select>
            <div class="v" style="font-size:18px">${dl(det.total - cmpRow[0])}</div><div class="tiny muted">Điểm mốc ${fmt(cmpRow[0])} · hạng ${cmpRow[1]}</div>` : `<div class="small muted">${hs ? 'Chỉ có cho kỳ năm' : 'Đồng bộ lại để có lịch sử'}</div>`}</div></div>
          <div class="row wrap noprint" style="margin-top:12px;justify-content:center"><a class="btn sm" href="#/sim/${id}">⚖︎ Mô phỏng</a><a class="btn soft sm" href="#/suggest/${id}">💡︎ Gợi ý</a>${ledgerFor(id) ? `<a class="btn soft sm" href="#/tthc/${id}">☰ Thủ tục</a>` : ''}<a class="btn soft sm" href="#/report/${id}">⎙ Báo cáo</a>
          ${id !== S.cfg.unitId ? `<button class="btn ghost sm" data-setme="${id}" data-pid="${pid}">Đặt làm đơn vị của tôi</button>` : ''}</div></div>
        <div class="gcards">${det.groups.map(g => {
          const cg = cohortGroup(p.id, level, g.g); const gr = cg.find(x => x.id === id)?.rank; const med = median(cg.map(x => x.score));
          const m = gm(g.g); const pct = g.mx ? g.s / g.mx * 100 : 0; const k = gi(g.g);
          return `<div class="card gcard" data-go="#/group/${id}/${g.g}"><div class="between"><span class="small"><b>${esc(m.s)}</b></span><span class="gi" style="background:${m.c}1f;color:${m.c}">${m.i}</span></div>
            <div><span class="gv" style="color:${rating(pct)[1]}">${fmt(g.s)}</span> <span class="muted small">/ ${fmt(g.mx)}</span></div>
            <div class="between tiny"><span>${cmpRow && k >= 0 && cmpRow[2 + k] != null ? dl(g.s - cmpRow[2 + k]) : ''}</span><span class="muted">Hạng ${gr ?? '–'}/${cg.length}</span></div>
            <div class="bar"><i style="width:${pct}%;background:${m.c}"></i></div>
            <div class="between tiny muted"><span>${fmt(pct, 1)}% điểm tối đa</span><span>Trung vị ${fmt(med)}</span></div></div>`;
        }).join('')}</div>
      </div>
      <div class="ov2"><div class="card"><div class="between"><h2>Xu hướng điểm</h2><div class="seg mini">${[[30, '30 ngày'], [0, 'Cả kỳ']].map(([v, l]) => `<button class="${UI.range === v ? 'on' : ''}" data-range="${v}">${l}</button>`).join('')}</div></div>
          <div class="row wrap chips">${[['total', 'Tổng điểm', '#3d5a8c'], ...det.groups.map(g => [g.g, gm(g.g).s, gm(g.g).c])].map(([k, l, c]) => `<button class="chip ${UI.trend === k ? 'on' : ''}" data-trend="${k}" style="--c:${c}">${esc(l)}</button>`).join('')}</div>
          <div id="trend"></div></div>
        <div class="card"><h2>Cơ cấu điểm 766</h2><div class="stack">${det.groups.map(g => `<i title="${esc(gm(g.g).s)}: ${fmt(g.s)} điểm" style="flex:${g.s || 0.01};background:${gm(g.g).c}"></i>`).join('')}</div>
          ${radar(det.groups.map(g => ({ label: gm(g.g).t, r: g.mx ? g.s / g.mx : 0, c: gm(g.g).c })))}
          ${det.groups.map(g => `<div class="between tiny" style="padding:3px 0"><span><i class="lg" style="background:${gm(g.g).c}"></i>${esc(gm(g.g).s)}</span><span>${fmt(g.s)} đ · ${fmt(det.total ? g.s / det.total * 100 : 0, 1)}% tổng</span></div>`).join('')}</div></div>`;
    const drawTrend = () => {
      const box = $('#trend'); if (!box) return;
      if (!hs) { box.innerHTML = '<div class="empty small">Chưa có lịch sử. Hãy đồng bộ lại bochiso766 (bản mới lấy thêm lịch sử điểm theo ngày).</div>'; return; }
      const D = UI.range ? days.slice(-UI.range) : days; const k = UI.trend === 'total' ? 0 : 2 + gi(UI.trend);
      const all = hs.H.days.filter(d => D.some(x => x[0] === d[0]));
      const med = all.map(d => median(d[1].map((r, i) => r && levelOf(hs.H.ids[i]) === level ? r[k] : null)));
      const color = UI.trend === 'total' ? '#3d5a8c' : gm(UI.trend).c;
      box.innerHTML = `<div class="tiny muted" style="margin:4px 0">Kỳ năm ${S.bochi.year || ''} · ${D.length} ngày (${ddmm(D[0][0])}–${ddmm(D[D.length - 1][0])}) · đang hiển thị: <b>${UI.trend === 'total' ? 'Tổng điểm' : esc(gm(UI.trend).s)}</b></div>`
        + lineChart({ labels: D.map(d => d[0]), series: [{ name: shortName(name), color, values: D.map(d => d[1][hs.pos][k]) }, { name: 'Trung vị cùng cấp', color: '#9aa1b4', values: med, thin: true, dash: true }], yLabel: 'điểm' })
        + (UI.trend === 'total' ? `<div class="tiny muted" style="margin-top:10px">Thứ hạng theo ngày (càng cao càng tốt)</div>` + lineChart({ labels: D.map(d => d[0]), series: [{ name: 'Hạng', color: '#df8418', values: D.map(d => d[1][hs.pos][1]) }], h: 150, invert: true, dec: 0, yLabel: 'thứ hạng (1 là cao nhất)' }) : '');
    };
    drawTrend();
    el.onclick = e => {
      const r = e.target.closest('[data-range]'), t = e.target.closest('[data-trend]');
      if (r) { UI.range = +r.dataset.range; $$('[data-range]').forEach(b => b.classList.toggle('on', b === r)); drawTrend(); }
      if (t) { UI.trend = t.dataset.trend; $$('[data-trend]').forEach(b => b.classList.toggle('on', b === t)); drawTrend(); }
    };
    $('#cmpSel') && ($('#cmpSel').onchange = e => { UI.cmp[id] = +e.target.value; V.unit.after(args); });
  } catch (e) { el.innerHTML = errBox(e); }
};

/* ----- Chi tiết nhóm chỉ tiêu ----- */
V.group = async () => `<div id="gd">${loading()}</div>`;
V.group.after = async (args) => {
  const [id, g] = args; const p = curPeriod(), el = $('#gd');
  const det = unitDetail(p.id, id); if (!det) { el.innerHTML = S.bochi ? bochiPeriodNote(p.id) || '<div class="card">Không có dữ liệu.</div>' : needBochi(); return; }
  const grp = det.groups.find(x => x.g === g) || det.groups[0]; const level = levelOf(id); const m = gm(grp.g);
  const name = S.bochi.unitIndex[id]?.[1] || ''; setTitle(name); setSub(`${esc(p.label)} · chi tiết nhóm <b>${esc(m.s)}</b>`);
  setActs(`<div class="seg mini tabs"><button data-go="#/unit/${id}">Tổng quan</button><button class="on">Chi tiết điểm số</button></div>`);
  const cg = cohortGroup(p.id, level, grp.g); const meG = cg.find(x => x.id === id); const led = ledgerFor(id);
  const LD = leadersFor(p.id, level);
  const leadCell = x => {
    const L = x.app && LD?.metrics[x.code]; if (!L) return '<td class="l muted">–</td>';
    if (L.id === id) return `<td class="l"><span class="tag" style="background:#e3f5e9;color:#18794e">★ Đang dẫn đầu</span>${L.tied > 1 ? `<div class="tiny muted">cùng ${L.tied - 1} đơn vị khác</div>` : ''}</td>`;
    const gap = (x.s ?? 0) - L.s;
    return `<td class="l"><button class="leadlink" data-lead="${x.code}" title="So sánh từng thủ tục với đơn vị đứng đầu">${esc(shortName(S.bochi.unitIndex[L.id]?.[1] || ''))}</button><div class="tiny muted">${L.den != null ? fmtInt(L.num) + '/' + fmtInt(L.den) + ' · ' : ''}${L.ratio != null ? fmt(L.ratio) + '% · ' : ''}${fmt(L.s)}đ ${gap < -0.004 ? `<span class="bad">(bạn ${sign(gap)})</span>` : ''}</div>${hasDetail(L.id) ? '' : '<div class="tiny warn">chưa có chi tiết</div>'}</td>`;
  };
  const hs = histOf(id);
  el.innerHTML = `<div class="strip">${[['total', 'Tổng', det.total, det.max, '#3d5a8c'], ...det.groups.map(x => [x.g, gm(x.g).s.split(',')[0], x.s, x.mx, gm(x.g).c])].map(([k, l, v, mx, c]) => `<a class="pill ${k === grp.g ? 'on' : ''}" href="${k === 'total' ? `#/unit/${id}` : `#/group/${id}/${k}`}" style="--c:${c}"><span class="tiny">${esc(l)}</span><b>${fmt(v)}</b><span class="tiny muted">/${fmt(mx)}</span></a>`).join('')}</div>
    <div class="card"><div class="between"><div><div class="tiny muted">CHI TIẾT NHÓM CHỈ TIÊU</div><b style="font-size:18px">${esc(m.s)}</b><div class="small muted">${esc(name)} · ${esc(p.label)}</div></div>
      <div style="text-align:right"><div class="big" style="color:${m.c}">${fmt(grp.s)} <span class="muted small">/ ${fmt(grp.mx)}</span></div><div class="small muted">Hạng ${meG?.rank ?? '–'}/${cg.length}</div></div></div>
      <div class="seg mini" style="margin-top:10px;max-width:360px">${[['now', 'Chi tiết hiện tại'], ['hist', 'Biến động theo ngày']].map(([k, l]) => `<button class="${UI.gtab === k ? 'on' : ''}" data-gtab="${k}">${l}</button>`).join('')}</div></div>
    <div class="gwrap"><div id="gmain"></div>
      <div class="card sidepanel"><div class="between"><h2>So với đơn vị cùng cấp</h2><button class="btn ghost sm" id="gX">⤓ Excel</button></div><div class="tiny muted" style="margin-bottom:6px">${level === 'COMMUNE' ? 'Xã, phường' : 'Sở, ngành'} · xếp theo điểm nhóm</div>
        <div class="scroll" id="gpeers" style="max-height:520px"><table><tr><th>#</th><th class="l">Đơn vị</th><th>Điểm</th></tr>${cg.map(x => `<tr ${x.id === id ? 'class="meRow" id="meRow"' : ''} data-go="#/group/${x.id}/${grp.g}" style="cursor:pointer"><td>${x.rank}</td><td class="l">${esc(shortName(x.name))}</td><td><b>${fmt(x.score)}</b></td></tr>`).join('')}</table></div></div></div>`;
  const drawMain = () => {
    const box = $('#gmain');
    if (UI.gtab === 'hist') {
      if (!hs) { box.innerHTML = '<div class="card empty">Chưa có lịch sử — hãy đồng bộ lại bochiso766.</div>'; return; }
      const k = 2 + hs.H.groups.indexOf(grp.g); const D = hs.days;
      const med = D.map(d => median(d[1].map((r, i) => r && levelOf(hs.H.ids[i]) === level ? r[k] : null)));
      const grank = d => { const mine = d[1][hs.pos][k]; return 1 + d[1].filter((r, i) => r && levelOf(hs.H.ids[i]) === level && r[k] > mine + 1e-9).length; };
      box.innerHTML = `<div class="card"><h2>Điểm nhóm theo ngày</h2>${lineChart({ labels: D.map(d => d[0]), series: [{ name: shortName(name), color: m.c, values: D.map(d => d[1][hs.pos][k]) }, { name: 'Trung vị cùng cấp', color: '#9aa1b4', values: med, thin: true, dash: true }], yLabel: 'điểm' })}</div>
        <div class="card scroll"><table><tr><th class="l">Ngày</th><th>Điểm nhóm</th><th>Thay đổi</th><th>Hạng nhóm</th><th>Tổng điểm</th></tr>${D.slice().reverse().map((d, i, A) => { const v = d[1][hs.pos][k], pv = A[i + 1]?.[1][hs.pos][k]; const dv = pv == null ? null : v - pv; return `<tr><td class="l">${d[0].split('-').reverse().join('/')}</td><td>${fmt(v)}</td><td class="${dv > 0.004 ? 'good' : dv < -0.004 ? 'bad' : 'muted'}">${dv == null ? '' : sign(dv) || '0'}</td><td>${grank(d)}</td><td>${fmt(d[1][hs.pos][0])}</td></tr>`; }).join('')}</table></div>`;
      return;
    }
    box.innerHTML = `<div class="card"><div class="between"><h2>Kết quả các chỉ tiêu thành phần</h2><div class="row"><a class="btn soft sm" href="#/sim/${id}">Giả lập</a><button class="btn ghost sm" id="mX">⤓ Excel</button></div></div>
      <div class="tiny muted" style="margin-bottom:6px">${led ? 'Bấm vào <span class="numlink">con số</span> (số lượng đạt, tổng số, chưa đạt) để mở bảng thủ tục liên quan.' : S.bochi.ledger ? 'Bảng thủ tục chỉ có cho đơn vị của bạn (đơn vị đã chọn khi đồng bộ).' : 'Đồng bộ lại bochiso766 để bấm vào con số và xem bảng thủ tục.'}</div>
      <div class="scroll"><table><tr><th class="l">Chỉ tiêu</th><th>Số lượng đạt</th><th>Tổng số</th><th>Tỷ lệ</th><th>Điểm</th><th>Tối đa</th><th>Chưa đạt</th><th class="l">Đơn vị đứng đầu <span class="muted">(bấm để so sánh)</span></th></tr>
      ${grp.metrics.map(x => { const can = LEDGER[x.code] && x.app && x.den != null; const miss = x.app && x.s != null ? x.mx - x.s : null;
        const nl = (v, mode, txt) => v == null ? '–' : can ? `<button class="numlink" data-mx="${x.code}" data-mode="${mode}" title="Xem thủ tục liên quan">${txt}</button>` : txt;
        return `<tr><td class="l wrapcell">${esc(x.name)}${x.target < 1 ? `<div class="tiny muted">Ngưỡng đủ điểm ${Math.round(x.target * 100)}%</div>` : ''}${!x.app ? '<div class="tiny muted">Không áp dụng cho cấp này</div>' : ''}</td>
        <td>${nl(x.num, 'num', fmtInt(x.num))}</td><td>${nl(x.den, 'den', fmtInt(x.den))}</td><td>${x.ratio != null ? fmt(x.ratio) + '%' : '–'}</td><td class="good">${x.s != null ? fmt(x.s) : '–'}</td><td>${fmt(x.mx)}</td><td class="${miss > 0.004 ? 'bad' : ''}"><b>${miss != null && x.den != null && x.num != null ? nl(miss, 'miss', fmt(miss)) : miss != null ? fmt(miss) : '–'}</b>${miss > 0.004 && x.den ? `<div class="tiny muted">${fmtInt(x.den - x.num)} chưa đạt</div>` : ''}</td>${leadCell(x)}</tr>`; }).join('')}
      <tr style="background:var(--pri-2)"><td class="l"><b>Cộng nhóm</b></td><td></td><td></td><td></td><td><b>${fmt(grp.s)}</b></td><td><b>${fmt(grp.mx)}</b></td><td><b>${fmt(grp.mx - grp.s)}</b></td><td class="l">${LD?.groups[grp.g] ? `<span class="small">${esc(shortName(S.bochi.unitIndex[LD.groups[grp.g].id]?.[1] || ''))}</span> <b>${fmt(LD.groups[grp.g].score)}</b>` : ''}</td></tr></table></div></div><div id="tthcBox"></div>`;
    $('#mX').onclick = () => download(`chi-tieu-${grp.g}-${shortName(name).replace(/\s+/g, '-')}.csv`, csv([['Chỉ tiêu', 'Số lượng đạt', 'Tổng số', 'Tỷ lệ %', 'Điểm', 'Tối đa', 'Chưa đạt'], ...grp.metrics.map(x => [x.name, x.num, x.den, x.ratio, x.s, x.mx, x.app && x.s != null ? Math.round((x.mx - x.s) * 100) / 100 : ''])]));
  };
  drawMain();
  const me = $('#meRow'); if (me) me.scrollIntoView({ block: 'center' }); window.scrollTo(0, 0);
  $('#gX').onclick = () => download(`xep-hang-${grp.g}-${p.id}.csv`, csv([['Hạng', 'Đơn vị', 'Điểm nhóm', 'Tối đa'], ...cg.map(x => [x.rank, x.name, x.score, x.mx])]));
  el.onclick = e => {
    const t = e.target.closest('[data-gtab]'); if (t) { UI.gtab = t.dataset.gtab; $$('[data-gtab]').forEach(b => b.classList.toggle('on', b === t)); drawMain(); return; }
    if (e.target.closest('[data-close-tthc]')) { $('#tthcBox').innerHTML = ''; return; }
    const nb = e.target.closest('[data-mx]');
    if (nb) { const x = grp.metrics.find(y => y.code === nb.dataset.mx); openTthcModal(x, id, nb.dataset.mode); return; }
    const lb = e.target.closest('[data-lead]');
    if (lb) { const x = grp.metrics.find(y => y.code === lb.dataset.lead); openCompareModal(x, id, LD.metrics[x.code].id); }
  };
};

/* ----- Phân tích theo thủ tục ----- */
V.tthc = async () => `<div id="tt">${loading()}</div>`;
V.tthc.after = async (args) => {
  const id = args[0] || S.cfg.unitId, el = $('#tt'); const led = ledgerFor(id);
  if (!S.bochi) { el.innerHTML = needBochi(); return; }
  if (!led) { el.innerHTML = `<div class="card">Chưa có số liệu theo thủ tục cho đơn vị này. Số liệu này chỉ lấy cho <b>đơn vị của bạn</b> khi đồng bộ bochiso766 (đồng bộ lại nếu bạn vừa đổi đơn vị).</div>`; return; }
  const P = (m, k) => m[k] && m[k][1] ? m[k][0] / m[k][1] * 100 : null;
  const rows = led.rows.map(([code, name, field, m, oc]) => ({ code, name, field, rec: m.received?.[0] || m.onTime?.[1] || 0, ontime: P(m, 'onTime'), online: oc?.DOSSIER_ONLINE_CHANNEL?.[1] ? oc.DOSSIER_ONLINE_CHANNEL[0] / oc.DOSSIER_ONLINE_CHANNEL[1] * 100 : null, elec: P(m, 'electronic'), reused: P(m, 'reused'), shared: P(m, 'shared'), pay: m.financial?.[0] ? (m.paid?.[0] || 0) / m.financial[0] * 100 : null, fee: m.financial?.[0] || 0 }));
  const cols = [['rec', 'Hồ sơ'], ['ontime', 'Đúng hạn'], ['online', 'Nộp trực tuyến'], ['elec', 'KQ điện tử'], ['reused', 'Tái sử dụng'], ['shared', 'Kho cá nhân'], ['pay', 'TT trực tuyến']];
  let sort = 'rec', dir = -1;
  const fields = [...new Set(rows.map(r => r.field))].sort((a, b) => a.localeCompare(b, 'vi'));
  const sumP = k => led.rows.reduce((a, r) => [a[0] + (r[3][k]?.[0] || 0), a[1] + (r[3][k]?.[1] || 0)], [0, 0]);
  const [ot, otd] = sumP('onTime'), [pd] = sumP('paid'), [fin] = sumP('financial');
  const recv = rows.reduce((a, r) => a + r.rec, 0);
  el.innerHTML = kpis([
    { l: 'Số thủ tục có hồ sơ', v: fmtInt(rows.length), s: `${new Set(rows.map(r => r.field)).size} lĩnh vực` },
    { l: 'Tổng hồ sơ', v: fmtInt(recv), s: 'kỳ năm' },
    { l: 'Đúng hạn', v: otd ? fmt(ot / otd * 100, 1) + '%' : '–', s: `${fmtInt(ot)}/${fmtInt(otd)} hồ sơ` },
    { l: 'Thanh toán trực tuyến', v: fin ? fmt(pd / fin * 100, 1) + '%' : '–', s: `${fmtInt(pd)}/${fmtInt(fin)} hồ sơ có phí` },
  ]) + `<div class="card"><b>${esc(S.bochi.unitIndex[id]?.[1] || '')}</b><div class="small muted">${rows.length} thủ tục có hồ sơ · số liệu ngày ${esc((led.date || '').split('-').reverse().join('/'))} · kỳ năm</div>
    <div class="row wrap" style="margin-top:8px"><input id="tq" class="grow" placeholder="🔍 Mã hoặc tên thủ tục"><select id="tf"><option value="">Tất cả lĩnh vực</option>${fields.map(f => `<option>${esc(f)}</option>`).join('')}</select><button class="btn ghost sm" id="tX">⤓ Excel</button></div></div>
    <div class="card scroll" id="tbox"></div><div class="tiny muted">Bấm tiêu đề cột để sắp xếp. Ô đỏ: dưới 80%.</div>`;
  const pc = v => v == null ? '<td class="muted">–</td>' : `<td class="${v < 80 ? 'bad' : ''}">${fmt(v, 1)}%</td>`;
  const draw = () => {
    const q = $('#tq').value.trim().toLowerCase(), f = $('#tf').value;
    const L = rows.filter(r => (!q || (r.code + ' ' + r.name).toLowerCase().includes(q)) && (!f || r.field === f)).sort((a, b) => ((a[sort] ?? -1) - (b[sort] ?? -1)) * dir);
    $('#tbox').innerHTML = `<table><tr><th>#</th><th class="l">Mã</th><th class="l">Thủ tục</th><th class="l">Lĩnh vực</th>${cols.map(([k, l]) => `<th class="clk" data-sort="${k}">${l}${sort === k ? (dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr>
      ${L.map((r, i) => `<tr><td>${i + 1}</td><td class="l">${esc(r.code)}</td><td class="l wrapcell">${esc(r.name)}</td><td class="l">${esc(r.field)}</td><td>${fmtInt(r.rec)}</td>${pc(r.ontime)}${pc(r.online)}${pc(r.elec)}${pc(r.reused)}${pc(r.shared)}${pc(r.pay)}</tr>`).join('')}</table>`;
  };
  $('#tq').oninput = draw; $('#tf').onchange = draw;
  $('#tbox').onclick = e => { const h = e.target.closest('[data-sort]'); if (!h) return; if (sort === h.dataset.sort) dir = -dir; else { sort = h.dataset.sort; dir = -1; } draw(); };
  $('#tX').onclick = () => download(`thu-tuc-${p_id()}.csv`, csv([['Mã', 'Thủ tục', 'Lĩnh vực', ...cols.map(c => c[1] + (c[0] === 'rec' ? '' : ' %'))], ...rows.map(r => [r.code, r.name, r.field, ...cols.map(c => r[c[0]] == null ? '' : Math.round(r[c[0]] * 10) / 10)])]));
  draw();
};
const p_id = () => curPeriod().id;

/* ----- Chi tiết đơn vị (chỉ có số liệu công khai) ----- */
async function unitPublic(el, id, pid, p) {
  try {
    let me = null, peers = [], scope;
    const P = await getProvinces(p);
    me = P.list.find(x => x.id === id);
    if (me) { peers = P.list; scope = 'P'; }
    else { const U = await getUnits(pid, p); me = U.all.find(x => x.id === id); peers = me ? U[me.kind === 'COMMUNE' ? 'commune' : 'agency'] : []; scope = pid; }
    const name = me?.name || S.bochi?.unitIndex?.[id]?.[1] || 'Đơn vị';
    setTitle(shortName(name));
    const prev = await prevMap(p.id, scope);
    const det = unitDetail(p.id, id);
    const on = S.cfg.watch.includes(id);
    el.innerHTML = `<div class="card"><div class="between"><div><b style="font-size:17px">${esc(name)}</b><div class="tiny muted">${esc(p.label)}</div></div>
        <button class="star ${on ? 'on' : ''}" data-watch="${id}">${on ? '★' : '☆'}</button></div>
      ${me ? `<div class="row" style="gap:36px;margin-top:10px"><div><div class="tiny muted">Tổng điểm</div><span class="big pri">${fmt(me.score)}</span></div><div><div class="tiny muted">Xếp hạng</div><span class="big">${me.rank}</span> <span class="muted">/ ${peers.length}</span></div></div>
      <div class="small" style="margin-top:6px">So với hôm trước: ${deltaTxt(me, prev?.[id])}</div>` : '<div class="small muted">Không có trong danh sách công khai kỳ này.</div>'}
      <div class="row wrap noprint" style="margin-top:12px"><a class="btn sm" href="#/sim/${id}">⚖︎ Mô phỏng</a><a class="btn soft sm" href="#/suggest/${id}">💡︎ Gợi ý</a><a class="btn soft sm" href="#/report/${id}">⎙ Báo cáo</a>
      ${id !== S.cfg.unitId ? `<button class="btn ghost sm" data-setme="${id}" data-pid="${pid}">Đặt làm đơn vị của tôi</button>` : ''}</div></div>
      ${det ? det.groups.map(g => `<div class="card"><div class="between"><h2>${esc(g.label)}</h2><b>${fmt(g.s)} / ${fmt(g.mx)}</b></div><div class="bar"><i class="${g.s >= g.mx - 0.001 ? 'full' : ''}" style="width:${g.mx ? g.s / g.mx * 100 : 0}%"></i></div>
        ${g.metrics.map(m => `<div class="metric"><div class="between"><span class="small">${esc(m.name)}</span><b class="small ${m.app && m.mx - (m.s ?? 0) > 0.004 ? 'bad' : ''}">${m.app ? `${fmt(m.s)} / ${fmt(m.mx)}` : 'Không áp dụng'}</b></div>
          ${m.den ? `<div class="tiny muted">${fmtInt(m.num)}/${fmtInt(m.den)} = ${fmt(m.ratio)}%${m.target < 1 ? ` · ngưỡng đủ điểm ${Math.round(m.target * 100)}%` : ''}</div>` : ''}</div>`).join('')}</div>`).join('')
        : (S.bochi ? bochiPeriodNote(p.id) || '<div class="card small muted">Dữ liệu bochiso766 không có đơn vị này (chỉ có các đơn vị thuộc tỉnh của tài khoản).</div>' : needBochi())}
      ${me?.groups ? `<div class="card"><h2>Điểm theo nhóm</h2>${G5.map(g => barRow(g.l, me.groups[g.k].v, me.groups[g.k].m)).join('')}</div>` : ''}`;
  } catch (e) { el.innerHTML = errBox(e); }
};

/* ----- Công cụ ----- */
V.tools = () => {
  const T = (h, i, t, d, pro) => `<a class="tool" href="${h}"><div class="ti">${i}</div><b>${t} ${pro ? '<span class="tag pro">bochiso766</span>' : ''}</b><span class="small muted">${d}</span></a>`;
  return `<h3 class="muted small">PHÂN TÍCH</h3><div class="tools">
    ${T('#/unit/me', '◔', 'Tổng quan đơn vị', 'Đồng hồ điểm, 6 nhóm, xu hướng; bấm để đi sâu', 1)}
    ${T('#/tthc', '☰', 'Phân tích theo thủ tục', 'Thủ tục nào làm mất điểm của đơn vị', 1)}
    ${T('#/sim', '⚖︎', 'Mô phỏng kịch bản', 'Điểm, hạng dự kiến khi thêm hồ sơ', 1)}
    ${T('#/suggest', '💡︎', 'Gợi ý cải thiện', 'Chỉ tiêu mất điểm, cần thêm bao nhiêu hồ sơ', 1)}</div>
    <h3 class="muted small">SO SÁNH</h3><div class="tools">
    ${T('#/compare', '⇄', 'So sánh đơn vị', '2–10 đơn vị, từng nhóm chỉ số', 0)}
    ${T('#/heatmap', '▦', 'Bảng màu nhóm chỉ số', 'Cả tỉnh trên một bảng', 1)}
    ${T('#/provreport', '▤', 'Báo cáo hạng các tỉnh', 'Hạng theo tháng; xuất Excel', 0)}</div>
    <h3 class="muted small">BÁO CÁO, THÔNG BÁO</h3><div class="tools">
    ${T('#/goals', '◎', 'Mục tiêu, việc cần làm', 'Đặt mục tiêu kỳ, việc từ gợi ý, nhắc nhở', 0)}
    ${T('#/changes', '☷', 'Bảng biến động', 'Điểm, hạng theo ngày; xuất Excel', 0)}
    ${T('#/report', '⎙', 'Báo cáo đơn vị', 'In/lưu PDF cho cuộc họp, xuất Excel', 0)}
    ${T('#/inbox', '🔔︎', 'Thông báo', 'Đổi hạng, đổi điểm của đơn vị theo dõi', 0)}
    ${T('#/sync', '⟳', 'Đồng bộ bochiso766', 'Đăng nhập Gmail, lấy chi tiết chỉ tiêu', 0)}</div>
    <p class="small muted">Số liệu đã tải vẫn xem được khi mất mạng. <a href="#/intro">Xem lại giới thiệu</a></p>`;
};

/* ----- Mô phỏng ----- */
V.sim = async () => `<div id="sim">${loading()}</div>`;
V.sim.after = async (args) => {
  const id = args[0] || S.cfg.unitId, p = curPeriod(), el = $('#sim');
  if (!S.bochi) { el.innerHTML = needBochi(); return; }
  const det = unitDetail(p.id, id);
  if (!det) { el.innerHTML = bochiPeriodNote(p.id) || `<div class="card">Không có dữ liệu chi tiết cho đơn vị này. <a href="#/rank">Chọn đơn vị khác</a></div>`; return; }
  const level = levelOf(id), peers = peerTotals(p.id, level), me = peers.find(x => x.id === id);
  const ms = det.groups.flatMap(g => g.metrics).filter(simulable).sort((a, b) => (b.mx - b.s) - (a.mx - a.s));
  const plan = {};
  setSub(`${esc(S.bochi.unitIndex[id]?.[1] || '')} · ${esc(p.label)} · dữ liệu bochiso766 lúc ${new Date(S.bochi.at).toLocaleString('vi-VN')}`);
  el.innerHTML = `<div class="kpis">
      <div class="kpi"><div class="kl">Hiện tại</div><div class="kv">${fmt(det.total)} <small>/ ${fmt(det.max)}</small></div><div class="ks">Hạng ${me?.rank}/${peers.length}</div></div>
      <div class="kpi pri"><div class="kl">Dự kiến</div><div class="kv" id="simS">${fmt(det.total)}</div><div class="ks" id="simR">Hạng ${me?.rank}/${peers.length}</div></div>
      <div class="kpi"><div class="kl">Điểm thay đổi</div><div class="kv" id="simD">0</div><div class="ks" id="simRk">Hạng giữ nguyên</div></div>
      <div class="kpi"><div class="kl">Hồ sơ cần thêm</div><div class="kv" id="simN">0</div><div class="ks">tổng các chỉ tiêu</div></div></div>
    <div class="card"><h2>Tìm cách nhanh nhất</h2>
      <div class="row wrap">${me?.rank > 1 ? `<button class="btn" id="autoUp">↗ Tự động: lên hạng ${peers.filter(x => x.score > det.total).sort((a, b) => a.score - b.score)[0].rank}</button><select id="autoRank" aria-label="Chọn hạng muốn đạt"><option value="">Lên hạng khác…</option>${peers.filter(x => x.score > det.total).map(x => x.rank).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => b - a).map(r => `<option value="${r}">Lên hạng ${r}</option>`).join('')}</select>` : '<span class="tag">Đang dẫn đầu</span>'}
      <button class="btn ghost" id="autoScore">⚑ Đạt mức điểm…</button><button class="btn ghost" id="simReset">↺ Đặt lại</button></div>
      <div class="tiny muted" style="margin-top:8px">Ước tính theo công thức điểm của Cổng DVCQG: điểm chỉ tiêu = min(1, tỷ lệ ÷ ngưỡng) × điểm tối đa; hạng dự kiến giả định các đơn vị khác giữ nguyên điểm.</div></div>
    <div class="card"><h2>Số hồ sơ thêm theo chỉ tiêu</h2>${ms.length ? ms.map(m => `<div class="sim-row"><div><div class="between"><b class="small">${esc(m.name)}</b><span class="tag" style="color:var(--bad)">mất ${fmt(m.mx - m.s)}</span></div>
      <div class="tiny muted">Hiện ${fmtInt(m.num)}/${fmtInt(m.den)}${m.target < 1 ? ` (đạt ${Math.round(m.target * 100)}% là đủ điểm)` : ''} · <span data-gain="${m.code}"></span></div>
      <input type="range" min="0" max="${needToFull(m)}" value="0" data-r="${m.code}" aria-label="Số hồ sơ thêm: ${esc(m.name)}"></div><input type="number" inputmode="numeric" min="0" max="${needToFull(m)}" value="0" data-n="${m.code}" aria-label="Nhập số hồ sơ thêm"></div>`).join('') : emptyBox('Không còn dư địa', 'Đơn vị đã đạt tối đa ở mọi chỉ tiêu tính theo hồ sơ.')}</div>`;
  const update = () => {
    const s = simulate(det, plan), r = rankWith(peers, id, s), dr = (me?.rank || r) - r;
    $('#simS').textContent = fmt(s); $('#simR').textContent = `Hạng ${r}/${peers.length}`;
    $('#simD').innerHTML = arrow(s - det.total); $('#simRk').innerHTML = dr > 0 ? `<span class="good">▲ lên ${dr} hạng</span>` : dr < 0 ? `<span class="bad">▼ xuống ${-dr} hạng</span>` : 'Hạng giữ nguyên';
    $('#simN').textContent = fmtInt(Object.values(plan).reduce((a, x) => a + (x || 0), 0));
    for (const m of ms) { const x = plan[m.code] || 0; $(`[data-gain="${m.code}"]`).textContent = x ? `+${fmtInt(x)} hồ sơ → ${sign(metricScore(m, x) - m.s)} điểm` : `mỗi hồ sơ ${sign(perDossier(m), 4)} điểm`; $(`[data-r="${m.code}"]`).value = x; $(`[data-n="${m.code}"]`).value = x; }
  };
  const setPlan = pl => { for (const k in plan) delete plan[k]; Object.assign(plan, pl); update(); };
  el.addEventListener('input', e => { const c = e.target.dataset.r || e.target.dataset.n; if (!c) return; const m = ms.find(x => x.code === c); plan[c] = Math.max(0, Math.min(needToFull(m), parseInt(e.target.value) || 0)); update(); });
  const auto = rank => { const t = peers.find(x => x.rank === rank); if (!t) return; const pl = planFor(det, t.score - det.total + 0.0001); if (!pl.ok) toast('Không đủ dư địa ở các chỉ tiêu tính theo hồ sơ để đạt hạng này'); setPlan(pl.plan); };
  $('#autoUp') && ($('#autoUp').onclick = () => auto(peers.filter(x => x.score > det.total).sort((a, b) => a.score - b.score)[0].rank));
  $('#autoRank') && ($('#autoRank').onchange = e => auto(+e.target.value));
  $('#autoScore').onclick = () => { const v = parseFloat(String(prompt('Mức điểm muốn đạt:', fmt(det.total + 1)) || '').replace(',', '.')); if (!v) return; const pl = planFor(det, v - det.total); if (!pl.ok) toast('Không đủ dư địa để đạt mức này'); setPlan(pl.plan); };
  $('#simReset').onclick = () => setPlan({});
  update();
};

/* ----- Gợi ý ----- */
V.suggest = async () => `<div id="sg">${loading()}</div>`;
V.suggest.after = async (args) => {
  const id = args[0] || S.cfg.unitId, p = curPeriod(), el = $('#sg');
  if (!S.bochi) { el.innerHTML = needBochi(); return; }
  const det = unitDetail(p.id, id);
  if (!det) { el.innerHTML = bochiPeriodNote(p.id) || '<div class="card">Không có dữ liệu chi tiết cho đơn vị này.</div>'; return; }
  const sg = suggestions(det); const totalLost = sg.reduce((a, m) => a + m.lost, 0);
  const gOf = name => det.groups.find(g => g.label === name)?.g;
  const easy = sg.filter(m => m.gain).sort((a, b) => b.gain - a.gain)[0];
  setSub(`${esc(S.bochi.unitIndex[id]?.[1] || '')} · ${esc(p.label)} · xếp theo mức tác động (số điểm đang mất)`);
  const imp = l => l >= 2 ? ['hi', 'Tác động cao'] : l >= 0.5 ? ['md', 'Tác động vừa'] : ['lo', 'Tác động thấp'];
  el.innerHTML = kpis([
      { l: 'Điểm hiện tại', v: `${fmt(det.total)} <small>/ ${fmt(det.max)}</small>`, s: esc(p.label) },
      { l: 'Đang mất', v: `<span class="bad">${fmt(totalLost)}</span> <small>điểm</small>`, s: `ở ${sg.length} chỉ tiêu`, tone: '' },
      { l: 'Tác động cao', v: fmtInt(sg.filter(m => m.lost >= 2).length), s: 'chỉ tiêu mất ≥ 2 điểm' },
      easy ? { l: 'Dễ tăng điểm nhất', v: `${sign(easy.gain, 3)} <small>/hồ sơ</small>`, s: esc(easy.name) } : null,
    ])
    + (sg.length ? `<div class="sugs">${sg.map((m, i) => { const [ic, il] = imp(m.lost); const g = gOf(m.group); return `<article class="sug" style="--c:${gm(g).c}">
      <div class="hd"><div><span class="tag" style="background:${gm(g).c}1f;color:${gm(g).c}">${esc(gm(g).t || m.group)}</span> <span class="imp ${ic}">${il}</span></div><span class="lost">−${fmt(m.lost)}</span></div>
      <b>${i + 1}. ${esc(m.name)}</b>
      ${m.den ? `<div class="small">Hiện <b>${fmtInt(m.num)}/${fmtInt(m.den)}</b>${m.target < 1 ? ` · đạt ${Math.round(m.target * 100)}% là đủ điểm` : ''}</div>
        <div class="bar"><i style="width:${Math.min(100, m.num / m.den / m.target * 100)}%;background:${gm(g).c}"></i></div>
        <div class="small">Cần thêm <b>${fmtInt(m.need)}</b> hồ sơ/thủ tục để đạt đủ ${fmt(m.mx)} điểm · mỗi hồ sơ <b class="good">${sign(m.gain, 4)}</b> điểm</div>` : '<div class="small muted">Chỉ tiêu không tính theo số hồ sơ.</div>'}
      <div class="row wrap noprint" style="margin-top:auto"><button class="btn ghost sm" data-addtodo="${esc(m.name)}${m.need ? ` — thêm ${fmtInt(m.need)} hồ sơ` : ''}">+ Việc cần làm</button>${m.den ? `<a class="btn soft sm" href="#/sim/${id}">⚖︎ Mô phỏng</a>` : ''}${g ? `<a class="btn soft sm" href="#/group/${id}/${g}">Chi tiết ›</a>` : ''}</div></article>`; }).join('')}</div>`
      : emptyBox('Không mất điểm chỉ tiêu nào 🎉', 'Đơn vị đang đạt tối đa ở mọi chỉ tiêu có dữ liệu.'));
};

/* ================= BÁO CÁO NHANH ================= */
const HINTS = {
  ONLINE_SERVICE_HAS_DOSSIER: 'Rà các dịch vụ công chưa có hồ sơ; hướng dẫn người dân nộp trực tuyến.',
  SYNCED_WITH_DVCQG_PERSONAL_STORAGE: 'Đồng bộ kết quả số hoá lên kho dữ liệu cá nhân trên Cổng DVCQG.',
  FORMALITY_FEE_DOSSIER: 'Cập nhật đúng danh mục TTHC có phí, lệ phí trên Cổng.',
  FORMALITY_ONLINE_PAYMENT: 'Hướng dẫn thanh toán trực tuyến cho các TTHC có phí, lệ phí còn chưa có giao dịch.',
  DOSSIER_ONLINE_PAYMENT: 'Ưu tiên thu phí, lệ phí qua thanh toán trực tuyến tại bộ phận một cửa.',
  REUSED_DIGITIZED_DATA: 'Khai thác lại giấy tờ đã số hoá thay vì yêu cầu người dân nộp lại.',
  ON_TIME_AHEAD_OF_SCHEDULE: 'Theo dõi hồ sơ sắp đến hạn; xử lý dứt điểm hồ sơ quá hạn.',
  ORIGINAL_RESULT_AVAILABLE: 'Cấp kết quả giải quyết điện tử cho các hồ sơ đã giải quyết.',
  SO_HOA_GIAY_TO_GIAI_QUYET: 'Số hoá đầy đủ thành phần hồ sơ ngay khi tiếp nhận.',
  CITIZEN_DATA_CONNECTED_FORMALITY: 'Triển khai kết nối dữ liệu dân cư cho các TTHC còn thiếu.',
  CITIZEN_DATA_CONNECTED_DOSSIER: 'Khai thác dữ liệu dân cư khi tiếp nhận hồ sơ.',
  DOSSIER_ONLINE_CHANNEL: 'Hướng dẫn, hỗ trợ người dân nộp hồ sơ trực tuyến tại bộ phận một cửa.',
  DOSSIER_SYNC: 'Kiểm tra việc đồng bộ hồ sơ lên Cổng DVCQG.',
};
const MSHORT = { ON_TIME_AHEAD_OF_SCHEDULE: 'đúng hạn', ORIGINAL_RESULT_AVAILABLE: 'kết quả điện tử', SO_HOA_GIAY_TO_GIAI_QUYET: 'số hoá hồ sơ', REUSED_DIGITIZED_DATA: 'tái sử dụng dữ liệu', SYNCED_WITH_DVCQG_PERSONAL_STORAGE: 'kho dữ liệu cá nhân', CITIZEN_DATA_CONNECTED_DOSSIER: 'dữ liệu dân cư', DOSSIER_ONLINE_PAYMENT: 'thanh toán trực tuyến', DOSSIER_ONLINE_CHANNEL: 'nộp trực tuyến', FORMALITY_ONLINE_PAYMENT: 'thanh toán trực tuyến' };
/* điểm mất theo từng thủ tục (ước tính): chia phần điểm mất của mỗi chỉ tiêu cho các thủ tục theo số hồ sơ chưa đạt */
function tthcLoss(det, led) {
  const loss = {};
  for (const g of det.groups) for (const m of g.metrics) {
    const key = LEDGER[m.code]; if (!key || !m.app || m.den == null || m.mx - m.s < 0.005) continue;
    if (key === 'oc:ONLINE_SERVICE_HAS_DOSSIER' || m.code === 'FORMALITY_FEE_DOSSIER') continue; // tính theo danh mục, không gán được cho thủ tục
    const rows = (ledgerRows(led, m.code) || []).filter(r => r.miss > 0); if (!rows.length) continue;
    const per = key === 'tthc-paid' ? m.mx / (m.den * m.target) : perDossier(m);
    const raw = rows.map(r => r.miss * per); const S = raw.reduce((a, b) => a + b, 0); const k = S > m.mx - m.s ? (m.mx - m.s) / S : 1;
    rows.forEach((r, i) => { const L = loss[r.code] || (loss[r.code] = { code: r.code, name: r.name, field: r.field, pts: 0, why: [] }); L.pts += raw[i] * k; L.why.push(key === 'tthc-paid' ? 'chưa có giao dịch thanh toán trực tuyến' : `${fmtInt(r.miss)} hồ sơ mất điểm ${MSHORT[m.code] || m.name}`); });
  }
  return Object.values(loss).sort((a, b) => b.pts - a.pts);
}
const ring = (pct, color) => `<svg viewBox="0 0 64 64" class="ring" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="var(--chip)" stroke-width="7"/><circle cx="32" cy="32" r="26" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" pathLength="100" stroke-dasharray="${Math.max(0.5, pct)} 100" transform="rotate(-90 32 32)"/><text x="32" y="36.5" text-anchor="middle" font-size="13" font-weight="700" fill="var(--ink)">${Math.round(pct)}%</text></svg>`;
function spark(vals, invert, color = '#5b5bd6') {
  const v = vals.filter(x => x != null); if (v.length < 2) return '';
  const W = 280, H = 54, lo = Math.min(...v), hi = Math.max(...v), rg = hi - lo || 1;
  const pts = vals.map((x, i) => x == null ? null : [i / (vals.length - 1) * (W - 8) + 4, invert ? 6 + (x - lo) / rg * (H - 12) : H - 6 - (x - lo) / rg * (H - 12)]).filter(Boolean);
  const last = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="spark" preserveAspectRatio="none"><polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="${color}"/></svg>`;
}
const rate100 = s => s >= 90 ? ['Xuất sắc', 'q4'] : s >= 80 ? ['Tốt', 'q3'] : s >= 70 ? ['Khá', 'q2'] : s >= 50 ? ['Trung bình', 'q1'] : ['Yếu', 'q0'];

V.quick = async () => `<div id="qk">${loading()}</div>`;
V.quick.after = async (args) => {
  const id = args[0] && args[0] !== 'me' ? args[0] : S.cfg.unitId; const p = curPeriod(), el = $('#qk');
  if (!id) { el.innerHTML = emptyBox('Chưa chọn đơn vị', 'Gõ tên tỉnh và đơn vị ở thanh lọc phía trên.'); return; }
  /* số liệu công khai mới nhất (để đối chiếu) */
  let pub = null;
  try { if (id === S.cfg.provinceId) pub = (await getProvinces(p)).list.find(x => x.id === id); else pub = (await getUnits(S.cfg.provinceId, p)).all.find(x => x.id === id); } catch { }
  const det = S.bochi ? unitDetail(p.id, id) : null; const level = levelOf(id);
  if (!det || !['COMMUNE', 'PROVINCE'].includes(level)) {
    el.innerHTML = (pub ? kpis([{ l: 'Tổng điểm', v: fmt(pub.score), s: esc(p.label), tone: 'pri' }, { l: 'Xếp hạng', v: String(pub.rank), s: esc(pub.name) }]) : '') + needBochi();
    return;
  }
  const name = S.bochi.unitIndex[id]?.[1] || pub?.name || '';
  const hs = histOf(id); const isYear = p.id.startsWith('year-') && hs && hs.days.length;
  const mxOf = g => det.groups.find(x => x.g === g)?.mx;
  /* chọn ngày xem (theo lịch sử kỳ năm) */
  let V0;
  if (isYear) {
    const days = hs.days; let di = days.findIndex(d => d[0] === UI.qDate); if (di < 0) di = days.length - 1;
    const d = days[di], row = d[1][hs.pos];
    const cohort = hs.H.ids.map((uid, i) => d[1][i] && levelOf(uid) === level ? { id: uid, name: S.bochi.unitIndex[uid]?.[1] || uid, score: d[1][i][0], rank: d[1][i][1] } : null).filter(Boolean).sort((a, b) => a.rank - b.rank || b.score - a.score);
    const back = n => { const t = new Date(d[0]); t.setDate(t.getDate() - n); const k = t.toLocaleDateString('sv-SE'); for (let j = di - 1; j >= 0; j--) if (days[j][0] <= k) return days[j][1][hs.pos]; return null; };
    V0 = { date: d[0], di, days, score: row[0], rank: row[1], cohort, prev: di > 0 ? days[di - 1][1][hs.pos] : null, wk: back(7),
      groups: hs.H.groups.map((g, k) => ({ g, s: row[2 + k], mx: mxOf(g) })).filter(x => x.mx != null) };
  } else {
    const peers = peerTotals(p.id, level); const me = peers.find(x => x.id === id);
    V0 = { date: null, score: det.total, rank: me?.rank, cohort: peers, prev: null, wk: null, groups: det.groups.map(g => ({ g: g.g, s: g.s, mx: g.mx })) };
  }
  const n = V0.cohort.length, [rl, rc] = rate100(V0.score);
  const above = V0.cohort.filter(x => x.score > V0.score).sort((a, b) => a.score - b.score)[0];
  const nextLv = V0.score < 80 ? ['Tốt', 80] : V0.score < 90 ? ['Xuất sắc', 90] : null;
  // dRank(trước, nay): số hạng nhỏ hơn là tốt hơn → nay < trước = lên hạng (▲)
  const dRank = (a, b) => { if (!a || !b) return ''; const up = a[1] - b[1]; return up > 0 ? `<b class="up">▲${up}</b>` : up < 0 ? `<b class="dn">▼${-up}</b>` : '<b>=</b>'; };
  const dScore = (a, b) => { if (!a || !b) return '—'; const d = Math.round((a[0] - b[0]) * 100) / 100; return d === 0 ? '0,00đ' : `${d > 0 ? '+' : '−'}${fmt2(Math.abs(d))}đ`; };
  const cur = [V0.score, V0.rank];
  /* nhóm: mất nhiều nhất */
  const lostMax = Math.max(...V0.groups.map(g => g.mx - g.s));
  /* hồ sơ trong kỳ (theo công thức Cổng) */
  const M = code => det.groups.flatMap(g => g.metrics).find(m => m.code === code);
  const mOn = M('ON_TIME_AHEAD_OF_SCHEDULE'), mCh = M('DOSSIER_ONLINE_CHANNEL'), mPay = M('DOSSIER_ONLINE_PAYMENT');
  const mSat = M('DOSSIER_RECEIVING_SATISFACTION'); // hài lòng trong tiếp nhận, giải quyết TTHC (mẫu số = hồ sơ tiếp nhận)
  /* xếp hạng trong kỳ */
  let rk = null;
  if (isYear) { const R = V0.days.slice(0, V0.di + 1).map(d => [d[0], d[1][hs.pos][1]]); const worst = R.reduce((a, b) => b[1] > a[1] ? b : a), best = R.reduce((a, b) => b[1] < a[1] ? b : a); /* lấy ngày đầu tiên đạt mức đó */ rk = { worst, best, vals: R.slice(-60).map(r => r[1]) }; }
  /* vị trí */
  const ci = V0.cohort.findIndex(x => x.id === id);
  const posRows = []; const add = i => { if (i >= 0 && i < n && !posRows.includes(i)) posRows.push(i); };
  add(0); for (let i = ci - 3; i <= ci + 3; i++) add(i); add(n - 1); posRows.sort((a, b) => a - b);
  /* ưu tiên, thủ tục mất điểm */
  const sg = suggestions(det).slice(0, 3);
  const led = ledgerFor(id); const tl = led ? tthcLoss(det, led) : [];
  const recover = tl.reduce((a, x) => a + x.pts, 0);
  const ifNo = tl.length ? rankWith(peerTotals(p.id, level), id, det.total + recover) : null;
  const stale = pub && hs && Math.abs(pub.score - hs.days[hs.days.length - 1][1][hs.pos][0]) > 0.009;
  /* đầu trang */
  setTitle(name);
  setSub(`${esc(p.label)}${V0.date ? ' · ' + V0.date.split('-').reverse().join('/') : ''} · ${level === 'COMMUNE' ? 'xã, phường' : 'sở, ngành'} · ${esc(S.bochi.province?.name || '')}`);
  setActs(`${isYear ? `<label class="dpick"><span>Ngày xem</span><input type="date" id="qDate" min="${V0.days[0][0]}" max="${V0.days[V0.days.length - 1][0]}" value="${V0.date}"></label>` : ''}<button class="btn ghost" id="qPrint">⎙ In</button><button class="btn" id="qShare">↗ Chia sẻ</button>`);
  const per = PERIODS.filter(x => S.bochi.snaps[x.id]);
  el.innerHTML = `${stale ? `<div class="card warnnote2 small">⚠ Cổng DVCQG hiện ghi <b>${fmt(pub.score)} điểm, hạng ${pub.rank}</b>; dữ liệu chi tiết dưới đây theo lần đồng bộ bochiso766 ngày ${new Date(S.bochi.at).toLocaleDateString('vi-VN')}. <a href="#/sync">Đồng bộ lại</a> để cập nhật.</div>` : ''}
  <div class="qgrid">
   <div class="qcol">
    <section class="qhero"><div class="between"><span>Điểm</span><span>Hạng</span></div>
      <div class="between" style="align-items:flex-end"><div><span class="qbig">${fmt2(V0.score)}</span><small>/100</small></div><div><span class="qbig">${V0.rank}</span><small>/${n}</small></div></div>
      <div class="row wrap" style="gap:8px;margin:8px 0"><span class="qtag ${rc}">Xếp loại: ${rl}</span></div>
      <div class="row wrap" style="gap:8px"><span class="qchip">Hôm qua ${dScore(cur, V0.prev)} ${dRank(V0.prev, cur)}</span><span class="qchip">7 ngày ${dScore(cur, V0.wk)} ${dRank(V0.wk, cur)}</span></div>
      <div class="qgaps"><div><b>${V0.rank > 1 ? fmt2(V0.cohort[0].score - V0.score) + 'đ' : '—'}</b><span>cách hạng 1</span></div><div><b>${above ? fmt2(above.score - V0.score) + 'đ' : '—'}</b><span>${above ? 'lên hạng ' + above.rank : 'đang dẫn đầu'}</span></div><div><b>${nextLv ? fmt2(nextLv[1] - V0.score) + 'đ' : '—'}</b><span>${nextLv ? 'đến ' + nextLv[0] : 'Xuất sắc'}</span></div></div></section>
    <section class="card"><div class="between"><h2>6 nhóm chỉ tiêu</h2><span class="tiny muted">chạm để xem chi tiết</span></div>
      <div class="qrings">${V0.groups.map(g => { const pct = g.mx ? g.s / g.mx * 100 : 0, lost = g.mx - g.s; return `<button class="qring ${UI.qGroup === g.g ? 'on' : ''}" data-qg="${g.g}">${lost === lostMax && lost > 0.004 ? '<em>mất nhiều</em>' : ''}${ring(pct, gm(g.g).c)}<b>${fmt2(g.s)}<small>/${fmt(g.mx)}</small></b><span>${esc(gm(g.g).t)}</span><i class="${lost > 0.004 ? 'bad' : 'good'}">${lost > 0.004 ? '−' + fmt2(lost) + 'đ' : 'đủ điểm'}</i></button>`; }).join('')}</div>
      <div id="qgDetail"></div></section>
    <section class="card"><h2>Hồ sơ trong kỳ</h2><div class="qstats">
      <div><b>${mSat?.den != null ? fmtInt(mSat.den) : mOn?.den != null ? fmtInt(mOn.den) : '—'}</b><span>hồ sơ tiếp nhận</span></div>
      <div><b>${mOn?.ratio != null ? fmt(mOn.ratio, 1) + '%' : '—'}</b><span>đúng hạn</span></div>
      <div><b>${mCh?.ratio != null ? fmt(mCh.ratio, 1) + '%' : '—'}</b><span>nộp trực tuyến</span></div>
      <div><b>${mPay?.ratio != null ? fmt(mPay.ratio, 1) + '%' : '—'}</b><span>thanh toán trực tuyến</span></div>
      <div><b>${mSat?.ratio != null ? fmt(mSat.ratio, 1) + '%' : '—'}</b><span>hài lòng</span></div></div></section>
   </div>
   <div class="qcol">
    <div class="qper">${per.map(x => `<button class="${x.id === p.id ? 'on' : ''}" data-per="${x.id}">${esc(x.label.replace('/' + new Date().getFullYear(), ''))}</button>`).join('')}</div>
    ${rk ? `<section class="card"><h2>Xếp hạng trong kỳ</h2><div class="qrk"><div><b class="bad">${rk.worst[1]}</b><span>Thấp nhất · ${ddmm(rk.worst[0])}</span></div><div class="cur"><b>${V0.rank}</b><span>Hiện tại</span></div><div><b class="good">${rk.best[1]}</b><span>Cao nhất · ${ddmm(rk.best[0])}</span></div></div>${spark(rk.vals, true)}</section>` : ''}
    <section class="card"><div class="between"><h2>Vị trí trong ${n} ${level === 'COMMUNE' ? 'xã, phường' : 'sở, ngành'}</h2><span class="tiny muted">điểm · chênh</span></div>
      <div class="qpos">${posRows.map((i, k) => (k && i - posRows[k - 1] > 1 ? '<div class="gapdots">• • •</div>' : '') + `<a class="${i === ci ? 'me' : ''} ${i === 0 ? 'top' : ''}" href="#/quick/${V0.cohort[i].id}"><span class="r">${V0.cohort[i].rank}</span><span class="n">${esc(V0.cohort[i].name)}</span><b>${fmt2(V0.cohort[i].score)}</b><i class="${V0.cohort[i].score - V0.score > 0.004 ? 'good' : V0.cohort[i].score - V0.score < -0.004 ? 'bad' : ''}">${i === ci ? '—' : (V0.cohort[i].score - V0.score >= 0 ? '+' : '−') + fmt2(Math.abs(V0.cohort[i].score - V0.score)) + 'đ'}</i></a>`).join('')}</div></section>
    <section class="card"><h2>Ưu tiên</h2>${sg.length ? sg.map((m, i) => { const hard = !m.need ? 'khó' : m.code.startsWith('FORMALITY') || m.need > 100 ? 'khó' : m.need > 20 ? 'vừa' : 'dễ'; return `<div class="qpri"><span class="no">${i + 1}</span><div class="grow"><b>${esc(m.name)}</b><div class="tiny muted">${esc(gm(det.groups.find(g => g.label === m.group)?.g).s || m.group)}${m.need ? ` · thêm ~${fmtInt(m.need)}` : ''} · ${hard}</div>${HINTS[m.code] ? `<div class="small">Gợi ý: ${HINTS[m.code]}</div>` : ''}</div><b class="good">+${fmt2(m.lost)}đ</b></div>`; }).join('') : '<div class="small muted">Không mất điểm chỉ tiêu nào 🎉</div>'}
      <a class="btn ghost sm" href="#/suggest/${id}" style="margin-top:6px">Xem tất cả gợi ý ›</a></section>
   </div>
   <div class="qcol">
    <section class="card"><div class="between"><h2>TTHC mất điểm nhiều nhất</h2>${led ? `<a class="tiny" href="#/tthc/${id}">xem đủ ›</a>` : ''}</div>
      ${led ? (tl.length ? tl.slice(0, 6).map((t, i) => `<details class="qtt"><summary><span class="no">${i + 1}</span><span class="grow"><b>${esc(t.name)}</b><span class="tiny muted">${esc(t.why.slice(0, 2).join(' · '))}</span></span><b class="bad">−${fmt2(t.pts)}đ</b></summary><div class="tiny muted">Mã ${esc(t.code)} · ${esc(t.field)}${t.why.length > 2 ? ' · ' + esc(t.why.slice(2).join(' · ')) : ''}</div></details>`).join('')
        + `<div class="qifno">Nếu không mất điểm ở các thủ tục này: <b>+${fmt(recover)}đ</b>, hạng <b>${ifNo}</b> (ước tính)</div>` : '<div class="small muted">Không có thủ tục nào làm mất điểm.</div>')
        : emptyBox('Chưa có số liệu theo thủ tục', `Phần này chỉ có cho đơn vị đã chọn khi đồng bộ bochiso766${S.bochi.ledger ? ` (hiện là ${esc(S.bochi.unitIndex[S.bochi.ledger.unit]?.[1] || '')})` : ''}.`, '<a class="btn ghost sm" href="#/sync" style="margin-top:8px">⟳ Đồng bộ</a>')}</section>
    <section class="card"><h2>Điểm theo ngày</h2>${hs ? lineChart({ labels: hs.days.slice(-30).map(d => d[0]), series: [{ name: 'Tổng điểm', color: '#5b5bd6', values: hs.days.slice(-30).map(d => d[1][hs.pos][0]) }], h: 170, yLabel: 'điểm' }) : '<div class="small muted">Chưa có lịch sử.</div>'}</section>
   </div>
  </div>
  <div class="tiny muted" style="margin-top:10px">Bộ chỉ số 766 · ${esc(p.label)} · dữ liệu chi tiết từ bochiso766 (đồng bộ ${new Date(S.bochi.at).toLocaleString('vi-VN')}) · nguồn DVCQG · "—" = chưa có số liệu · điểm theo thủ tục là ước tính.</div>`;
  /* chi tiết nhóm khi chạm */
  const showG = g => {
    const grp = det.groups.find(x => x.g === g); const box = $('#qgDetail');
    if (!grp || UI.qGroup !== g) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="qgd"><b>${esc(gm(g).s)}</b>${grp.metrics.filter(m => m.app).map(m => { const can = LEDGER[m.code] && m.den != null; return `<div class="qm"><div class="between"><span class="small">${esc(m.name)}</span><b class="small ${m.mx - m.s > 0.004 ? 'bad' : ''}">${fmt(m.s)}/${fmt(m.mx)}</b></div>
      <div class="bar"><i style="width:${m.mx ? m.s / m.mx * 100 : 0}%;background:${gm(g).c}"></i></div>${m.den != null ? `<div class="tiny muted">${can ? `<button class="numlink" data-mx="${m.code}" data-mode="num">${fmtInt(m.num)}</button> / <button class="numlink" data-mx="${m.code}" data-mode="den">${fmtInt(m.den)}</button>` : `${fmtInt(m.num)} / ${fmtInt(m.den)}`} · ${fmt(m.ratio)}%</div>` : ''}</div>`; }).join('')}
      <a class="btn soft sm" href="#/group/${id}/${g}" style="margin-top:8px">Mở chi tiết nhóm ›</a></div>`;
  };
  if (UI.qGroup) showG(UI.qGroup);
  el.onclick = e => {
    const q = e.target.closest('[data-qg]'); if (q) { UI.qGroup = UI.qGroup === q.dataset.qg ? null : q.dataset.qg; $$('[data-qg]').forEach(b => b.classList.toggle('on', b.dataset.qg === UI.qGroup)); showG(UI.qGroup); return; }
    const pr = e.target.closest('[data-per]'); if (pr) { S.cfg.period = pr.dataset.per; $('#periodSel').value = S.cfg.period; saveCfg(); route(); return; }
    const nb = e.target.closest('[data-mx]'); if (nb) { const m = det.groups.flatMap(g => g.metrics).find(y => y.code === nb.dataset.mx); openTthcModal(m, id, nb.dataset.mode); }
  };
  $('#qDate') && ($('#qDate').onchange = e => { const v = e.target.value; const ok = V0.days.filter(d => d[0] <= v).pop(); UI.qDate = ok ? ok[0] : null; if (ok && ok[0] !== v) toast(`Ngày ${v.split('-').reverse().join('/')} chưa có số liệu — hiển thị ngày ${ok[0].split('-').reverse().join('/')}`); V.quick.after(args); });
  $('#qPrint').onclick = () => print();
  $('#qShare').onclick = async () => {
    const text = `Báo cáo nhanh 766 – ${name}\n${p.label}${V0.date ? ', ngày ' + V0.date.split('-').reverse().join('/') : ''}: ${fmt(V0.score)} điểm, hạng ${V0.rank}/${n} (${rl})\nHôm qua: ${dScore(cur, V0.prev)} · 7 ngày: ${dScore(cur, V0.wk)}\n`
      + V0.groups.map(g => `- ${gm(g.g).t}: ${fmt(g.s)}/${fmt(g.mx)}`).join('\n')
      + (sg.length ? '\nƯu tiên:\n' + sg.map((m, i) => `${i + 1}. ${m.name} (+${fmt(m.lost)}đ)`).join('\n') : '') + '\n— Trợ lý Chỉ số 766';
    try { if (navigator.share) { await navigator.share({ title: 'Báo cáo nhanh 766 – ' + name, text }); return; } } catch (er) { if (er.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Đã sao chép nội dung báo cáo — dán vào Zalo, email…', 3500, 'ok'); } catch { openModal('Nội dung báo cáo', `<textarea class="code" style="height:260px" readonly>${esc(text)}</textarea>`); }
  };
};

/* ----- So sánh ----- */
V.compare = async () => `<div class="card"><h2>So sánh đơn vị</h2><div class="small muted">Chọn 2–10 đơn vị cùng tỉnh.</div><div id="cmpPick" style="margin-top:8px">${loading()}</div></div><div id="cmpOut"></div>`;
V.compare.after = async () => {
  const p = curPeriod(); const pid = S.cfg.provinceId;
  if (!pid) { $('#cmpPick').innerHTML = 'Hãy chọn đơn vị của bạn ở Trang chủ trước.'; return; }
  try {
    const U = await getUnits(pid, p);
    let sel = new Set([S.cfg.unitId, ...S.cfg.watch].filter(x => U.all.some(u => u.id === x)).slice(0, 10));
    $('#cmpPick').innerHTML = `<input id="cmpQ" placeholder="🔍 Tìm đơn vị để thêm" style="width:100%"><div id="cmpRes" class="list" style="margin-top:6px"></div><div id="cmpSel" class="row wrap" style="margin-top:8px"></div>`;
    const draw = () => {
      $('#cmpSel').innerHTML = [...sel].map(id => `<button class="btn soft sm" data-rm="${id}">${esc(shortName(U.all.find(u => u.id === id)?.name))} ✕</button>`).join('');
      const L = [...sel].map(id => U.all.find(u => u.id === id)).filter(Boolean);
      if (L.length < 2) { $('#cmpOut').innerHTML = '<div class="empty">Chọn ít nhất 2 đơn vị.</div>'; return; }
      const dets = L.map(u => unitDetail(p.id, u.id));
      const groups = dets.find(Boolean)?.groups.map(g => [g.g, g.label]) || [];
      const best = (vals) => Math.max(...vals.filter(v => v != null));
      const totals = L.map(u => u.score);
      if (isPhone()) { // điện thoại: mỗi đơn vị một tab, so với giá trị tốt nhất trong nhóm đã chọn
        const ti = Math.min(UI.cmpTab || 0, L.length - 1); const u = L[ti], d = dets[ti];
        $('#cmpOut').innerHTML = `<div class="seg" style="overflow-x:auto">${L.map((x, i) => `<button class="${i === ti ? 'on' : ''}" data-ctab="${i}">${esc(shortName(x.name))}</button>`).join('')}</div>
          <div class="card cmpcard"><div class="between"><b>${esc(u.name)}</b><span class="tag">Hạng ${u.rank}</span></div>
          <div class="row" style="justify-content:space-between"><span>Tổng điểm</span><b class="${u.score === best(totals) ? 'good' : ''}">${fmt(u.score)} ${u.score === best(totals) ? '★' : `<span class="tiny muted">(cao nhất ${fmt(best(totals))})</span>`}</b></div>
          ${groups.map(([g, label]) => { const vals = dets.map(dd => dd?.groups.find(x => x.g === g)?.s); const gg = d?.groups.find(x => x.g === g); const v = gg?.s; return `<div class="row" style="display:block"><div class="between"><span class="small">${esc(gm(g).s || label)}</span><b class="${v === best(vals) ? 'good' : ''}">${fmt(v)} <span class="tiny muted">/ ${fmt(gg?.mx)}</span> ${v === best(vals) ? '★' : ''}</b></div><div class="bar"><i style="width:${gg?.mx ? v / gg.mx * 100 : 0}%;background:${gm(g).c}"></i></div></div>`; }).join('')}
          ${groups.length ? '<div class="tiny muted" style="margin-top:6px">★ cao nhất trong các đơn vị đang so sánh</div>' : '<div class="tiny muted">Đồng bộ bochiso766 để so sánh theo từng nhóm chỉ số.</div>'}</div>`;
        return;
      }
      let html = `<div class="card scroll"><table><tr><th class="l">Chỉ tiêu</th>${L.map(u => `<th>${esc(shortName(u.name))}</th>`).join('')}</tr>
        <tr><td><b>Tổng điểm</b></td>${L.map((u, i) => `<td><b class="${totals[i] === best(totals) ? 'good' : ''}">${fmt(u.score)}</b></td>`).join('')}</tr>
        <tr><td>Hạng</td>${L.map(u => `<td>${u.rank}</td>`).join('')}</tr>`;
      for (const [g, label] of groups) {
        const vals = dets.map(d => d?.groups.find(x => x.g === g)?.s);
        const mx = dets.find(d => d)?.groups.find(x => x.g === g)?.mx;
        html += `<tr><td>${esc(label)} <span class="tiny muted">/${fmt(mx)}</span></td>${vals.map(v => `<td class="${v === best(vals) ? 'good' : ''}">${fmt(v)}</td>`).join('')}</tr>`;
      }
      html += `</table>${groups.length ? '' : '<div class="tiny muted" style="margin-top:6px">Đồng bộ bochiso766 để so sánh theo từng nhóm chỉ số.</div>'}</div>`;
      $('#cmpOut').innerHTML = html;
    };
    $('#cmpQ').oninput = e => { const q = e.target.value.trim().toLowerCase(); $('#cmpRes').innerHTML = q ? U.all.filter(u => u.name.toLowerCase().includes(q) && !sel.has(u.id)).slice(0, 6).map(u => `<div class="item" data-add="${u.id}"><div class="grow">${esc(u.name)}</div><span class="score">${fmt(u.score)}</span></div>`).join('') : ''; };
    $('#cmpPick').onclick = e => {
      const a = e.target.closest('[data-add]'), r = e.target.closest('[data-rm]');
      if (a) { if (sel.size >= 10) return toast('Tối đa 10 đơn vị'); sel.add(a.dataset.add); $('#cmpQ').value = ''; $('#cmpRes').innerHTML = ''; draw(); }
      if (r) { sel.delete(r.dataset.rm); draw(); }
    };
    $('#cmpOut').onclick = e => { const t = e.target.closest('[data-ctab]'); if (t) { UI.cmpTab = +t.dataset.ctab; draw(); } };
    onResize(draw);
    draw();
  } catch (e) { $('#cmpPick').innerHTML = errBox(e); }
};

/* ----- Bảng màu & so sánh đơn vị (gộp bảng màu nhóm chỉ số với so sánh theo cơ quan) ----- */
/* Dữ liệu một mốc: theo ngày (lịch sử kỳ năm) hoặc theo kỳ (tháng/quý/năm) → { id: {tot, rank, g:[score…]} } */
function hmPoint(level, mode, key) {
  const b = S.bochi, out = {};
  if (mode === 'day') {
    const H = b.hist?.[level]; const d = H?.days.find(x => x[0] === key); if (!d) return null;
    H.ids.forEach((id, i) => { const r = d[1][i]; if (r && levelOf(id) === level) out[id] = { tot: r[0], rank: r[1], g: H.groups.map((g, k) => r[2 + k]) }; });
    return { groups: H.groups, units: out };
  }
  const snap = b.snaps[key]; if (!snap) return null;
  const order = b.groupOrder || snap.groups.map(g => g.g);
  const groups = order.filter(g => snap.groups.some(x => x.g === g));
  for (const gi in groups) { const grp = snap.groups.find(x => x.g === groups[gi]); for (const r of grp.rows) { if (levelOf(r[0]) !== level) continue; const u = out[r[0]] || (out[r[0]] = { tot: 0, g: Array(groups.length).fill(null) }); u.g[gi] = r[1]; u.tot += r[1] || 0; } }
  rankList(Object.entries(out).map(([id, u]) => ({ id, score: Math.round(u.tot * 100) / 100 }))).forEach(x => { out[x.id].tot = x.score; out[x.id].rank = x.rank; });
  return { groups, units: out };
}
/* hạng trong từng nhóm của một mốc */
function hmGroupRanks(pt) {
  return pt.groups.map((g, k) => { const L = Object.entries(pt.units).filter(([, u]) => u.g[k] != null).map(([id, u]) => ({ id, score: u.g[k] })); const R = {}; rankList(L).forEach(x => R[x.id] = x.rank); return R; });
}
const dCls = d => d == null || Math.abs(d) < 0.005 ? 'z' : d > 0 ? 'u' : 'd';
const dTxt = (d, dec = 2) => d == null ? '' : Math.abs(d) < 0.005 ? '—' : `${d > 0 ? '▲' : '▼'}${fmt(Math.abs(d), dec)}`;
const rTxt = d => d == null || d === 0 ? '—' : `${d > 0 ? '▲' : '▼'}${Math.abs(d)}`; // d = số hạng tăng (dương = lên hạng)
function deltaClass(d, big) { if (d == null || Math.abs(d) < 0.005) return 'dz'; const k = Math.min(3, Math.ceil(Math.abs(d) / big * 3)); return (d > 0 ? 'du' : 'dd') + k; }

V.heatmap = async () => `<div id="hm">${loading()}</div>`;
V.heatmap.after = async (args) => {
  const el = $('#hm');
  if (!S.bochi) { el.innerHTML = needBochi(); return; }
  const tab = args[0] === 'PROVINCE' ? 'PROVINCE' : args[0] === 'WATCH' ? 'WATCH' : 'COMMUNE';
  const b = S.bochi, label = g => b.groupLabels?.[g] || gm(g).s;
  /* trạng thái giao diện (nhớ trong phiên) */
  const st = UI.hm2 || (UI.hm2 = { mode: 'day', A: null, B: null, color: 'level', sort: 'rank', dir: 1, q: '', f: 'all', n: 30 });
  /* các mốc có thể chọn */
  const anyLevel = tab === 'PROVINCE' ? 'PROVINCE' : 'COMMUNE';
  const days = (b.hist?.[anyLevel]?.days || []).map(d => d[0]);
  const perOf = t => PERIODS.filter(p => p.id.startsWith(t + '-') && b.snaps[p.id]).map(p => p.id);
  const opts = { day: days.slice().reverse(), month: perOf('month'), quarter: perOf('quarter'), year: perOf('year') };
  if (!opts[st.mode]?.length) st.mode = days.length ? 'day' : 'month';
  const O = opts[st.mode];
  if (!O.includes(st.B)) st.B = O[0];
  const olderThanB = O.slice(O.indexOf(st.B) + 1);
  if (!olderThanB.includes(st.A)) st.A = olderThanB[0] || null;
  const labelOf = k => st.mode === 'day' ? k.split('-').reverse().join('/') : (PERIODS.find(p => p.id === k)?.label || k);
  /* đơn vị theo thẻ */
  const levels = tab === 'WATCH' ? ['COMMUNE', 'PROVINCE'] : [tab];
  const watchIds = new Set([S.cfg.unitId, ...S.cfg.watch, ...(S.cfg.detailUnits || [])].filter(Boolean));
  let G = null; const rows = []; let mxs = null;
  const ys = snapFor(PERIODS[0].id) || snapFor(st.B);
  for (const L of levels) {
    const pB = hmPoint(L, st.mode, st.B); if (!pB) continue; const pA = st.A ? hmPoint(L, st.mode, st.A) : null;
    G = G || pB.groups;
    const rB = hmGroupRanks(pB), rA = pA ? hmGroupRanks(pA) : null;
    /* điểm tối đa từng nhóm cho từng đơn vị (để tô màu mức đạt) */
    const mxOf = (id, g) => ys?.groups.find(x => x.g === g)?.rows.find(r => r[0] === id)?.[2];
    const n = Object.keys(pB.units).length;
    for (const [id, u] of Object.entries(pB.units)) {
      if (tab === 'WATCH' && !watchIds.has(id)) continue;
      const a = pA?.units[id];
      rows.push({ id, name: b.unitIndex[id]?.[1] || id, level: L, n, tot: u.tot, rank: u.rank, dTot: a ? u.tot - a.tot : null, dRank: a ? a.rank - u.rank : null,
        g: pB.groups.map((g, k) => ({ s: u.g[k], mx: mxOf(id, g), rank: rB[k][id], d: a && a.g[k] != null && u.g[k] != null ? u.g[k] - a.g[k] : null, dRank: a && rA[k][id] && rB[k][id] ? rA[k][id] - rB[k][id] : null })) });
    }
  }
  if (!G) { el.innerHTML = emptyBox('Chưa có số liệu cho mốc này', 'Hãy đồng bộ lại bochiso766 hoặc đổi kiểu so sánh.'); return; }
  const totMax = G.reduce((a, g) => a + (rows.find(r => r.g[G.indexOf(g)].mx)?.g[G.indexOf(g)].mx || 0), 0) || 100;
  const avg = k => { const v = rows.map(r => k == null ? r.tot : r.g[k].s).filter(x => x != null); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
  const avgD = k => { const v = rows.map(r => k == null ? r.dTot : r.g[k].d).filter(x => x != null); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
  /* thang màu "Thay đổi": dùng phân vị 90 của các thay đổi khác 0, để một đơn vị tăng đột biến không làm nhạt cả cột */
  const p90 = (vals, floor) => { const v = vals.map(Math.abs).filter(x => x >= 0.005).sort((a, c) => a - c); return Math.max(floor, v.length ? v[Math.floor(v.length * 0.9)] || v[v.length - 1] : floor); };
  const maxAbsD = p90(rows.map(r => r.dTot || 0), 0.05);
  const maxAbsG = G.map((g, k) => p90(rows.map(r => r.g[k].d || 0), 0.02));
  /* KPI */
  const up = rows.filter(r => r.dRank > 0).length, down = rows.filter(r => r.dRank < 0).length, chg = rows.filter(r => r.dTot != null && Math.abs(r.dTot) >= 0.005).length;
  const best = rows.filter(r => r.dTot != null).sort((x, y) => y.dTot - x.dTot)[0];
  const me = rows.find(r => r.id === S.cfg.unitId);
  setSub(`${esc(b.province?.name || '')} · ${rows.length} đơn vị · ${esc(labelOf(st.B))}${st.A ? ' so với ' + esc(labelOf(st.A)) : ''}`);
  el.innerHTML = `<div class="seg" style="max-width:560px">${[['COMMUNE', 'Xã, phường'], ['PROVINCE', 'Sở, ngành'], ['WATCH', '★ Theo dõi']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-go="#/heatmap/${k}">${l}</button>`).join('')}</div>
    ${kpis([
      me ? { l: 'Đơn vị của tôi', v: `Hạng ${me.rank} <small>/ ${me.n}</small>`, s: `${fmt2(me.tot)} điểm · ${st.A ? `${dTxt(me.dTot)} điểm, ${rTxt(me.dRank)} hạng` : ''}`, tone: 'pri' } : { l: 'Số đơn vị', v: fmtInt(rows.length), s: esc(labelOf(st.B)) },
      st.A ? { l: 'Tăng hạng / giảm hạng', v: `<span class="good">▲${up}</span> <small>/</small> <span class="bad">▼${down}</span>`, s: `${chg} đơn vị đổi điểm` } : null,
      best && st.A ? { l: best.dTot > 0 ? 'Tăng điểm nhiều nhất' : 'Thay đổi tốt nhất', v: `<span class="${best.dTot > 0.004 ? 'good' : best.dTot < -0.004 ? 'bad' : 'muted'}">${best.dTot >= 0 ? '+' : '−'}${fmt2(Math.abs(best.dTot))}</span>`, s: esc(shortName(best.name)) } : null,
      { l: 'Điểm trung bình', v: `${fmt2(avg(null))} <small>/ ${fmt(totMax)}</small>`, s: st.A && avgD(null) != null ? `bình quân ${dTxt(avgD(null))} điểm` : '' },
    ])}
    <div class="card hmctl noprint">
      <div class="ctlrow">
        <label class="ctl"><span>So sánh theo</span><select id="hmMode">${[['day', 'Ngày'], ['month', 'Tháng'], ['quarter', 'Quý'], ['year', 'Năm']].filter(([k]) => opts[k].length).map(([k, l]) => `<option value="${k}" ${st.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="ctl"><span>Từ (mốc cũ)</span><select id="hmA">${olderThanB.length ? olderThanB.map(k => `<option value="${k}" ${k === st.A ? 'selected' : ''}>${esc(labelOf(k))}</option>`).join('') : '<option value="">— không có mốc cũ —</option>'}</select></label>
        <label class="ctl"><span>Đến (mốc mới)</span><select id="hmB">${O.map(k => `<option value="${k}" ${k === st.B ? 'selected' : ''}>${esc(labelOf(k))}</option>`).join('')}</select></label>
        <label class="ctl"><span>Tô màu theo</span><div class="seg mini" id="hmColor"><button data-color="level" class="${st.color === 'level' ? 'on' : ''}">Mức đạt</button><button data-color="delta" class="${st.color === 'delta' ? 'on' : ''}" ${st.A ? '' : 'disabled'}>Thay đổi</button></div></label>
      </div>
      <div class="ctlrow">
        <input id="hmQ" type="search" placeholder="🔍 Tìm đơn vị…" value="${esc(st.q)}" style="flex:1;min-width:180px">
        <div class="seg mini" id="hmF">${[['all', 'Tất cả'], ['up', '▲ Tăng hạng'], ['down', '▼ Giảm hạng'], ['chg', 'Đổi điểm']].map(([k, l]) => `<button data-f="${k}" class="${st.f === k ? 'on' : ''}" ${k !== 'all' && !st.A ? 'disabled' : ''}>${l}</button>`).join('')}</div>
        <select id="hmSort" aria-label="Sắp xếp"><option value="rank">Sắp xếp: Hạng</option><option value="dTot">Tăng điểm nhiều nhất</option><option value="dRank">Tăng hạng nhiều nhất</option><option value="dRankAsc">Giảm hạng nhiều nhất</option>${G.map((g, k) => `<option value="g${k}">${esc(label(g))}</option><option value="d${k}">${esc(gm(g).t)}: tăng nhiều nhất</option>`).join('')}<option value="name">Tên đơn vị</option></select>
        ${me ? '<button class="btn soft" id="hmMe">◎ Đơn vị của tôi</button>' : ''}<button class="btn ghost" id="hmX">⤓ Excel</button>
      </div>
      <div class="legend" id="hmLegend"></div>
    </div>
    <div id="hmBody"></div>`;
  $('#hmSort').value = ['rank', 'dTot', 'dRank', 'dRankAsc', 'name'].includes(st.sort) || /^[gd]\d+$/.test(st.sort) ? st.sort : 'rank';
  const legend = () => $('#hmLegend').innerHTML = st.color === 'level'
    ? `Màu = tỷ lệ điểm đạt/điểm tối đa: <span><i class="c0"></i>&lt;50%</span><span><i class="c1"></i>50–70%</span><span><i class="c2"></i>70–85%</span><span><i class="c3"></i>85–95%</span><span><i class="c4"></i>≥95%</span><span class="muted">· trong ô: điểm · hạng nhóm · thay đổi</span>`
    : `Màu = thay đổi so với ${esc(labelOf(st.A))}: <span><i class="dd3"></i>giảm nhiều</span><span><i class="dd1"></i>giảm</span><span><i class="dz"></i>không đổi</span><span><i class="du1"></i>tăng</span><span><i class="du3"></i>tăng nhiều</span>`;
  legend();
  const sv = (r, k) => k === 'rank' ? r.rank : k === 'name' ? r.name : k === 'dTot' ? (r.dTot ?? -1e9) : k === 'dRank' || k === 'dRankAsc' ? (r.dRank ?? -1e9) : k[0] === 'g' ? (r.g[+k.slice(1)].s ?? -1) : (r.g[+k.slice(1)].d ?? -1e9);
  const dirOf = k => k === 'rank' || k === 'name' || k === 'dRankAsc' ? 1 : -1;
  const list = () => {
    const q = norm(st.q).trim();
    return rows.filter(r => (!q || norm(r.name).includes(q)) && (st.f === 'all' || (st.f === 'up' ? r.dRank > 0 : st.f === 'down' ? r.dRank < 0 : r.dTot != null && Math.abs(r.dTot) >= 0.005)))
      .sort((x, y) => { const a = sv(x, st.sort), c = sv(y, st.sort); const r = typeof a === 'string' ? a.localeCompare(c, 'vi') : (a - c); return (r * (st.sort === 'dRankAsc' ? 1 : st.dir)) || x.rank - y.rank; });
  };
  const cellBg = (s, mx, d, big) => st.color === 'delta' ? deltaClass(d, big) : (s == null || !mx ? '' : hmClass(s / mx));
  const body = $('#hmBody');
  function renderTable(L) {
    const th = (k, t, cls = '') => `<th class="sortable ${cls}" data-sort="${k}">${t}<span class="arr">${st.sort === k ? (st.dir * dirOf(k) > 0 ? '▼' : '▲') : ''}</span></th>`;
    body.innerHTML = `<div class="hmwrap" id="hmWrap"><table class="hm hm2"><thead><tr>${th('rank', 'Hạng', 'sc1')}${th('name', 'Đơn vị', 'sc2 l')}${th('dTot', 'Tổng điểm<br><span class="muted">(' + fmt(totMax) + ')</span>')}${G.map((g, k) => th('g' + k, `${esc(label(g))}<br><span class="muted">(${fmt(rows.find(r => r.g[k].mx)?.g[k].mx)})</span>`, 'wrapth')).join('')}</tr></thead>
      <tbody><tr class="avgrow"><td class="sc1"></td><td class="sc2">Trung bình</td><td class="hmc ${cellBg(avg(null), totMax, avgD(null), maxAbsD)}"><b>${fmt2(avg(null))}</b>${st.A ? `<small class="${dCls(avgD(null))}">${dTxt(avgD(null))}</small>` : ''}</td>${G.map((g, k) => { const mx = rows.find(r => r.g[k].mx)?.g[k].mx; return `<td class="hmc ${cellBg(avg(k), mx, avgD(k), maxAbsG[k])}"><b>${fmt2(avg(k))}</b>${st.A ? `<small class="${dCls(avgD(k))}">${dTxt(avgD(k))}</small>` : ''}</td>`; }).join('')}</tr>
      ${L.slice(0, st.n).map(r => `<tr class="${r.id === S.cfg.unitId ? 'meRow' : ''}" ${r.id === S.cfg.unitId ? 'id="hmMeRow"' : ''}>
        <td class="sc1"><b>${r.rank}</b>${st.A ? `<small class="${r.dRank > 0 ? 'u' : r.dRank < 0 ? 'd' : 'z'}">${rTxt(r.dRank)}</small>` : ''}</td>
        <td class="sc2"><button class="star sm ${S.cfg.watch.includes(r.id) ? 'on' : ''}" data-watch="${r.id}" title="Theo dõi">${S.cfg.watch.includes(r.id) ? '★' : '☆'}</button><a href="#/unit/${r.id}">${esc(r.name)}</a>${tab === 'WATCH' ? `<div class="tiny muted">${r.level === 'COMMUNE' ? 'xã, phường' : 'sở, ngành'} · ${r.n} đơn vị</div>` : ''}</td>
        <td class="hmc tot ${cellBg(r.tot, totMax, r.dTot, maxAbsD)}"><b>${fmt2(r.tot)}</b>${st.A ? `<small class="${dCls(r.dTot)}">${dTxt(r.dTot)}</small>` : ''}</td>
        ${r.g.map((c, k) => c.s == null ? '<td class="hmc">–</td>' : `<td class="hmc ${cellBg(c.s, c.mx, c.d, maxAbsG[k])}" title="${esc(label(G[k]))}: ${fmt2(c.s)}/${fmt(c.mx)} · hạng ${c.rank}${c.dRank ? ` (${c.dRank > 0 ? 'lên' : 'xuống'} ${Math.abs(c.dRank)})` : ''}"><b>${fmt2(c.s)}</b><small>h.${c.rank}${st.A ? ` <span class="${dCls(c.d)}">${c.d != null && Math.abs(c.d) >= 0.005 ? dTxt(c.d) : ''}</span>` : ''}</small></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const hd = $('#hmWrap thead'); if (hd) $('#hmWrap table').style.setProperty('--hh', hd.offsetHeight + 'px');
  }
  function renderCards(L) {
    body.innerHTML = `<div class="ucards">${L.slice(0, st.n).map(r => `<article class="ucard ${r.id === S.cfg.unitId ? 'me' : ''}" ${r.id === S.cfg.unitId ? 'id="hmMeRow"' : ''}>
      <div class="uchead"><div class="rk ${r.rank <= 3 ? 'top' : ''}">${r.rank}</div><div class="nm"><a href="#/unit/${r.id}" style="color:inherit;text-decoration:none">${esc(r.name)}</a>${st.A ? `<div class="tiny"><span class="${r.dRank > 0 ? 'good' : r.dRank < 0 ? 'bad' : 'muted'}">${r.dRank > 0 ? 'lên ' + r.dRank + ' hạng' : r.dRank < 0 ? 'xuống ' + (-r.dRank) + ' hạng' : 'giữ hạng'}</span> · <span class="${r.dTot > 0.004 ? 'good' : r.dTot < -0.004 ? 'bad' : 'muted'}">${dTxt(r.dTot)} điểm</span></div>` : ''}</div>
        <span class="tot ${cellBg(r.tot, totMax, r.dTot, maxAbsD) || 'c2'}">${fmt2(r.tot)}</span><button class="star ${S.cfg.watch.includes(r.id) ? 'on' : ''}" data-watch="${r.id}">${S.cfg.watch.includes(r.id) ? '★' : '☆'}</button></div>
      <div class="ucgrid">${r.g.map((c, k) => { const ratio = c.s != null && c.mx ? c.s / c.mx : 0; return `<div class="ucg ${st.color === 'delta' ? cellBg(c.s, c.mx, c.d, maxAbsG[k]) : ''}"><div class="gn">${esc(gm(G[k]).t)}</div>
        <div class="gv">${c.s != null ? fmt2(c.s) : '–'} <small>/ ${fmt(c.mx)}</small></div><div class="gr">hạng ${c.rank ?? '–'}${st.A && c.d != null && Math.abs(c.d) >= 0.005 ? ` · <b class="${dCls(c.d)}">${dTxt(c.d)}</b>` : ''}</div>
        <div class="pb"><i class="${hmClass(ratio)}" style="width:${Math.round(ratio * 100)}%"></i></div></div>`; }).join('')}</div></article>`).join('')}</div>`;
  }
  function render() {
    const L = list();
    if (!L.length) { body.innerHTML = emptyBox(tab === 'WATCH' ? 'Chưa theo dõi đơn vị nào' : 'Không có đơn vị phù hợp', tab === 'WATCH' ? 'Bấm ☆ cạnh tên đơn vị ở thẻ Xã, phường hoặc Sở, ngành để thêm vào đây.' : 'Đổi bộ lọc hoặc ô tìm kiếm.'); return; }
    isPhone() ? renderCards(L) : renderTable(L);
    if (L.length > st.n) body.insertAdjacentHTML('beforeend', `<div class="morebtn noprint"><button class="btn ghost" data-more="30">Xem thêm 30 (còn ${L.length - st.n})</button><button class="btn ghost" data-more="all">Hiện tất cả ${L.length}</button></div>`);
  }
  render(); onResize(render);
  /* sự kiện */
  const rerun = () => V.heatmap.after(args);
  $('#hmMode').onchange = e => { st.mode = e.target.value; st.A = st.B = null; if (st.color === 'delta') st.color = 'level'; rerun(); };
  $('#hmA').onchange = e => { st.A = e.target.value || null; rerun(); };
  $('#hmB').onchange = e => { st.B = e.target.value; st.A = null; rerun(); };
  $('#hmColor').onclick = e => { const bt = e.target.closest('[data-color]'); if (!bt || bt.disabled) return; st.color = bt.dataset.color; $$('#hmColor button').forEach(x => x.classList.toggle('on', x === bt)); legend(); render(); };
  $('#hmF').onclick = e => { const bt = e.target.closest('[data-f]'); if (!bt || bt.disabled) return; st.f = bt.dataset.f; st.n = 30; $$('#hmF button').forEach(x => x.classList.toggle('on', x === bt)); render(); };
  $('#hmQ').oninput = e => { st.q = e.target.value; st.n = 30; render(); };
  $('#hmSort').onchange = e => { st.sort = e.target.value; st.dir = dirOf(st.sort); render(); };
  body.addEventListener('click', e => {
    const h = e.target.closest('[data-sort]');
    if (h) { const k = h.dataset.sort; if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = dirOf(k); } $('#hmSort').value = $('#hmSort').querySelector(`option[value="${k}"]`) ? k : 'rank'; render(); return; }
    const m = e.target.closest('[data-more]'); if (m) { st.n = m.dataset.more === 'all' ? 1e9 : st.n + 30; render(); }
  });
  $('#hmMe') && ($('#hmMe').onclick = () => { st.q = ''; st.f = 'all'; $('#hmQ').value = ''; const idx = list().findIndex(r => r.id === S.cfg.unitId); if (idx >= st.n) st.n = idx + 10; render(); $('#hmMeRow')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  $('#hmX').onclick = () => download(`bang-mau-so-sanh-${tab}-${st.B}${st.A ? '-vs-' + st.A : ''}.csv`, csv([
    ['Hạng', '+/- hạng', 'Đơn vị', 'Tổng điểm', '+/- điểm', ...G.flatMap(g => [label(g), 'Hạng nhóm', '+/-'])],
    ...list().map(r => [r.rank, r.dRank ?? '', r.name, r.tot, r.dTot != null ? Math.round(r.dTot * 100) / 100 : '', ...r.g.flatMap(c => [c.s, c.rank, c.d != null ? Math.round(c.d * 100) / 100 : ''])])]));
};
/* thang màu 5 bậc, dễ phân biệt, chữ đậm trên nền nhạt (tương phản ≥ 4.5:1) */
function hmClass(r) { return r < 0.5 ? 'c0' : r < 0.7 ? 'c1' : r < 0.85 ? 'c2' : r < 0.95 ? 'c3' : 'c4'; }

/* ----- Báo cáo hạng các tỉnh ----- */
V.provreport = async () => `<div id="pr">${loading('Đang tải số liệu các tháng…')}</div>`;
V.provreport.after = async () => {
  const el = $('#pr');
  try {
    const months = monthsOfYear();
    const res = await Promise.all(months.map(m => getProvinces(m).catch(() => null)));
    const yr = await getProvinces(PERIODS[0]);
    const rows = yr.list.map(pv => ({ pv, ranks: res.map(r => r?.list.find(x => x.id === pv.id)) }));
    const mine = rows.find(r => r.pv.id === S.cfg.provinceId);
    const mineR = mine ? mine.ranks.filter(Boolean) : [];
    const bestM = mineR.length ? mineR.reduce((a, r) => r.rank < a.rank ? r : a) : null;
    el.innerHTML = kpis([
      { l: 'Số tỉnh/thành', v: fmtInt(rows.length), s: esc(PERIODS[0].label) },
      rows[0] ? { l: 'Dẫn đầu năm', v: fmt(rows[0].pv.score), s: esc(shortName(rows[0].pv.name)) } : null,
      mine ? { l: 'Tỉnh của tôi', v: `Hạng ${mine.pv.rank} <small>/ ${rows.length}</small>`, s: `${esc(shortName(mine.pv.name))} · ${fmt(mine.pv.score)} điểm`, tone: 'pri' } : null,
      bestM ? { l: 'Tháng tốt nhất', v: `Hạng ${bestM.rank}`, s: `${fmt(bestM.score)} điểm` } : null,
    ]) + `<div class="row noprint" style="margin-bottom:10px"><button class="btn" id="prX">⤓ Xuất Excel</button><button class="btn ghost" onclick="print()">⎙ In</button></div>
      <div class="card scroll" style="padding:0"><table><thead><tr><th>#</th><th class="l">Tỉnh/thành</th><th>${esc(PERIODS[0].label)}</th>${months.map(m => `<th>T${+m.id.slice(-2)}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(({ pv, ranks }) => `<tr ${pv.id === S.cfg.provinceId ? 'class="meRow"' : ''}><td>${pv.rank}</td><td class="l">${esc(shortName(pv.name))}</td><td><b>${fmt(pv.score)}</b></td>${ranks.map(r => `<td title="${r ? fmt(r.score) + ' điểm' : ''}">${r ? r.rank : '<span class="muted">–</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="tiny muted">Ô tháng là thứ hạng; di chuột hoặc giữ ngón tay để xem điểm. "–": Cổng chưa công bố số liệu tháng đó.</div>`;
    $('#prX').onclick = () => download(`hang-cac-tinh-${PERIODS[0].id}.csv`, csv([['Hạng', 'Tỉnh/thành', PERIODS[0].label, ...months.flatMap(m => [m.label + ' - điểm', m.label + ' - hạng'])], ...rows.map(({ pv, ranks }) => [pv.rank, pv.name, pv.score, ...ranks.flatMap(r => r ? [r.score, r.rank] : ['', ''])])]));
  } catch (e) { el.innerHTML = errBox(e); }
};

/* ----- Bảng biến động ----- */
V.changes = async () => `<div id="chg">${loading()}</div>`;
V.changes.after = async () => {
  const p = curPeriod(), el = $('#chg');
  const ids = [S.cfg.unitId, ...S.cfg.watch].filter(Boolean);
  if (!ids.length) { el.innerHTML = '<div class="card">Hãy chọn đơn vị của bạn ở Trang chủ.</div>'; return; }
  const scope = S.cfg.unitId === S.cfg.provinceId ? 'P' : S.cfg.provinceId;
  if (scope !== 'P') await getUnits(scope, p).catch(() => null); else await getProvinces(p).catch(() => null);
  const h = await loadHist(p.id, scope); const names = await store.get('names') || {};
  const days = Object.keys(h).sort().reverse();
  const me0 = days[0] && h[days[0]][S.cfg.unitId], me1 = days[1] && h[days[1]][S.cfg.unitId];
  el.innerHTML = kpis([
    { l: 'Số ngày đã ghi', v: fmtInt(days.length), s: days.length ? `từ ${days[days.length - 1].split('-').reverse().join('/')}` : 'chưa có' },
    me0 ? { l: 'Điểm mới nhất', v: fmt(me0[0]), s: me1 ? `so với ngày trước: ${arrow(me0[0] - me1[0])}` : '', tone: 'pri' } : null,
    me0 ? { l: 'Hạng mới nhất', v: `${me0[1]}`, s: me1 ? (me1[1] - me0[1] > 0 ? `<span class="good">▲ lên ${me1[1] - me0[1]}</span>` : me1[1] - me0[1] < 0 ? `<span class="bad">▼ xuống ${me0[1] - me1[1]}</span>` : 'giữ nguyên') : '' } : null,
    { l: 'Đơn vị theo dõi', v: fmtInt(ids.length), s: 'gồm đơn vị của tôi' },
  ]) + `<div class="card"><div class="between"><h2>Điểm, hạng theo ngày · ${esc(p.label)}</h2><button class="btn sm noprint" id="chgX">⤓ Excel</button></div>
    <div class="small muted">App ghi lại số liệu mỗi ngày bạn mở. Bản APK sẽ tự kiểm tra hằng ngày.</div></div>
    <div class="card scroll"><table><tr><th class="l">Ngày</th>${ids.map(id => `<th>${esc(shortName(names[id] || id))}</th>`).join('')}</tr>
    ${days.map(d => `<tr><td class="l">${d.split('-').reverse().join('/')}</td>${ids.map(id => `<td>${h[d][id] ? `${fmt(h[d][id][0])} <span class="muted">#${h[d][id][1]}</span>` : '–'}</td>`).join('')}</tr>`).join('')}</table></div>`;
  $('#chgX').onclick = () => download(`bien-dong-${p.id}.csv`, csv([['Ngày', ...ids.flatMap(id => [(names[id] || id) + ' - điểm', 'hạng'])], ...days.map(d => [d, ...ids.flatMap(id => h[d][id] || ['', ''])])]));
};

/* ----- Báo cáo đơn vị ----- */
V.report = async () => `<div id="rp">${loading()}</div>`;
V.report.after = async (args) => {
  const id = args[0] || S.cfg.unitId, p = curPeriod(), el = $('#rp');
  if (!id) { el.innerHTML = '<div class="card">Hãy chọn đơn vị của bạn ở Trang chủ.</div>'; return; }
  try {
    const P = await getProvinces(p); let me = P.list.find(x => x.id === id), peers = P.list;
    if (!me) { const U = await getUnits(S.cfg.provinceId, p); me = U.all.find(x => x.id === id); peers = me ? U[me.kind === 'COMMUNE' ? 'commune' : 'agency'] : []; }
    const det = unitDetail(p.id, id); const sg = det ? suggestions(det) : [];
    const name = me?.name || S.bochi?.unitIndex?.[id]?.[1] || '';
    el.innerHTML = `<div class="row noprint" style="margin-bottom:8px"><button class="btn sm" onclick="print()">⎙ In / Lưu PDF</button><button class="btn ghost sm" id="rpX">⤓ Excel đầy đủ</button></div>
      <div class="card"><div class="tiny muted">BÁO CÁO KẾT QUẢ BỘ CHỈ SỐ PHỤC VỤ NGƯỜI DÂN, DOANH NGHIỆP</div><h2 style="font-size:20px;margin-top:4px">${esc(name)}</h2>
      <div class="small">Kỳ: ${esc(p.label)} · Ngày lập: ${new Date().toLocaleDateString('vi-VN')}</div>
      ${me ? `<div class="stats" style="margin-top:10px"><div class="stat"><div class="tiny muted">Tổng điểm</div><div class="v">${fmt(me.score)}</div></div><div class="stat"><div class="tiny muted">Xếp hạng</div><div class="v">${me.rank}/${peers.length}</div></div><div class="stat"><div class="tiny muted">Trung bình cùng cấp</div><div class="v">${fmt(peers.reduce((a, x) => a + x.score, 0) / peers.length)}</div></div></div>` : ''}</div>
      ${det ? `<div class="card"><h2>Điểm theo nhóm chỉ số</h2><div class="scroll"><table><tr><th class="l">Nhóm</th><th>Điểm</th><th>Tối đa</th><th>Tỷ lệ</th></tr>${det.groups.map(g => `<tr><td class="l">${esc(g.label)}</td><td>${fmt(g.s)}</td><td>${fmt(g.mx)}</td><td>${fmt(g.mx ? g.s / g.mx * 100 : 0, 1)}%</td></tr>`).join('')}</table></div></div>
      <div class="card"><h2>Chỉ tiêu cần cải thiện</h2>${sg.length ? `<div class="scroll"><table><tr><th class="l">Chỉ tiêu</th><th>Hiện tại</th><th>Mất điểm</th><th>Cần thêm</th></tr>${sg.map(m => `<tr><td class="l" style="white-space:normal">${esc(m.name)}</td><td>${m.den ? `${fmtInt(m.num)}/${fmtInt(m.den)}` : '–'}</td><td class="bad">${fmt(m.lost)}</td><td>${m.need != null ? fmtInt(m.need) : '–'}</td></tr>`).join('')}</table></div>` : 'Không có.'}</div>` : (S.bochi ? '' : needBochi())}
      <div class="tiny muted">Nguồn: Cổng Dịch vụ công quốc gia${det ? '; chi tiết chỉ tiêu từ bochiso766.com' : ''}.</div>`;
    $('#rpX').onclick = () => {
      const rows = [['Đơn vị', name], ['Kỳ', p.label], ['Tổng điểm', me?.score], ['Xếp hạng', me ? `${me.rank}/${peers.length}` : ''], [], ['Nhóm', 'Chỉ tiêu', 'Tử số', 'Mẫu số', 'Tỷ lệ %', 'Điểm', 'Tối đa', 'Mất điểm']];
      det?.groups.forEach(g => g.metrics.forEach(m => rows.push([g.label, m.name, m.num, m.den, m.ratio, m.s, m.mx, m.app && m.s != null ? Math.round((m.mx - m.s) * 100) / 100 : ''])));
      download(`bao-cao-${shortName(name).replace(/\s+/g, '-')}-${p.id}.csv`, csv(rows));
    };
  } catch (e) { el.innerHTML = errBox(e); }
};

/* ----- Mục tiêu ----- */
V.goals = async () => `<div id="gl">${loading()}</div>`;
V.goals.after = async () => {
  const p = curPeriod(), el = $('#gl'); const key = `${p.id}:${S.cfg.unitId}`;
  const g = S.goals[key] || (S.goals[key] = { score: null, rank: null, due: '', todos: [] });
  let me = null;
  try {
    if (S.cfg.unitId) {
      if (S.cfg.unitId === S.cfg.provinceId) me = (await getProvinces(p)).list.find(x => x.id === S.cfg.unitId);
      else me = (await getUnits(S.cfg.provinceId, p)).all.find(x => x.id === S.cfg.unitId);
    }
  } catch { }
  const save = () => store.set('goals', S.goals);
  const draw = () => {
    const pct = g.score && me ? Math.min(100, me.score / g.score * 100) : 0;
    el.innerHTML = `<div class="card"><h2>Mục tiêu ${esc(p.label)}</h2><div class="small muted">${esc(S.cfg.unitName || 'Chưa chọn đơn vị')}</div>
      <div class="row wrap" style="margin-top:10px"><label class="small">Điểm mục tiêu <input id="gS" type="number" step="0.01" value="${g.score ?? ''}" style="width:100px"></label>
      <label class="small">Hạng mục tiêu <input id="gR" type="number" value="${g.rank ?? ''}" style="width:80px"></label>
      <label class="small">Hạn <input id="gD" type="date" value="${g.due || ''}"></label></div>
      ${me && g.score ? `<div style="margin-top:10px">${barRow('Tiến độ điểm', me.score, g.score, me.score >= g.score ? 'Đã đạt mục tiêu 🎉' : `Còn thiếu ${fmt(g.score - me.score)} điểm`)}</div>` : ''}
      ${me && g.rank ? `<div class="small">Hạng hiện tại ${me.rank} ${me.rank <= g.rank ? '<b class="good">— đã đạt</b>' : `<span class="muted">— cần lên ${me.rank - g.rank} hạng</span>`}</div>` : ''}
      ${g.due ? `<div class="small muted">Còn ${Math.ceil((new Date(g.due) - new Date()) / 864e5)} ngày đến hạn.</div>` : ''}</div>
      <div class="card"><h2>Việc cần làm</h2>${g.todos.map((t, i) => `<div class="todo"><input type="checkbox" data-tk="${i}" ${t.done ? 'checked' : ''}><span class="grow" style="${t.done ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(t.text)}</span><button class="star" data-tx="${i}">✕</button></div>`).join('') || '<div class="small muted">Chưa có việc. Thêm từ màn Gợi ý cải thiện hoặc nhập dưới đây.</div>'}
      <div class="row" style="margin-top:8px"><input id="gT" class="grow" placeholder="Thêm việc…"><button class="btn sm" id="gA">Thêm</button></div></div>`;
    $('#gS').onchange = e => { g.score = parseFloat(e.target.value) || null; save(); draw(); };
    $('#gR').onchange = e => { g.rank = parseInt(e.target.value) || null; save(); draw(); };
    $('#gD').onchange = e => { g.due = e.target.value; save(); draw(); };
    $('#gA').onclick = () => { const v = $('#gT').value.trim(); if (v) { g.todos.push({ text: v, done: false }); save(); draw(); } };
    el.onclick = e => { const k = e.target.dataset.tk, x = e.target.dataset.tx; if (k != null) { g.todos[k].done = e.target.checked; save(); draw(); } if (x != null) { g.todos.splice(x, 1); save(); draw(); } };
  };
  draw();
};
async function addTodo(text) {
  const key = `${curPeriod().id}:${S.cfg.unitId}`;
  const g = S.goals[key] || (S.goals[key] = { score: null, rank: null, due: '', todos: [] });
  g.todos.push({ text, done: false }); await store.set('goals', S.goals); toast('Đã thêm vào Việc cần làm');
}

/* ----- Thông báo ----- */
V.inbox = async () => {
  setTimeout(async () => { S.inbox.forEach(x => x.read = true); await store.set('inbox', S.inbox); updateDot(); }, 800);
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  return `<div class="card tint"><h2>🔔︎ Nhận thông báo khi đơn vị đổi hạng</h2><div class="small">Mỗi lần app tải số liệu mới, đơn vị của bạn, tỉnh của bạn và các đơn vị theo dõi đổi điểm hay đổi hạng sẽ được ghi ở đây.</div>
    <div class="row" style="margin-top:8px"><label class="small"><input type="checkbox" id="nfy" ${S.cfg.notify ? 'checked' : ''}> Hiện thông báo của trình duyệt</label><span class="tiny muted">(${perm === 'granted' ? 'đã cho phép' : perm === 'denied' ? 'trình duyệt đang chặn' : perm === 'unsupported' ? 'không hỗ trợ' : 'chưa cho phép'})</span></div></div>
    <div class="card"><div class="between"><h2>Hộp thông báo</h2>${S.inbox.length ? '<button class="btn ghost sm" id="clrIn">Xoá hết</button>' : ''}</div>
    ${S.inbox.map(x => `<div class="metric" data-go="#/unit/${x.id}" style="cursor:pointer"><div class="small"><b class="${x.up ? 'good' : 'bad'}">${x.up ? '▲' : '▼'}</b> ${esc(x.text)}</div><div class="tiny muted">${new Date(x.at).toLocaleString('vi-VN')}</div></div>`).join('') || '<div class="empty">Chưa có thông báo.</div>'}</div>`;
};
V.inbox.after = () => {
  $('#nfy').onchange = async e => {
    S.cfg.notify = e.target.checked;
    if (S.cfg.notify && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    await saveCfg(); route();
  };
  $('#clrIn') && ($('#clrIn').onclick = async () => { S.inbox = []; await store.set('inbox', []); route(); });
};

/* ----- Đồng bộ bochiso766 ----- */
V.sync = () => {
  const b = S.bochi;
  const det = b?.details ? Object.keys(b.details) : [];
  const nm = id => shortName(b?.unitIndex?.[id]?.[1] || '');
  return `<div class="card ${b ? '' : 'tint'}"><h2>Trạng thái</h2>${b ? `<div class="small">Đã có dữ liệu <b>${esc(b.province?.name || '')}</b> · ${Object.keys(b.snaps).length} kỳ · ${b.units.length} đơn vị · chi tiết theo thủ tục: <b>${det.length || (b.ledger ? 1 : 0)} đơn vị</b><br><span class="muted">Đồng bộ lúc ${new Date(b.at).toLocaleString('vi-VN')}</span></div>
    ${det.length ? `<details style="margin-top:8px"><summary class="small"><b>Xem các đơn vị đã có chi tiết</b></summary><div class="row wrap" style="margin-top:6px">${det.map(id => `<span class="tag" title="${Object.keys(b.details[id].per).length} kỳ">${esc(shortName(b.unitIndex[id]?.[1] || id))}${(b.leaders || []).some(l => l.unit === id) ? ' 🥇' : ''}</span>`).join('')}</div><div class="tiny muted" style="margin-top:4px">🥇 = đứng đầu ở ít nhất một nhóm hoặc chỉ tiêu</div></details>` : ''}` : '<div class="small">Chưa có dữ liệu chi tiết chỉ tiêu.</div>'}</div>
  <div class="card"><h2>Đơn vị lấy chi tiết</h2>
    <div class="small muted" style="margin-bottom:8px">Mỗi lần đồng bộ, dấu trang lấy <b>đủ chi tiết mọi kỳ</b> (theo thủ tục, dịch vụ công trực tuyến, phí/lệ phí, dữ liệu dân cư) cho: đơn vị của bạn, các đơn vị dưới đây, và <b>tự động thêm các đơn vị đứng đầu</b> ở 6 nhóm và từng chỉ tiêu. Lấy chậm, tối đa 3 lượt cùng lúc, nên mất vài phút.</div>
    <div class="row wrap" id="dlist">${[S.cfg.unitId, ...(S.cfg.detailUnits || [])].filter(Boolean).map((id, i) => `<span class="tag" style="font-size:13px;padding:5px 10px">${esc(i === 0 ? '★ ' + (S.cfg.unitName || '') : nm(id) || id)}${i ? ` <button class="star" style="min-width:24px;min-height:24px;font-size:13px" data-rmdetail="${id}" aria-label="Bỏ">✕</button>` : ''}</span>`).join('')}</div>
    <div style="max-width:420px;margin-top:10px"><div class="combo" id="addDetail"></div></div></div>
  <div class="card"><h2>Cách lấy dữ liệu (máy tính)</h2>
    <ol class="small" style="padding-left:18px;line-height:1.8">
      <li>Kéo nút vàng này lên <b>thanh dấu trang</b> của trình duyệt (chỉ làm một lần): <a class="bm" href="${BOOKMARKLET}" onclick="event.preventDefault();toast('Hãy KÉO nút này lên thanh dấu trang, đừng bấm ở đây')">Gửi về Trợ lý 766</a></li>
      <li>Bấm <button class="btn sm" id="openB">Mở bochiso766.com</button> và đăng nhập bằng Gmail của bạn.</li>
      <li>Khi đã thấy bảng điều khiển bochiso766, bấm dấu trang <b>Gửi về Trợ lý 766</b>. Dữ liệu tự chuyển về đây.</li>
    </ol>
    <div class="small muted">Nếu trang đăng nhập Google làm mất liên kết giữa hai tab, dấu trang sẽ tải về một tệp <code>.json</code>: hãy nạp ở mục bên dưới. Hoặc sau khi đăng nhập xong, bấm lại "Mở bochiso766.com" rồi bấm dấu trang lần nữa.</div></div>
  <div class="card"><h2>Nạp tệp dữ liệu</h2><input type="file" id="fileIn" accept=".json,application/json"></div>
  <details class="card"><summary><b>Cách khác: dán mã vào Console</b></summary><div class="small muted" style="margin:6px 0">Trên tab bochiso766.com, nhấn F12 › Console, dán đoạn mã dưới đây rồi Enter.</div>
    <textarea class="code" readonly id="codeTa">(${esc(bochiBookmarklet.toString())})()</textarea><button class="btn sm" id="copyC">Sao chép mã</button></details>
  ${b ? '<button class="btn ghost sm" id="delB">Xoá dữ liệu bochiso766 khỏi máy</button>' : ''}
  <p class="tiny muted">Dữ liệu chỉ được lưu trên máy của bạn (IndexedDB của trình duyệt), không gửi tới máy chủ nào khác. Bản APK sẽ mở bochiso766 ngay trong app và tự lấy dữ liệu sau khi bạn đăng nhập.</p>`;
};
V.sync.after = async () => {
  /* thêm/bớt đơn vị lấy chi tiết */
  try {
    let items = [];
    if (S.bochi) items = S.bochi.units.filter(u => u[2] === 'COMMUNE' || u[2] === 'PROVINCE').map(u => ({ v: u[0], t: shortName(u[1]), g: u[2] === 'COMMUNE' ? 'Xã, phường' : 'Sở, ngành' }));
    else if (S.cfg.provinceId) { const U = await getUnits(S.cfg.provinceId, PERIODS[0]); items = U.all.map(u => ({ v: u.id, t: shortName(u.name), g: u.kind === 'COMMUNE' ? 'Xã, phường' : 'Sở, ngành' })); }
    items.sort((a, b) => (a.g + a.t).localeCompare(b.g + b.t, 'vi'));
    combo($('#addDetail'), { items, value: null, placeholder: '+ Gõ tên đơn vị để thêm…', ariaLabel: 'Thêm đơn vị lấy chi tiết', onPick: async x => { const L = S.cfg.detailUnits || (S.cfg.detailUnits = []); if (!L.includes(x.v) && x.v !== S.cfg.unitId) L.push(x.v); await saveCfg(); route(); } });
  } catch { }
  $('#dlist').onclick = async e => { const r = e.target.closest('[data-rmdetail]'); if (!r) return; S.cfg.detailUnits = (S.cfg.detailUnits || []).filter(i => i !== r.dataset.rmdetail); await saveCfg(); route(); };
  $('#openB').onclick = () => { const w = window.open(BOCHI + (S.cfg.unitId ? '#tl766=' + S.cfg.unitId + ((S.cfg.detailUnits || []).length ? '&d=' + S.cfg.detailUnits.join(',') : '') : ''), 'bochiso766'); if (!w) toast('Trình duyệt chặn cửa sổ mới — hãy cho phép popup'); };
  $('#fileIn').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await acceptBochi(JSON.parse(await f.text()), 'từ tệp'); } catch (er) { toast('Đồng bộ thất bại: tệp không đọc được (' + er.message + ')', 5000, 'err'); } };
  $('#copyC').onclick = () => { navigator.clipboard?.writeText($('#codeTa').value).then(() => toast('Đã sao chép')); };
  $('#delB') && ($('#delB').onclick = async () => { if (!confirm('Xoá dữ liệu bochiso766 đã lưu trên máy này?')) return; S.bochi = null; await store.del('bochi'); route(); });
};

/* ----- Tài khoản ----- */
V.settings = () => `<div class="card"><h2>Đơn vị của bạn</h2><div class="small" style="margin-bottom:8px">${S.cfg.unitName ? `<b>${esc(S.cfg.unitName)}</b> — ${esc(S.cfg.provinceName)}` : 'Chưa chọn'}</div><div id="picker"></div></div>
  <div class="card"><h2>Dữ liệu chi tiết</h2><div class="small">${S.bochi ? `bochiso766: ${esc(S.bochi.province?.name || '')}, đồng bộ ${new Date(S.bochi.at).toLocaleString('vi-VN')}` : 'Chưa đồng bộ bochiso766.'}</div><a class="btn sm" href="#/sync" style="margin-top:8px">Đồng bộ bochiso766</a></div>
  <div class="card"><h2>Giao diện</h2><div class="seg" style="margin:0">${[['', 'Theo máy'], ['light', 'Sáng'], ['dark', 'Tối']].map(([k, l]) => `<button class="${(S.cfg.theme || '') === k ? 'on' : ''}" data-theme="${k}">${l}</button>`).join('')}</div></div>
  <div class="card"><h2>Dữ liệu trên máy</h2><button class="btn ghost sm" id="wipe">Xoá toàn bộ dữ liệu app</button></div>
  <p class="tiny muted">Trợ lý Chỉ số 766 · bản web chạy thử. Số liệu công khai từ Cổng Dịch vụ công quốc gia; chi tiết chỉ tiêu từ bochiso766.com theo tài khoản của bạn.</p>`;
V.settings.after = () => {
  unitPicker('#picker');
  $('#wipe').onclick = async () => { if (!confirm('Xoá toàn bộ cài đặt, lịch sử, mục tiêu và dữ liệu đã tải?')) return; await store.clear(); location.hash = '#/intro'; location.reload(); };
};
function applyTheme() { if (S.cfg.theme) document.documentElement.dataset.theme = S.cfg.theme; else delete document.documentElement.dataset.theme; }

/* ================= ĐIỀU HƯỚNG ================= */
const TITLES = { leaders: 'So với đơn vị đứng đầu', quick: 'Báo cáo nhanh', home: 'Trang chủ', tools: 'Công cụ', rank: 'Xếp hạng', unit: 'Tổng quan', group: 'Nhóm chỉ tiêu', tthc: 'Phân tích theo thủ tục', sim: 'Mô phỏng kịch bản', suggest: 'Gợi ý cải thiện', compare: 'So sánh đơn vị', heatmap: 'Bảng màu & so sánh đơn vị', provreport: 'Báo cáo hạng các tỉnh', changes: 'Bảng biến động', report: 'Báo cáo đơn vị', goals: 'Mục tiêu, việc cần làm', inbox: 'Thông báo', sync: 'Đồng bộ bochiso766', settings: 'Tài khoản', intro: 'Giới thiệu' };
const ROOTS = ['leaders', 'quick', 'home', 'tools', 'rank', 'inbox', 'settings', 'unit', 'tthc', 'sim', 'suggest', 'compare', 'heatmap', 'provreport', 'changes', 'report', 'goals', 'sync'];
const SUBS = {
  quick: 'Toàn cảnh điểm, hạng, nhóm chỉ tiêu và việc ưu tiên của đơn vị trên một trang',
  home: 'Điểm, thứ hạng và việc nên làm của đơn vị bạn', rank: 'Tỉnh/thành, xã/phường, sở/ngành theo tổng điểm hoặc từng nhóm chỉ số',
  tthc: 'Thủ tục nào làm mất điểm của đơn vị', sim: 'Điểm, hạng dự kiến khi thêm hồ sơ theo từng chỉ tiêu', suggest: 'Chỉ tiêu mất điểm và số hồ sơ cần thêm',
  compare: 'Đặt 2–10 đơn vị cạnh nhau theo từng nhóm chỉ số', heatmap: 'Điểm, hạng từng nhóm của mọi đơn vị và mức tăng/giảm so với mốc chọn', provreport: 'Thứ hạng 34 tỉnh/thành qua từng tháng',
  changes: 'Điểm, hạng của đơn vị bạn và đơn vị theo dõi qua từng ngày', report: 'In hoặc lưu PDF cho cuộc họp, xuất Excel đầy đủ', goals: 'Đặt mục tiêu kỳ và theo dõi việc cần làm',
  inbox: 'Đổi điểm, đổi hạng của đơn vị bạn theo dõi', sync: 'Đăng nhập bochiso766.com bằng Gmail để lấy chi tiết chỉ tiêu', settings: 'Đơn vị của bạn, giao diện, dữ liệu trên máy', tools: 'Tất cả công cụ phân tích và báo cáo',
};
const NAV = [
  ['Tổng quan', [['home', '⌂', 'Trang chủ'], ['unit/me', '◔', 'Tổng quan đơn vị', 'unit group'], ['changes', '☷', 'Biến động theo ngày']]],
  ['Xếp hạng', [['quick', '⚡', 'Báo cáo nhanh'], ['rank', '🏆', 'Bảng xếp hạng'], ['heatmap', '▦', 'Bảng màu & so sánh', 'compare'], ['provreport', '▤', 'Hạng các tỉnh theo tháng']]],
  ['Phân tích', [['leaders', '🥇', 'So với đơn vị đứng đầu'], ['tthc', '☰', 'Phân tích theo thủ tục'], ['sim', '⚖︎', 'Mô phỏng kịch bản'], ['suggest', '💡︎', 'Gợi ý cải thiện']]],
  ['Báo cáo', [['report', '⎙', 'Báo cáo đơn vị'], ['goals', '◎', 'Mục tiêu, việc cần làm'], ['inbox', '🔔︎', 'Thông báo']]],
  ['Hệ thống', [['sync', '⟳', 'Đồng bộ bochiso766'], ['settings', '⚙︎', 'Tài khoản, cài đặt']]],
];
function buildNav() {
  $('#nav').innerHTML = NAV.map(([sec, items]) => `<div class="navsec">${sec}</div>` + items.map(([h, i, l, also]) =>
    `<a href="#/${h}" data-nav="${h.split('/')[0]}" ${also ? `data-also="${also}"` : ''} title="${l}"><span class="ic">${i}</span><span class="lb">${l}</span>${h === 'inbox' ? '<b class="dot" id="inboxDot" hidden></b>' : ''}</a>`).join('')).join('');
  $('#moreList').innerHTML = NAV.map(([sec, items]) => `<div class="navsec">${sec}</div><div class="moregrid">` + items.map(([h, i, l, also]) =>
    `<a href="#/${h}" data-nav="${h.split('/')[0]}" ${also ? `data-also="${also}"` : ''}><span class="ic">${i}</span>${l}</a>`).join('') + '</div>').join('');
}
function sideFoot() {
  const b = S.bochi;
  $('#sideFoot').innerHTML = `<div class="sidecard"><div class="tiny muted">Đơn vị của tôi</div><b class="small">${esc(S.cfg.unitName || 'Chưa chọn')}</b><div class="tiny muted">${esc(shortName(S.cfg.provinceName || ''))}</div></div>
    <div class="sidecard ${b ? '' : 'warnbox'}"><div class="tiny muted">Dữ liệu bochiso766</div>${b ? `<b class="small">${esc(shortName(b.province?.name || ''))}</b><div class="tiny muted">Đồng bộ ${new Date(b.at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</div>` : '<b class="small">Chưa đồng bộ</b>'}
    <a class="btn sm" href="#/sync" style="margin-top:6px;width:100%;justify-content:center">⟳ Đồng bộ</a></div>`;
  const per = curPeriod().label;
  $('#ctx').innerHTML = `<span>⚲</span> ${esc(S.cfg.unitName || 'Chưa chọn đơn vị')} · ${esc(per)}`;
}
function setTitle(t) { $('#title').textContent = t; }
function setSub(h) { $('#subtitle').innerHTML = h; }
function setActs(h) { $('#headActs').innerHTML = h; }
const openSide = on => { document.body.classList.toggle('sideopen', on); if (on) openSheet(null); };
function openSheet(id) { // id: 'filters' | 'moreSheet' | null
  ['filters', 'moreSheet'].forEach(k => $('#' + k).classList.toggle('open', k === id));
  document.body.classList.toggle('sheetopen', !!id);
}
function setCollapsed(on) { document.body.classList.toggle('navmini', on); $('#collapseBtn').textContent = on ? '»' : '«'; $('#collapseBtn').title = on ? 'Mở rộng menu' : 'Thu gọn menu'; }
/* đang ở khổ điện thoại? (khớp với mốc 767px trong CSS) */
const isPhone = () => matchMedia('(max-width: 767px)').matches;
/* vẽ lại phần phụ thuộc khổ màn hình (bảng ↔ thẻ, biểu đồ) khi đổi kích thước */
let redrawFns = []; let _rz;
function onResize(fn) { redrawFns.push(fn); }
window.addEventListener('resize', () => { clearTimeout(_rz); _rz = setTimeout(() => redrawFns.forEach(f => { try { f(); } catch { } }), 180); });
/* ---------- ô chọn có gõ để tìm (không phân biệt dấu) ---------- */
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
function combo(el, { items, value, placeholder = 'Gõ để tìm…', onPick, ariaLabel = '' }) {
  const cur = items.find(x => x.v === value);
  el.innerHTML = `<input class="cbin" type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" spellcheck="false" aria-label="${esc(ariaLabel)}" placeholder="${esc(placeholder)}" value="${esc(cur ? cur.t : '')}"><button type="button" class="cbx" tabindex="-1" aria-label="Mở danh sách">▾</button><ul class="cblist" role="listbox" hidden></ul>`;
  const inp = el.querySelector('input'), ul = el.querySelector('ul');
  let shown = [], hi = 0, open = false;
  const render = q => {
    const nq = norm(q).trim();
    shown = items.filter(x => !nq || norm(x.t).includes(nq) || (x.k && norm(x.k).includes(nq))).slice(0, 120);
    hi = Math.max(0, shown.findIndex(x => x.v === value)); if (nq) hi = 0;
    let g = null;
    ul.innerHTML = shown.length ? shown.map((x, i) => { const head = x.g && x.g !== g ? `<li class="cbg" role="presentation">${esc(x.g)}</li>` : ''; g = x.g; return head + `<li role="option" data-i="${i}" class="${i === hi ? 'hi' : ''} ${x.v === value ? 'sel' : ''}" aria-selected="${x.v === value}"><span>${esc(x.t)}</span>${x.s ? `<small>${x.s}</small>` : ''}</li>`; }).join('')
      : '<li class="cbg">Không tìm thấy — thử gõ không dấu, ví dụ "thinh minh"</li>';
  };
  const show = () => { open = true; ul.hidden = false; inp.setAttribute('aria-expanded', 'true'); el.classList.add('open'); };
  const hide = () => { open = false; ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); el.classList.remove('open'); const c = items.find(x => x.v === value); inp.value = c ? c.t : ''; };
  const pick = i => { const x = shown[i]; if (!x) return; value = x.v; hide(); inp.blur(); onPick(x); };
  const move = d => { if (!shown.length) return; hi = (hi + d + shown.length) % shown.length; ul.querySelectorAll('[data-i]').forEach(li => li.classList.toggle('hi', +li.dataset.i === hi)); ul.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }); };
  inp.addEventListener('focus', () => { inp.select(); render(''); show(); ul.querySelector('.sel')?.scrollIntoView({ block: 'center' }); });
  inp.addEventListener('input', () => { render(inp.value); show(); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); open ? move(1) : (render(''), show()); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (open) pick(hi); }
    else if (e.key === 'Escape') { e.stopPropagation(); hide(); inp.blur(); }
  });
  inp.addEventListener('blur', () => setTimeout(() => { if (open) hide(); }, 160));
  ul.addEventListener('mousedown', e => e.preventDefault());
  ul.addEventListener('click', e => { const li = e.target.closest('[data-i]'); if (li) pick(+li.dataset.i); });
  el.querySelector('.cbx').addEventListener('click', () => { open ? hide() : inp.focus(); });
}
/* thanh lọc trên cùng: tỉnh, đơn vị, kỳ — đổi ở đây là đổi "đơn vị của tôi" */
let filterKey = '';
async function fillFilters(force) {
  const key = S.cfg.provinceId + '|' + S.cfg.unitId + '|' + S.cfg.period;
  if (!force && key === filterKey) return; filterKey = key;
  try {
    const P = await getProvinces(PERIODS[0]);
    combo($('#fProv'), {
      ariaLabel: 'Tỉnh/thành phố', placeholder: 'Gõ tên tỉnh/thành…', value: S.cfg.provinceId,
      items: P.list.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(x => ({ v: x.id, t: shortName(x.name), s: `hạng ${x.rank} · ${fmt(x.score)}` })),
      onPick: async x => { S.cfg.provinceId = x.v; S.cfg.provinceName = x.t; S.cfg.unitId = x.v; S.cfg.unitName = 'Cấp tỉnh: ' + x.t; await onUnitChanged(); toast('Đã chọn ' + x.t + ' — gõ tên đơn vị ở ô bên cạnh', 3500); },
    });
    if (!S.cfg.provinceId) { $('#fUnit').innerHTML = '<input class="cbin" disabled placeholder="Chọn tỉnh trước">'; return; }
    const U = await getUnits(S.cfg.provinceId, PERIODS[0]);
    const by = (a, b) => a.name.localeCompare(b.name, 'vi');
    combo($('#fUnit'), {
      ariaLabel: 'Cơ quan, đơn vị', placeholder: 'Gõ tên xã, phường, sở…', value: S.cfg.unitId,
      items: [{ v: S.cfg.provinceId, t: 'Cấp tỉnh (toàn tỉnh)', k: S.cfg.provinceName },
        ...U.commune.slice().sort(by).map(x => ({ v: x.id, t: shortName(x.name), g: 'Xã, phường', s: `hạng ${x.rank} · ${fmt(x.score)}` })),
        ...U.agency.slice().sort(by).map(x => ({ v: x.id, t: shortName(x.name), g: 'Sở, ngành', s: `hạng ${x.rank} · ${fmt(x.score)}` }))],
      onPick: async x => { S.cfg.unitId = x.v; S.cfg.unitName = x.v === S.cfg.provinceId ? 'Cấp tỉnh: ' + S.cfg.provinceName : x.t; await onUnitChanged(); },
    });
  } catch { filterKey = ''; }
}
async function onUnitChanged() {
  await saveCfg(); sideFoot(); fillFilters(true);
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  if (name === 'unit') location.hash = '#/unit/me';
  else if (name === 'group') location.hash = `#/group/${S.cfg.unitId}/${args[1] || ''}`;
  else if (['sim', 'suggest', 'report', 'tthc'].includes(name) && args[0]) location.hash = '#/' + name;
  else route();
}
let routeSeq = 0;
async function route() {
  const seq = ++routeSeq;
  let [name, ...args] = (location.hash.replace(/^#\/?/, '') || (S.cfg.introDone ? 'home' : 'intro')).split('/');
  if (!V[name]) name = 'home';
  if (name === 'compare' && S.bochi) { location.replace('#/heatmap/WATCH'); return; } /* so sánh đơn vị đã gộp vào Bảng màu */
  openSide(false); openSheet(null); redrawFns = [];
  document.body.classList.toggle('isintro', name === 'intro');
  setTitle(TITLES[name] || ''); setSub(SUBS[name] || ''); setActs('');
  $('#backBtn').hidden = ROOTS.includes(name) || name === 'intro';
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === name || (a.dataset.also || '').split(' ').includes(name)));
  if (name !== 'intro') { sideFoot(); fillFilters(); }
  const html = name === 'intro' ? V.intro(args, +(args[0] || 0)) : await V[name](args);
  if (seq !== routeSeq) return;
  $('#view').innerHTML = html; window.scrollTo(0, 0);
  if (V[name].after) await V[name].after(args);
}

/* sự kiện chung */
document.addEventListener('click', async e => {
  const w = e.target.closest('[data-watch]');
  if (w) {
    e.stopPropagation(); const id = w.dataset.watch; const L = S.cfg.watch;
    if (L.includes(id)) L.splice(L.indexOf(id), 1); else { if (L.length >= 9) return toast('Tối đa 9 đơn vị theo dõi'); L.push(id); }
    await saveCfg(); w.classList?.toggle('on', L.includes(id)); if (w.classList.contains('star')) w.textContent = L.includes(id) ? '★' : '☆'; else route();
    return;
  }
  const t = e.target.closest('[data-addtodo]'); if (t) return addTodo(t.dataset.addtodo);
  const ad = e.target.closest('[data-adddetail]');
  if (ad) { const L = S.cfg.detailUnits || (S.cfg.detailUnits = []); if (!L.includes(ad.dataset.adddetail)) L.push(ad.dataset.adddetail); await saveCfg(); toast(`Đã thêm vào danh sách lấy chi tiết (${L.length} đơn vị). Hãy đồng bộ lại để tải.`, 4000, 'ok'); return; }
  const sm = e.target.closest('[data-setme]');
  if (sm) { S.cfg.unitId = sm.dataset.setme; S.cfg.provinceId = sm.dataset.pid || S.cfg.provinceId; const n = await store.get('names') || {}; S.cfg.unitName = shortName(n[S.cfg.unitId] || ''); await saveCfg(); sideFoot(); fillFilters(true); toast('Đã đặt làm đơn vị của bạn'); return; }
  const th = e.target.closest('[data-theme]'); if (th) { S.cfg.theme = th.dataset.theme; await saveCfg(); applyTheme(); route(); return; }
  const a = e.target.closest('[data-act="introDone"]'); if (a) { S.cfg.introDone = true; await saveCfg(); }
  const g = e.target.closest('[data-go]'); if (g && !e.target.closest('a,button:not([data-go]),input,select')) { location.hash = g.dataset.go; }
});
$('#backBtn').onclick = () => history.length > 1 ? history.back() : (location.hash = '#/home');
$('#periodSel').onchange = async e => { S.cfg.period = e.target.value; await saveCfg(); route(); };
$('#menuBtn').onclick = () => openSide(true);
$('#moreBtn').onclick = e => { e.preventDefault(); openSheet('moreSheet'); };
$('#filterBtn').onclick = () => openSheet('filters');
$('#ctx').onclick = () => openSheet('filters');
$('#filterDone').onclick = () => openSheet(null);
$('#scrim').onclick = () => { openSide(false); openSheet(null); };
document.addEventListener('click', e => { if (e.target.closest('[data-close-sheet]')) openSheet(null); if (e.target.closest('[data-close-modal]')) closeModal(); });
$('#modalClose').onclick = closeModal;
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); }); // bấm ra ngoài khung
document.addEventListener('keydown', e => { if (e.key === 'Escape') { openSide(false); openSheet(null); } });
$('#collapseBtn').onclick = async () => { S.cfg.navMini = !S.cfg.navMini; setCollapsed(S.cfg.navMini); await saveCfg(); };
$('#themeBtn').onclick = async () => {
  const dark = S.cfg.theme ? S.cfg.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  S.cfg.theme = dark ? 'light' : 'dark'; applyTheme(); await saveCfg(); toast(dark ? 'Đã chuyển giao diện sáng' : 'Đã chuyển giao diện tối');
};
window.addEventListener('hashchange', route);

/* khởi động */
(async function init() {
  const cfg = await store.get('cfg'); if (cfg) Object.assign(S.cfg, cfg);
  S.goals = await store.get('goals') || {}; S.inbox = await store.get('inbox') || [];
  const b = await store.get('bochi'); if (b) S.bochi = indexBochi(b);
  if (!PERIODS.some(p => p.id === S.cfg.period)) S.cfg.period = PERIODS[0].id;
  $('#periodSel').innerHTML = PERIODS.map(p => `<option value="${p.id}" ${p.id === S.cfg.period ? 'selected' : ''}>${p.label}</option>`).join('');
  buildNav(); setCollapsed(!!S.cfg.navMini); applyTheme(); updateDot(); route();
})();
