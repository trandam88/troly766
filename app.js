/* Trợ lý Chỉ số 766 — bản web chạy thử.
 * Nguồn công khai: Cổng DVCQG (dichvucong.gov.vn) — xếp hạng tỉnh, đơn vị.
 * Nguồn chi tiết: bochiso766.com (người dùng tự đăng nhập, dữ liệu chuyển sang bằng nút dấu trang).
 */
'use strict';

const DVCQG = 'https://dichvucong.gov.vn/api/v1/reporting/evaluation/service-results';
const BOCHI = 'https://bochiso766.com/';

/* ---------- tiện ích ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 2) => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('vi-VN', { maximumFractionDigits: d });
const fmtInt = n => n == null ? '–' : Math.round(n).toLocaleString('vi-VN');
const sign = (n, d = 2) => n == null ? '' : (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n), d);
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD theo giờ máy
const shortName = s => String(s || '').replace(/^UBND\s+/i, '');
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, ms); }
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
  const get = async u => { const r = await fetch(u, { credentials: 'include' }); if (r.status === 401 || r.status === 403) throw new Error('AUTH'); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  try {
    say('Trợ lý 766: đang lấy bảng điểm…');
    const d = await get('/api/v1/dashboard?fast=true'); const names = {};
    const node = n => [n.departmentId, n.apiScore, n.apiMaxScore, (n.metrics || []).map(m => { names[m.code] = m.name; return [m.code, m.numerator, m.denominator, m.ratio, m.apiScore, m.apiMaxScore, m.extras && m.extras.applicable === false ? 0 : 1]; })];
    const snaps = {};
    for (const k in d.snapshots) {
      const s = d.snapshots[k]; if (!s || !s.datasets || !/:all$/.test(k)) continue;
      snaps[k.replace(/:all$/, '')] = { agg: s.provinceAggregatedScore, groups: s.datasets.map(g => ({ g: g.group, label: g.label, root: g.root ? node(g.root) : null, rows: (g.children || []).map(node) })) };
    }
    /* đơn vị của người dùng: hỏi cửa sổ app (nếu còn liên kết) hoặc đọc từ #tl766=… */
    const op = window.opener && !window.opener.closed ? window.opener : null;
    let unit = (location.hash.match(/tl766=([\w-]+)/) || [])[1] || null;
    if (!unit && op) unit = await new Promise(res => { const h = e => { if (e.data && e.data.type === 'tl766-unit') { removeEventListener('message', h); res(e.data.unitId || null); } }; addEventListener('message', h); op.postMessage({ type: 'tl766-hello' }, '*'); setTimeout(() => res(null), 1500); });
    const root = d.province && d.province.id;
    const yp = (d.periods || []).find(p => p.type === 'year'); const year = yp ? yp.year : new Date().getFullYear();
    const lv = {}; (d.units || []).forEach(u => lv[u.departmentId] = u.departmentLevel);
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
    /* phân tích theo thủ tục: chỉ cho đơn vị của người dùng */
    let ledger = null;
    if (unit && root && lv[unit] && lv[unit] !== 'PROVINCE_TOTAL') {
      say('Trợ lý 766: đang lấy số liệu theo thủ tục…');
      try {
        const f = await get('/api/v1/formality-ledger?root_department_id=' + root + '&unit_id=' + unit + '&period_type=year&year=' + year);
        if (f && f.rows) ledger = { unit, date: f.date, rows: f.rows.map(r => [r.code, r.name, r.field, r.metrics, (r.onlineComponents || []).reduce((o, c) => (o[c.code] = [c.numerator, c.denominator], o), {})]) };
      } catch (e) { if (e.message === 'AUTH') throw e; }
    }
    const out = { v: 2, kind: 'bcs766', at: new Date().toISOString(), year, province: d.province, periods: d.periods, groupOrder: d.groupOrder, groupLabels: d.groupLabels, names, units: (d.units || []).map(u => [u.departmentId, u.departmentName, u.departmentLevel]), snaps, hist, ledger };
    if (op) {
      op.postMessage({ type: 'tl766-sync', data: out }, '*');
      say('Trợ lý 766: đã gửi dữ liệu. Có thể đóng tab này.');
      alert('Đã gửi dữ liệu sang Trợ lý Chỉ số 766. Bạn có thể đóng tab này.');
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
  if (!data || data.kind !== 'bcs766' || !data.snaps || !data.units) { toast('Dữ liệu không hợp lệ'); return false; }
  indexBochi(data);
  S.bochi = data; for (const k in _targets) delete _targets[k];
  await store.set('bochi', data);
  if (data.province && !S.cfg.provinceId) { S.cfg.provinceId = data.province.id; S.cfg.provinceName = data.province.name; await saveCfg(); }
  toast(`Đã nạp dữ liệu bochiso766 (${how}): ${data.province?.name || ''}, ${Object.keys(data.snaps).length} kỳ`);
  route();
  return true;
}
window.addEventListener('message', e => {
  if (e.origin !== 'https://bochiso766.com') return;
  if (e.data && e.data.type === 'tl766-hello' && e.source) e.source.postMessage({ type: 'tl766-unit', unitId: S.cfg.unitId }, 'https://bochiso766.com');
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
const loading = (t = 'Đang tải số liệu…') => `<div class="empty"><span class="spin"></span> ${t}</div>`;
const errBox = e => `<div class="card"><b class="bad">Không tải được số liệu.</b><div class="small muted">${esc(e.message || e)}</div><button class="btn sm" style="margin-top:8px" onclick="route()">Thử lại</button></div>`;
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
    <input id="rkQ" class="grow" placeholder="🔍 Tìm…"></div>
    <div id="rkChg"></div><div id="rkList">${loading()}</div>`;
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
    $('#rkChg').innerHTML = `<div class="card"><h2>Biến động so với hôm trước</h2>${!prev ? '<div class="small muted">Chưa có số liệu hôm trước trên máy này. Mở app mỗi ngày để theo dõi biến động.</div>' : chg.length ? chg.slice(0, 8).map(x => `<div class="between small"><span>${esc(shortName(x.name))}</span><span>${deltaTxt(x, prev[x.id])}</span></div>`).join('') : '<div class="small muted">Chưa có đơn vị nào đổi điểm hay hạng. Cổng thường cập nhật số liệu vào ngày làm việc.</div>'}</div>`;
    const draw = () => {
      const q = $('#rkQ').value.trim().toLowerCase(), g = $('#rkGroup').value;
      let L = list, bg = null;
      if (g.startsWith('b:')) {
        bg = g.slice(2); UI.rkGroup = bg;
        const cg = cohortGroup(p.id, tab === 'commune' ? 'COMMUNE' : 'PROVINCE', bg); const by = {}; cg.forEach(c => by[c.id] = c);
        L = rankList(list.filter(x => by[x.id]).map(x => ({ ...x, gv: by[x.id].score, gmx: by[x.id].mx })), 'gv');
      } else if (g) { UI.rkGroup = null; L = rankList(list.map(x => ({ ...x, gv: x.groups[g].v })), 'gv'); }
      else UI.rkGroup = null;
      const shown = L.filter(x => !q || x.name.toLowerCase().includes(q));
      $('#rkList').innerHTML = srcLine(at, offline) + (bg ? `<div class="tiny muted" style="margin:-4px 0 8px;text-align:center">Xếp theo nhóm <b>${esc(gm(bg).s)}</b> · nguồn bochiso766 · bấm đơn vị để xem chi tiết nhóm</div>` : '') + `<div class="list">${shown.map(x => itemRow(x, {
        me: x.id === S.cfg.unitId || x.id === S.cfg.provinceId, value: g ? x.gv : x.score,
        sub: bg ? `Tổng điểm ${fmt(x.score)} · hạng tổng ${list.find(y => y.id === x.id)?.rank}` : prev?.[x.id] ? `Hôm trước: hạng ${prev[x.id][1]}, ${fmt(prev[x.id][0])} điểm` : '',
        href: tab === 'province' ? `#/rank/commune/${x.id}` : bg ? `#/group/${x.id}/${bg}` : `#/unit/${x.id}/${pid}`,
      })).join('')}</div>` + (shown.length ? '' : '<div class="empty">Không có kết quả</div>');
    };
    $('#rkQ').oninput = draw; $('#rkGroup').onchange = draw; draw();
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
function lineChart({ labels, series, h = 220, invert = false, dec = 2 }) {
  const n = labels.length; const all = series.flatMap(s => s.values).filter(v => v != null);
  if (!n || !all.length) return '<div class="empty small">Chưa có số liệu lịch sử.</div>';
  const W = innerWidth < 720 ? 400 : 640, H = innerWidth < 720 ? Math.round(h * 0.8) : h, pl = 46, pr = 14, pt = 12, pb = 26;
  let lo = Math.min(...all), hi = Math.max(...all); const pad = Math.max((hi - lo) * 0.12, invert ? 1 : 0.25); lo -= pad; hi += pad;
  if (invert) lo = Math.max(0.5, lo);
  const X = i => pl + (W - pl - pr) * (n === 1 ? 0.5 : i / (n - 1));
  const Y = v => invert ? pt + (v - lo) / (hi - lo) * (H - pt - pb) : H - pb - (v - lo) / (hi - lo) * (H - pt - pb);
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; const y = Y(v); g += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${pl - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${fmt(v, invert ? 0 : 1)}</text>`; }
  const ticks = n < 6 ? [...Array(n).keys()] : [0, 1, 2, 3, 4, 5].map(k => Math.round(k * (n - 1) / 5));
  ticks.forEach(i => g += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">${ddmm(labels[i])}</text>`);
  for (const s of series) {
    let d = '', pen = false;
    s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); pen = true; });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.thin ? 1.5 : 2.5}" ${s.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round"/>`;
    const li = s.values.map((v, i) => v == null ? -1 : i).filter(i => i >= 0).pop();
    if (li != null && !s.thin) g += `<circle cx="${X(li)}" cy="${Y(s.values[li])}" r="4" fill="${s.color}"/>`;
  }
  const bw = (W - pl - pr) / Math.max(1, n - 1);
  labels.forEach((l, i) => { g += `<rect x="${X(i) - bw / 2}" y="${pt}" width="${bw}" height="${H - pt - pb}" fill="transparent"><title>${l.split('-').reverse().join('/')}\n${series.map(s => `${s.name}: ${s.values[i] == null ? '–' : fmt(s.values[i], dec)}`).join('\n')}</title></rect>`; });
  return `<svg viewBox="0 0 ${W} ${H}" class="chart">${g}</svg>
    <div class="row wrap tiny muted" style="gap:14px">${series.map(s => `<span><i class="lg" style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
}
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
const ledgerFor = id => S.bochi?.ledger && S.bochi.ledger.unit === id ? S.bochi.ledger : null;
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
        + lineChart({ labels: D.map(d => d[0]), series: [{ name: shortName(name), color, values: D.map(d => d[1][hs.pos][k]) }, { name: 'Trung vị cùng cấp', color: '#9aa1b4', values: med, thin: true, dash: true }] })
        + (UI.trend === 'total' ? `<div class="tiny muted" style="margin-top:10px">Thứ hạng theo ngày (càng cao càng tốt)</div>` + lineChart({ labels: D.map(d => d[0]), series: [{ name: 'Hạng', color: '#df8418', values: D.map(d => d[1][hs.pos][1]) }], h: 150, invert: true, dec: 0 }) : '');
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
      box.innerHTML = `<div class="card"><h2>Điểm nhóm theo ngày</h2>${lineChart({ labels: D.map(d => d[0]), series: [{ name: shortName(name), color: m.c, values: D.map(d => d[1][hs.pos][k]) }, { name: 'Trung vị cùng cấp', color: '#9aa1b4', values: med, thin: true, dash: true }] })}</div>
        <div class="card scroll"><table><tr><th class="l">Ngày</th><th>Điểm nhóm</th><th>Thay đổi</th><th>Hạng nhóm</th><th>Tổng điểm</th></tr>${D.slice().reverse().map((d, i, A) => { const v = d[1][hs.pos][k], pv = A[i + 1]?.[1][hs.pos][k]; const dv = pv == null ? null : v - pv; return `<tr><td class="l">${d[0].split('-').reverse().join('/')}</td><td>${fmt(v)}</td><td class="${dv > 0.004 ? 'good' : dv < -0.004 ? 'bad' : 'muted'}">${dv == null ? '' : sign(dv) || '0'}</td><td>${grank(d)}</td><td>${fmt(d[1][hs.pos][0])}</td></tr>`; }).join('')}</table></div>`;
      return;
    }
    box.innerHTML = `<div class="card"><div class="between"><h2>Kết quả các chỉ tiêu thành phần</h2><div class="row"><a class="btn soft sm" href="#/sim/${id}">Giả lập</a><button class="btn ghost sm" id="mX">⤓ Excel</button></div></div>
      ${led ? '<div class="tiny muted" style="margin-bottom:6px">Bấm vào một chỉ tiêu có dấu ›  để xem từng thủ tục làm mất điểm.</div>' : `<div class="tiny muted" style="margin-bottom:6px">${S.bochi.ledger ? 'Danh sách theo thủ tục chỉ có cho đơn vị của bạn.' : 'Đồng bộ lại bochiso766 để xem danh sách theo thủ tục.'}</div>`}
      <div class="scroll"><table><tr><th class="l">Chỉ tiêu</th><th>Số lượng đạt</th><th>Tổng số</th><th>Tỷ lệ</th><th>Điểm</th><th>Tối đa</th><th>Chưa đạt</th></tr>
      ${grp.metrics.map(x => { const can = led && LEDGER[x.code] && x.app; const miss = x.app && x.s != null ? x.mx - x.s : null; return `<tr ${can ? `data-metric="${x.code}" class="clk"` : ''}><td class="l wrapcell">${can ? '› ' : ''}${esc(x.name)}${x.target < 1 ? `<div class="tiny muted">Ngưỡng đủ điểm ${Math.round(x.target * 100)}%</div>` : ''}${!x.app ? '<div class="tiny muted">Không áp dụng cho cấp này</div>' : ''}</td>
        <td>${x.num != null ? fmtInt(x.num) : '–'}</td><td>${x.den != null ? fmtInt(x.den) : '–'}</td><td>${x.ratio != null ? fmt(x.ratio) + '%' : '–'}</td><td class="good">${x.s != null ? fmt(x.s) : '–'}</td><td>${fmt(x.mx)}</td><td class="${miss > 0.004 ? 'bad' : ''}"><b>${miss != null ? fmt(miss) : '–'}</b></td></tr>`; }).join('')}
      <tr style="background:var(--pri-2)"><td class="l"><b>Cộng nhóm</b></td><td></td><td></td><td></td><td><b>${fmt(grp.s)}</b></td><td><b>${fmt(grp.mx)}</b></td><td><b>${fmt(grp.mx - grp.s)}</b></td></tr></table></div></div><div id="tthcBox"></div>`;
    $('#mX').onclick = () => download(`chi-tieu-${grp.g}-${shortName(name).replace(/\s+/g, '-')}.csv`, csv([['Chỉ tiêu', 'Số lượng đạt', 'Tổng số', 'Tỷ lệ %', 'Điểm', 'Tối đa', 'Chưa đạt'], ...grp.metrics.map(x => [x.name, x.num, x.den, x.ratio, x.s, x.mx, x.app && x.s != null ? Math.round((x.mx - x.s) * 100) / 100 : ''])]));
  };
  drawMain();
  const me = $('#meRow'); if (me) me.scrollIntoView({ block: 'center' }); window.scrollTo(0, 0);
  $('#gX').onclick = () => download(`xep-hang-${grp.g}-${p.id}.csv`, csv([['Hạng', 'Đơn vị', 'Điểm nhóm', 'Tối đa'], ...cg.map(x => [x.rank, x.name, x.score, x.mx])]));
  el.onclick = e => {
    const t = e.target.closest('[data-gtab]'); if (t) { UI.gtab = t.dataset.gtab; $$('[data-gtab]').forEach(b => b.classList.toggle('on', b === t)); drawMain(); return; }
    if (e.target.closest('[data-close-tthc]')) { $('#tthcBox').innerHTML = ''; return; }
    const mr = e.target.closest('[data-metric]');
    if (mr) { const x = grp.metrics.find(y => y.code === mr.dataset.metric); const rows = ledgerRows(led, x.code) || []; $('#tthcBox').innerHTML = tthcTable(rows, x.name, x); bindTthcSearch(); $('#tthcCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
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
  el.innerHTML = `<div class="card"><b>${esc(S.bochi.unitIndex[id]?.[1] || '')}</b><div class="small muted">${rows.length} thủ tục có hồ sơ · số liệu ngày ${esc((led.date || '').split('-').reverse().join('/'))} · kỳ năm</div>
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
  el.innerHTML = `<div class="card"><b style="font-size:17px">${esc(S.bochi.unitIndex[id]?.[1] || '')}</b><div class="tiny muted">${esc(p.label)} · dữ liệu bochiso766 lúc ${new Date(S.bochi.at).toLocaleString('vi-VN')}</div></div>
    <div class="card"><h2>Kết quả</h2><div class="row" style="gap:20px"><div><div class="tiny muted">Hiện tại</div><div class="big">${fmt(det.total)}</div><div class="tiny muted">Hạng ${me?.rank}/${peers.length}</div></div><div class="big muted">→</div>
      <div><div class="tiny muted">Dự kiến</div><div class="big pri" id="simS">${fmt(det.total)}</div><div class="tiny muted" id="simR">Hạng ${me?.rank}/${peers.length}</div></div></div>
      <div class="row wrap" style="margin-top:10px">${me?.rank > 1 ? `<button class="btn soft sm" id="autoUp">↗ Tự động: lên hạng ${me.rank - 1 || 1}</button><select id="autoRank"><option value="">Hạng khác…</option>${peers.filter(x => x.score > det.total).map(x => x.rank).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => b - a).map(r => `<option value="${r}">Lên hạng ${r}</option>`).join('')}</select>` : ''}
      <button class="btn ghost sm" id="autoScore">⚑ Đạt mức điểm…</button><button class="btn ghost sm" id="simReset">Đặt lại</button></div>
      <div class="tiny muted" style="margin-top:6px">Ước tính theo công thức điểm của Cổng DVCQG: điểm chỉ tiêu = min(1, tỷ lệ ÷ ngưỡng) × điểm tối đa; hạng dự kiến giả định các đơn vị khác giữ nguyên điểm.</div></div>
    <div class="card"><h2>Số hồ sơ thêm theo chỉ tiêu</h2>${ms.length ? ms.map(m => `<div class="sim-row"><div><div class="between"><span class="small">${esc(m.name)}</span><span class="tiny bad">mất ${fmt(m.mx - m.s)}</span></div>
      <div class="tiny muted">Hiện ${fmtInt(m.num)}/${fmtInt(m.den)}${m.target < 1 ? ` (đạt ${Math.round(m.target * 100)}% là đủ điểm)` : ''} · <span data-gain="${m.code}"></span></div>
      <input type="range" min="0" max="${needToFull(m)}" value="0" data-r="${m.code}"></div><input type="number" min="0" max="${needToFull(m)}" value="0" data-n="${m.code}"></div>`).join('') : '<div class="small muted">Đơn vị đã đạt tối đa ở mọi chỉ tiêu tính theo hồ sơ.</div>'}</div>`;
  const update = () => {
    const s = simulate(det, plan), r = rankWith(peers, id, s);
    $('#simS').textContent = fmt(s); $('#simR').textContent = `Hạng ${r}/${peers.length} (${sign(s - det.total)} điểm)`;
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
  el.innerHTML = `<div class="card"><b>${esc(S.bochi.unitIndex[id]?.[1] || '')}</b><div class="small muted">${esc(p.label)} · ${fmt(det.total)} / ${fmt(det.max)} điểm · đang mất ${fmt(totalLost)} điểm ở ${sg.length} chỉ tiêu</div></div>
    <div class="card">${sg.map(m => sugRow(m) + `<div class="noprint" style="margin:-4px 0 6px"><button class="btn ghost sm" data-addtodo="${esc(m.name)}${m.need ? ` — thêm ${fmtInt(m.need)} hồ sơ` : ''}">+ Thêm vào việc cần làm</button></div>`).join('') || '<div class="empty">Không mất điểm chỉ tiêu nào 🎉</div>'}</div>`;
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
    draw();
  } catch (e) { $('#cmpPick').innerHTML = errBox(e); }
};

/* ----- Bảng màu ----- */
V.heatmap = async () => `<div id="hm">${loading()}</div>`;
V.heatmap.after = async () => {
  const p = curPeriod(), el = $('#hm');
  if (!S.bochi) { el.innerHTML = needBochi(); return; }
  const snap = snapFor(p.id); if (!snap) { el.innerHTML = bochiPeriodNote(p.id); return; }
  const lv = (location.hash.split('/')[2]) || 'COMMUNE';
  const peers = peerTotals(p.id, lv);
  const order = S.bochi.groupOrder || []; const groups = snap.groups.slice().sort((a, b) => order.indexOf(a.g) - order.indexOf(b.g));
  /* hạng, điểm tối đa và trung bình của từng nhóm trong nhóm cùng cấp */
  const G = groups.map(g => {
    const cg = cohortGroup(p.id, lv, g.g); const by = {}; cg.forEach(x => by[x.id] = x);
    const mxs = cg.map(x => x.mx).filter(v => v != null);
    const mx = mxs.length ? mxs.sort((a, b) => mxs.filter(v => v === b).length - mxs.filter(v => v === a).length)[0] : null; // điểm tối đa phổ biến nhất
    const avg = cg.length ? cg.reduce((a, x) => a + x.score, 0) / cg.length : null;
    return { g, by, mx, avg, n: cg.length };
  });
  const totMax = G.reduce((a, x) => a + (x.mx || 0), 0);
  const avgTot = peers.length ? peers.reduce((a, x) => a + x.score, 0) / peers.length : null;
  const cell = (x, id) => {
    const r = x.by[id]; if (!r || !r.mx) return '<td class="hmc">–</td>';
    return `<td class="hmc" style="background:${heatColor(r.score / r.mx)}"><b>${fmt(r.score)}</b><small>hạng ${r.rank}</small></td>`;
  };
  const label = g => S.bochi.groupLabels?.[g.g] || g.label || g.g;
  el.innerHTML = `<div class="seg"><button class="${lv === 'COMMUNE' ? 'on' : ''}" data-go="#/heatmap/COMMUNE">Xã/phường</button><button class="${lv === 'PROVINCE' ? 'on' : ''}" data-go="#/heatmap/PROVINCE">Sở/ngành</button></div>
    <div class="small muted" style="margin-bottom:8px">${esc(S.bochi.province?.name || '')} · ${peers.length} đơn vị · ${esc(p.label)}. Màu theo tỷ lệ điểm đạt được trên điểm tối đa của nhóm: đỏ thấp, vàng trung bình, xanh cao. Chữ nhỏ là thứ hạng trong nhóm chỉ số.</div>
    <div class="row noprint" style="margin-bottom:8px"><button class="btn ghost sm" id="hmX">⤓ Xuất Excel</button><input id="hmQ" class="grow" placeholder="🔍 Tìm đơn vị"></div>
    <div class="card scroll" style="padding:0"><table class="hm"><thead><tr><th>Hạng</th><th class="l">Đơn vị</th><th>Tổng điểm</th>${G.map(x => `<th class="wrapth" title="${esc(label(x.g))}">${esc(label(x.g))}<br><span class="muted">(${fmt(x.mx)})</span></th>`).join('')}</tr></thead>
    <tbody><tr class="avgrow"><td></td><td class="l">Trung bình</td><td class="hmc" style="background:${heatColor(totMax ? avgTot / totMax : 0)}"><b>${fmt(avgTot)}</b></td>${G.map(x => `<td class="hmc" style="background:${heatColor(x.mx ? x.avg / x.mx : 0)}"><b>${fmt(x.avg)}</b></td>`).join('')}</tr>
    ${peers.map(u => `<tr data-q="${esc(u.name.toLowerCase())}" ${u.id === S.cfg.unitId ? 'class="meRow"' : ''}><td>${u.rank}</td><td class="l" data-go="#/unit/${u.id}" style="cursor:pointer">${esc(u.name)}</td><td class="hmc" style="background:${heatColor(totMax ? u.score / totMax : 0)}"><b>${fmt(u.score)}</b></td>${G.map(x => cell(x, u.id)).join('')}</tr>`).join('')}</tbody></table></div>`;
  $('#hmQ').oninput = e => { const v = e.target.value.trim().toLowerCase(); $$('.hm tr[data-q]').forEach(tr => tr.hidden = v && !tr.dataset.q.includes(v)); };
  $('#hmX').onclick = () => download(`bang-mau-${lv}-${p.id}.csv`, csv([['Hạng', 'Đơn vị', 'Tổng điểm', ...G.flatMap(x => [label(x.g), 'Hạng nhóm'])], ...peers.map(u => [u.rank, u.name, u.score, ...G.flatMap(x => x.by[u.id] ? [x.by[u.id].score, x.by[u.id].rank] : ['', ''])])]));
};

/* ----- Báo cáo hạng các tỉnh ----- */
V.provreport = async () => `<div id="pr">${loading('Đang tải số liệu các tháng…')}</div>`;
V.provreport.after = async () => {
  const el = $('#pr');
  try {
    const months = monthsOfYear();
    const res = await Promise.all(months.map(m => getProvinces(m).catch(() => null)));
    const yr = await getProvinces(PERIODS[0]);
    const rows = yr.list.map(pv => ({ pv, ranks: res.map(r => r?.list.find(x => x.id === pv.id)) }));
    el.innerHTML = `<div class="row noprint" style="margin-bottom:8px"><button class="btn sm" id="prX">⤓ Xuất Excel (CSV)</button><button class="btn ghost sm" onclick="print()">⎙ In</button></div>
      <div class="card scroll"><table><tr><th>#</th><th class="l">Tỉnh/thành</th><th>${esc(PERIODS[0].label)}</th>${months.map(m => `<th>T${+m.id.slice(-2)}</th>`).join('')}</tr>
      ${rows.map(({ pv, ranks }) => `<tr ${pv.id === S.cfg.provinceId ? 'style="background:var(--pri-2)"' : ''}><td>${pv.rank}</td><td class="l">${esc(shortName(pv.name))}</td><td><b>${fmt(pv.score)}</b></td>${ranks.map(r => `<td title="${r ? fmt(r.score) + ' điểm' : ''}">${r ? r.rank : '–'}</td>`).join('')}</tr>`).join('')}</table></div>
      <div class="tiny muted">Ô tháng là thứ hạng; di chuột để xem điểm.</div>`;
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
  el.innerHTML = `<div class="card"><div class="between"><h2>Điểm, hạng theo ngày · ${esc(p.label)}</h2><button class="btn sm noprint" id="chgX">⤓ Excel</button></div>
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
      ${det ? `<div class="card"><h2>Điểm theo nhóm chỉ số</h2><table><tr><th class="l">Nhóm</th><th>Điểm</th><th>Tối đa</th><th>Tỷ lệ</th></tr>${det.groups.map(g => `<tr><td class="l">${esc(g.label)}</td><td>${fmt(g.s)}</td><td>${fmt(g.mx)}</td><td>${fmt(g.mx ? g.s / g.mx * 100 : 0, 1)}%</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Chỉ tiêu cần cải thiện</h2>${sg.length ? `<table><tr><th class="l">Chỉ tiêu</th><th>Hiện tại</th><th>Mất điểm</th><th>Cần thêm</th></tr>${sg.map(m => `<tr><td class="l" style="white-space:normal">${esc(m.name)}</td><td>${m.den ? `${fmtInt(m.num)}/${fmtInt(m.den)}` : '–'}</td><td class="bad">${fmt(m.lost)}</td><td>${m.need != null ? fmtInt(m.need) : '–'}</td></tr>`).join('')}</table>` : 'Không có.'}</div>` : (S.bochi ? '' : needBochi())}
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
  return `<div class="card ${b ? '' : 'tint'}"><h2>Trạng thái</h2>${b ? `<div class="small">Đã có dữ liệu <b>${esc(b.province?.name || '')}</b> · ${Object.keys(b.snaps).length} kỳ · ${b.units.length} đơn vị<br><span class="muted">Đồng bộ lúc ${new Date(b.at).toLocaleString('vi-VN')}</span></div>` : '<div class="small">Chưa có dữ liệu chi tiết chỉ tiêu.</div>'}</div>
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
V.sync.after = () => {
  $('#openB').onclick = () => { const w = window.open(BOCHI + (S.cfg.unitId ? '#tl766=' + S.cfg.unitId : ''), 'bochiso766'); if (!w) toast('Trình duyệt chặn cửa sổ mới — hãy cho phép popup'); };
  $('#fileIn').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await acceptBochi(JSON.parse(await f.text()), 'từ tệp'); } catch (er) { toast('Tệp không đọc được: ' + er.message); } };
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
const TITLES = { home: 'Trang chủ', tools: 'Công cụ', rank: 'Xếp hạng', unit: 'Tổng quan', group: 'Nhóm chỉ tiêu', tthc: 'Phân tích theo thủ tục', sim: 'Mô phỏng kịch bản', suggest: 'Gợi ý cải thiện', compare: 'So sánh đơn vị', heatmap: 'Bảng màu nhóm chỉ số', provreport: 'Báo cáo hạng các tỉnh', changes: 'Bảng biến động', report: 'Báo cáo đơn vị', goals: 'Mục tiêu, việc cần làm', inbox: 'Thông báo', sync: 'Đồng bộ bochiso766', settings: 'Tài khoản', intro: 'Giới thiệu' };
const ROOTS = ['home', 'tools', 'rank', 'inbox', 'settings', 'unit', 'tthc', 'sim', 'suggest', 'compare', 'heatmap', 'provreport', 'changes', 'report', 'goals', 'sync'];
const SUBS = {
  home: 'Điểm, thứ hạng và việc nên làm của đơn vị bạn', rank: 'Tỉnh/thành, xã/phường, sở/ngành theo tổng điểm hoặc từng nhóm chỉ số',
  tthc: 'Thủ tục nào làm mất điểm của đơn vị', sim: 'Điểm, hạng dự kiến khi thêm hồ sơ theo từng chỉ tiêu', suggest: 'Chỉ tiêu mất điểm và số hồ sơ cần thêm',
  compare: 'Đặt 2–10 đơn vị cạnh nhau theo từng nhóm chỉ số', heatmap: 'Cả tỉnh trên một bảng, kèm hạng trong từng nhóm', provreport: 'Thứ hạng 34 tỉnh/thành qua từng tháng',
  changes: 'Điểm, hạng của đơn vị bạn và đơn vị theo dõi qua từng ngày', report: 'In hoặc lưu PDF cho cuộc họp, xuất Excel đầy đủ', goals: 'Đặt mục tiêu kỳ và theo dõi việc cần làm',
  inbox: 'Đổi điểm, đổi hạng của đơn vị bạn theo dõi', sync: 'Đăng nhập bochiso766.com bằng Gmail để lấy chi tiết chỉ tiêu', settings: 'Đơn vị của bạn, giao diện, dữ liệu trên máy', tools: 'Tất cả công cụ phân tích và báo cáo',
};
const NAV = [
  ['Tổng quan', [['home', '⌂', 'Trang chủ'], ['unit/me', '◔', 'Tổng quan đơn vị', 'unit group'], ['changes', '☷', 'Biến động theo ngày']]],
  ['Xếp hạng', [['rank', '🏆', 'Bảng xếp hạng'], ['heatmap', '▦', 'Bảng màu nhóm chỉ số'], ['provreport', '▤', 'Hạng các tỉnh theo tháng']]],
  ['Phân tích', [['tthc', '☰', 'Phân tích theo thủ tục'], ['sim', '⚖︎', 'Mô phỏng kịch bản'], ['suggest', '💡︎', 'Gợi ý cải thiện'], ['compare', '⇄', 'So sánh đơn vị']]],
  ['Báo cáo', [['report', '⎙', 'Báo cáo đơn vị'], ['goals', '◎', 'Mục tiêu, việc cần làm'], ['inbox', '🔔︎', 'Thông báo']]],
  ['Hệ thống', [['sync', '⟳', 'Đồng bộ bochiso766'], ['settings', '⚙︎', 'Tài khoản, cài đặt']]],
];
function buildNav() {
  $('#nav').innerHTML = NAV.map(([sec, items]) => `<div class="navsec">${sec}</div>` + items.map(([h, i, l, also]) =>
    `<a href="#/${h}" data-nav="${h.split('/')[0]}" ${also ? `data-also="${also}"` : ''}><span class="ic">${i}</span><span class="lb">${l}</span>${h === 'inbox' ? '<b class="dot" id="inboxDot" hidden></b>' : ''}</a>`).join('')).join('');
}
function sideFoot() {
  const b = S.bochi;
  $('#sideFoot').innerHTML = `<div class="sidecard"><div class="tiny muted">Đơn vị của tôi</div><b class="small">${esc(S.cfg.unitName || 'Chưa chọn')}</b><div class="tiny muted">${esc(shortName(S.cfg.provinceName || ''))}</div></div>
    <div class="sidecard ${b ? '' : 'warnbox'}"><div class="tiny muted">Dữ liệu bochiso766</div>${b ? `<b class="small">${esc(shortName(b.province?.name || ''))}</b><div class="tiny muted">Đồng bộ ${new Date(b.at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</div>` : '<b class="small">Chưa đồng bộ</b>'}
    <a class="btn sm" href="#/sync" style="margin-top:6px;width:100%;justify-content:center">⟳ Đồng bộ</a></div>`;
}
function setTitle(t) { $('#title').textContent = t; }
function setSub(h) { $('#subtitle').innerHTML = h; }
function setActs(h) { $('#headActs').innerHTML = h; }
const openSide = on => document.body.classList.toggle('sideopen', on);
/* thanh lọc trên cùng: tỉnh, đơn vị, kỳ — đổi ở đây là đổi "đơn vị của tôi" */
let filterKey = '';
async function fillFilters(force) {
  const key = S.cfg.provinceId + '|' + S.cfg.unitId + '|' + S.cfg.period;
  if (!force && key === filterKey) return; filterKey = key;
  try {
    const P = await getProvinces(PERIODS[0]);
    $('#fProv').innerHTML = (S.cfg.provinceId ? '' : '<option value="">— Chọn tỉnh/thành —</option>') + P.list.slice().sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(x => `<option value="${x.id}" ${x.id === S.cfg.provinceId ? 'selected' : ''}>${esc(shortName(x.name))}</option>`).join('');
    if (!S.cfg.provinceId) { $('#fUnit').innerHTML = '<option value="">— Chọn tỉnh trước —</option>'; return; }
    const U = await getUnits(S.cfg.provinceId, PERIODS[0]);
    const opt = x => `<option value="${x.id}" ${x.id === S.cfg.unitId ? 'selected' : ''}>${esc(shortName(x.name))}</option>`;
    const by = (a, b) => a.name.localeCompare(b.name, 'vi');
    $('#fUnit').innerHTML = (S.cfg.unitId ? '' : '<option value="">— Chọn đơn vị —</option>') + `<option value="${S.cfg.provinceId}" ${S.cfg.unitId === S.cfg.provinceId ? 'selected' : ''}>Cấp tỉnh (toàn tỉnh)</option><optgroup label="Xã, phường">${U.commune.slice().sort(by).map(opt).join('')}</optgroup><optgroup label="Sở, ngành">${U.agency.slice().sort(by).map(opt).join('')}</optgroup>`;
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
  openSide(false);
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
  const sm = e.target.closest('[data-setme]');
  if (sm) { S.cfg.unitId = sm.dataset.setme; S.cfg.provinceId = sm.dataset.pid || S.cfg.provinceId; const n = await store.get('names') || {}; S.cfg.unitName = shortName(n[S.cfg.unitId] || ''); await saveCfg(); sideFoot(); fillFilters(true); toast('Đã đặt làm đơn vị của bạn'); return; }
  const th = e.target.closest('[data-theme]'); if (th) { S.cfg.theme = th.dataset.theme; await saveCfg(); applyTheme(); route(); return; }
  const a = e.target.closest('[data-act="introDone"]'); if (a) { S.cfg.introDone = true; await saveCfg(); }
  const g = e.target.closest('[data-go]'); if (g && !e.target.closest('a,button:not([data-go]),input,select')) { location.hash = g.dataset.go; }
});
$('#backBtn').onclick = () => history.length > 1 ? history.back() : (location.hash = '#/home');
$('#periodSel').onchange = async e => { S.cfg.period = e.target.value; await saveCfg(); route(); };
$('#fProv').onchange = async e => {
  const id = e.target.value; if (!id) return;
  S.cfg.provinceId = id; S.cfg.provinceName = e.target.selectedOptions[0].textContent;
  S.cfg.unitId = id; S.cfg.unitName = 'Cấp tỉnh: ' + S.cfg.provinceName; // chọn đơn vị cụ thể ở ô bên cạnh
  await onUnitChanged();
};
$('#fUnit').onchange = async e => {
  const id = e.target.value; if (!id) return;
  S.cfg.unitId = id; S.cfg.unitName = id === S.cfg.provinceId ? 'Cấp tỉnh: ' + S.cfg.provinceName : e.target.selectedOptions[0].textContent;
  await onUnitChanged();
};
$('#menuBtn').onclick = () => openSide(true);
$('#moreBtn').onclick = e => { e.preventDefault(); openSide(true); };
$('#scrim').onclick = () => openSide(false);
window.addEventListener('hashchange', route);

/* khởi động */
(async function init() {
  const cfg = await store.get('cfg'); if (cfg) Object.assign(S.cfg, cfg);
  S.goals = await store.get('goals') || {}; S.inbox = await store.get('inbox') || [];
  const b = await store.get('bochi'); if (b) S.bochi = indexBochi(b);
  if (!PERIODS.some(p => p.id === S.cfg.period)) S.cfg.period = PERIODS[0].id;
  $('#periodSel').innerHTML = PERIODS.map(p => `<option value="${p.id}" ${p.id === S.cfg.period ? 'selected' : ''}>${p.label}</option>`).join('');
  buildNav(); applyTheme(); updateDot(); route();
})();
