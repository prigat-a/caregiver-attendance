'use strict';
/* ===== נוכחות ושכר למטפלת ===== */

const STORE_KEY = 'caregiver-app-v1';
const HE_MONTHS = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
const WD = ['א','ב','ג','ד','ה','ו','ש'];
const WD_LONG = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];

const TYPES = {
  shabbat:  { label:'עבדה בשבת',        short:'שבת',     color:'var(--shabbat)' },
  holiday:  { label:'עבדה בחג',         short:'חג',      color:'var(--holiday)' },
  vacation: { label:'חופשה (לא עבדה)',  short:'חופש',    color:'var(--vacation)' },
  sick:     { label:'מחלה',             short:'מחלה',    color:'var(--sick)' },
  unpaid:   { label:'חופש ללא תשלום',   short:'ל״ת',     color:'var(--unpaid)' },
  work:     { label:'עבדה (יום רגיל)',  short:'עבדה',    color:'var(--work)' },
};

const today = new Date();
const TY = today.getFullYear(), TM = today.getMonth() + 1, TD = today.getDate();

function defaultState() {
  return {
    version: 1,
    settings: {
      workerName: '', workerId: '', employerName: '', patientName: '',
      startDate: `${TY}-01-01`,
      ratePeriods: [{ from: `${TY}-01`, base: '', shabbat: '', holiday: '' }], // filled in by the user (or by an import)
      blRate: 3.6, healthIns: '', pensionRate: 6.5, severanceRate: 6,
      pensionOnExtras: true,
      vacationPerMonth: 1.16, openingVacation: 0,
      sickPerMonth: 1.5, openingSick: 0,
      havraaAmount: '', havraaMode: 'annual', havraaMonth: 7,
      dailyDivisor: 25,
      workerMonthlyDeduction: 0,
      showHolidays: true,
      holidayMode: 'custom', // custom (her chosen holidays) | jewish | none
      holidaysPerYear: 9,
      lastBackup: null,
      autoBackup: true,
      backupFormat: 'both', // json | csv | both
    },
    days: {},   // 'YYYY-MM-DD' -> {t:type, n:note}
    holidays: {}, // her chosen holidays: 'YYYY-MM-DD' -> name
    months: {}, // 'YYYY-MM'   -> adjustments
  };
}

/* Saved data can come from a restored backup file, so don't trust it: only the free-text fields may hold
   arbitrary text (they are escaped where shown); any other text or key that could carry HTML is dropped. */
function cleanData(v, freeText = false) {
  const FREE = ['workerName', 'workerId', 'employerName', 'patientName', 'note', 'n', 'source'];
  if (Array.isArray(v)) return v.map(x => cleanData(x));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v)
      .filter(([k]) => /^[\w-]+$/.test(k) && k !== '__proto__')
      .map(([k, x]) => [k, cleanData(x, freeText || FREE.includes(k))]));
  }
  if (typeof v === 'string' && !freeText && !/^[\w.:,+\/ -]*$/.test(v)) return '';
  return v;
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const { holidays, ...rest } = JSON.parse(raw), s = cleanData(rest), d = defaultState();
    s.settings = Object.assign(d.settings, s.settings || {});
    s.days = s.days || {}; s.months = s.months || {}; s.holidays = cleanData(holidays || {}, true); // values are holiday names
    return s;
  } catch (e) { console.error(e); return defaultState(); }
}
let S = load();
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(S)); }

const ui = {
  view: 'cal',
  calMode: localStorage.getItem('calMode') || 'month',
  y: TY, m: TM, d: TD,
  brush: null,
  yearY: TY,
  importPreview: null,
  exportLang: localStorage.getItem('exportLang') || 'he',
};

/* ===== utilities ===== */
const pad = n => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const mkey = (y, m) => `${y}-${pad(m)}`;
const dim = (y, m) => new Date(y, m, 0).getDate();
const dow = (y, m, d) => new Date(y, m - 1, d).getDay();
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0]/g;
const toNum = v => {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v ?? '').replace(BIDI, '').replace(/[\s₪,%]/g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : null;
};
const num = v => toNum(v) ?? 0;
const r2 = n => Math.round(n * 100) / 100;
const money = n => (r2(n) < 0 ? '-' : '') + '₪' + Math.abs(r2(n)).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dnum = n => r2(n).toLocaleString('he-IL', { maximumFractionDigits: 2 });
// vacation / sick days: never rounded to whole days, always two decimals (9.28, 23.20)
const days2 = n => r2(n).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usedDays = n => r2(n) ? days2(n) : '0'; // days used: 0 stays plain, anything else gets two decimals
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const addMonths = (y, m, k) => { const t = y * 12 + (m - 1) + k; return [Math.floor(t / 12), (t % 12) + 1]; };
const parseYmd = s => s.split('-').map(Number);
const heDate = (y, m, d) => `${d}.${m}.${y}`;

/* ===== Hebrew calendar & holidays (offline, via Intl) ===== */
const _hebEn = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const _hebHe = new Intl.DateTimeFormat('he-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const _holCache = {};
function hebParts(y, m, d) {
  const p = _hebEn.formatToParts(new Date(Date.UTC(y, m - 1, d, 12)));
  return { month: p.find(x => x.type === 'month').value, day: +p.find(x => x.type === 'day').value };
}
function hebDateStr(y, m, d) { try { return _hebHe.format(new Date(Date.UTC(y, m - 1, d, 12))); } catch { return ''; } }
function holidayOf(y, m, d) {
  const k = ymd(y, m, d);
  if (k in _holCache) return _holCache[k];
  let h = null;
  try {
    const { month, day } = hebParts(y, m, d), w = dow(y, m, d);
    if (month === 'Tishri') {
      if (day === 1 || day === 2) h = 'ראש השנה';
      else if (day === 10) h = 'יום כיפור';
      else if (day === 15) h = 'סוכות';
      else if (day === 22) h = 'שמחת תורה';
    } else if (month === 'Nisan') {
      if (day === 15) h = 'פסח';
      else if (day === 21) h = 'שביעי של פסח';
    } else if (month === 'Sivan' && day === 6) h = 'שבועות';
    else if (month === 'Iyar') {
      if ((day === 5 && w === 3) || (day === 4 && w === 4) || (day === 3 && w === 4) || (day === 6 && w === 2)) h = 'יום העצמאות';
    }
  } catch { h = null; }
  return (_holCache[k] = h);
}
/* the holidays that apply to her, per the setting */
function holOf(y, m, d) {
  const mode = S.settings.holidayMode;
  if (mode === 'custom') { const h = S.holidays[ymd(y, m, d)]; return h === undefined ? null : (h || 'חג'); }
  if (mode === 'jewish') return holidayOf(y, m, d);
  return null;
}
const showHol = holOf;
/* chosen holiday days in a year: dated ones + counts imported without dates */
function holidaysUsed(Y) {
  let total = 0;
  for (let m = 1; m <= 12; m++) {
    const mk = mkey(Y, m), set = new Set(Object.keys(S.holidays).filter(k => k.startsWith(mk + '-')));
    for (const k of Object.keys(S.days)) if (k.startsWith(mk + '-') && S.days[k].t === 'holiday') set.add(k);
    const a = S.months[mk] || {};
    total += Math.max(set.size, num(a.fileCounts?.holiday)) + (a.actual && !a.fileCounts ? num(a.extraHoliday) : 0);
  }
  return total;
}

/* ===== calculations ===== */
function ratesFor(mk) {
  const ps = [...S.settings.ratePeriods].sort((a, b) => a.from.localeCompare(b.from));
  let r = ps[0];
  for (const p of ps) if (p.from <= mk) r = p;
  return { base: num(r.base), shabbat: num(r.shabbat), holiday: num(r.holiday) };
}

function countMonth(y, m) {
  const c = { shabbat: 0, holiday: 0, vacation: 0, sick: 0, unpaid: 0, work: 0, restSat: 0, holidaysInMonth: 0, days: dim(y, m) };
  for (let d = 1; d <= c.days; d++) {
    const rec = S.days[ymd(y, m, d)];
    if (rec && c[rec.t] !== undefined) c[rec.t] += rec.f ?? 1;
    if (!rec && dow(y, m, d) === 6) c.restSat++;
    if (holOf(y, m, d)) c.holidaysInMonth++;
  }
  const a = S.months[mkey(y, m)] || {}, fc = a.fileCounts || {};
  for (const t of ['shabbat', 'holiday', 'vacation', 'sick', 'unpaid']) if (fc[t] != null) c[t] = Math.max(c[t], num(fc[t]));
  c.shabbat += num(a.extraShabbat); c.holiday += num(a.extraHoliday);
  c.vacation += num(a.extraVacation); c.sick += num(a.extraSick); c.unpaid += num(a.extraUnpaid);
  c.workDays = Math.max(0, c.days - c.restSat - c.vacation - c.sick - c.unpaid);
  return c;
}

function calcMonth(y, m) {
  const st = S.settings, mk = mkey(y, m), a = S.months[mk] || {}, r = ratesFor(mk);
  const c = countMonth(y, m);
  const [sy, sm, sd] = parseYmd(st.startDate);
  const startMk = mkey(sy, sm);
  const started = mk >= startMk;
  const res = { y, m, mk, c, r, started, a };
  if (!started) return Object.assign(res, { base:0, shabbatPay:0, holidayPay:0, havraa:0, bonus:0, redeem:0, unpaidDed:0, gross:0, pensionBase:0, bl:0, pension:0, severance:0, health:0, employerCost:0, advance:0, deduction:0, net:0 });

  let base = r.base;
  if (mk === startMk && sd > 1) base = r.base * (dim(y, m) - sd + 1) / dim(y, m);
  const daily = r.base / (num(st.dailyDivisor) || 25);
  const shabbatPay = c.shabbat * r.shabbat;
  const holidayPay = c.holiday * r.holiday;
  let havraa = 0;
  if (a.havraa !== undefined && a.havraa !== null && a.havraa !== '') havraa = num(a.havraa);
  else if (st.havraaMode === 'monthly') havraa = num(st.havraaAmount) / 12;
  else if (st.havraaMode === 'annual' && m === num(st.havraaMonth)) havraa = num(st.havraaAmount);
  const bonus = num(a.bonus);
  const redeemDays = num(a.redeemDays);
  const redeem = redeemDays * daily;
  const unpaidDed = c.unpaid * daily;
  const gross = base + shabbatPay + holidayPay + havraa + bonus + redeem - unpaidDed;
  const pensionBase = Math.max(0, base - unpaidDed + (st.pensionOnExtras ? shabbatPay + holidayPay : 0));
  const bl = gross * num(st.blRate) / 100;
  const pension = pensionBase * num(st.pensionRate) / 100;
  const severance = pensionBase * num(st.severanceRate) / 100;
  const health = num(st.healthIns);
  const employerCost = gross + bl + pension + severance + health;
  const advance = num(a.advance);
  const deduction = num(a.deduction) + num(st.workerMonthlyDeduction);
  const net = gross - advance - deduction;
  Object.assign(res, { daily, base, shabbatPay, holidayPay, havraa, bonus, redeemDays, redeem, unpaidDed, gross, pensionBase, bl, pension, severance, health, employerCost, advance, deduction, net,
    blPct: num(st.blRate), pensionPct: num(st.pensionRate), sevPct: num(st.severanceRate) });
  if (a.actual) applyActual(res, a.actual, st);
  return res;
}

/* months imported from a payments file keep the amounts that were actually paid */
function applyActual(res, A, st) {
  const c = res.c;
  res.base = num(A.base); res.shabbatPay = num(A.shabbatPay); res.holidayPay = num(A.holidayPay);
  res.havraa = num(A.havraa); res.redeem = 0; res.redeemDays = 0; res.unpaidDed = 0;
  res.gross = res.base + res.shabbatPay + res.holidayPay + res.havraa + res.bonus;
  res.pensionBase = res.base;
  res.bl = num(A.bl); res.pension = num(A.pension); res.severance = num(A.severance); res.health = num(A.health);
  res.employerCost = res.gross + res.bl + res.pension + res.severance + res.health;
  res.net = res.gross - res.advance - res.deduction;
  const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;
  res.blPct = pct(res.bl, res.gross); res.pensionPct = pct(res.pension, res.base); res.sevPct = pct(res.severance, res.base);
  res.r = Object.assign({}, res.r, {
    shabbat: c.shabbat ? res.shabbatPay / c.shabbat : res.r.shabbat,
    holiday: c.holiday ? res.holidayPay / c.holiday : res.r.holiday,
  });
  res.isActual = true;
}

/* vacation / sick balances at end of month (y,m) */
function ledger(y, m) {
  const st = S.settings;
  const [sy, sm, sd] = parseYmd(st.startDate);
  let vac = num(st.openingVacation), sick = num(st.openingSick);
  let cy = sy, cm = sm, row = null, carried = 0;
  while (cy < y || (cy === y && cm <= m)) {
    const c = countMonth(cy, cm), a = S.months[mkey(cy, cm)] || {};
    const vOpen = vac, sOpen = sick;
    const partialFirst = cy === sy && cm === sm && sd > 1;
    const vAcc = partialFirst ? 0 : num(st.vacationPerMonth), sAcc = partialFirst ? 0 : num(st.sickPerMonth), vRedeem = num(a.redeemDays);
    vac = r2(vac + vAcc - c.vacation - vRedeem);
    // an imported month carries the balance written in the file: that number is the truth.
    // Days marked (or redeemed) beyond what the file counted still come off it – this month and after.
    let vAdj = 0;
    if (a.fileVacBal != null) {
      carried = r2(carried + Math.max(0, c.vacation - num(a.fileCounts?.vacation)) + vRedeem);
      const target = r2(a.fileVacBal - carried);
      vAdj = r2(target - vac); vac = target;
    }
    sick = r2(Math.min(90, sick + sAcc) - c.sick);
    row = { vOpen, vAcc, vUsed: c.vacation, vRedeem, vAdj, vac, sOpen, sAcc, sUsed: c.sick, sick };
    [cy, cm] = addMonths(cy, cm, 1);
  }
  return row || { before: true, vOpen: vac, vAcc: 0, vUsed: 0, vRedeem: 0, vac, sOpen: sick, sAcc: 0, sUsed: 0, sick };
}

/* ===== rendering ===== */
const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');

function render() {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === ui.view));
  const titles = { cal: 'יומן נוכחות', salary: 'חישוב שכר', year: 'תצוגה שנתית', data: 'ייבוא וייצוא', settings: 'הגדרות' };
  $('#title').textContent = (S.settings.workerName ? S.settings.workerName + ' · ' : '') + titles[ui.view];
  main.innerHTML = ({ cal: viewCal, salary: viewSalary, year: viewYear, data: viewData, settings: viewSettings })[ui.view]();
}

function legendHTML() {
  return `<div class="legend">${Object.entries(TYPES).map(([k, t]) => `<span><i style="background:${t.color}"></i>${t.short}</span>`).join('')}
  <span><i style="background:#e2dcf5"></i>שבת (מנוחה)</span><span><i style="background:#f8dcc0"></i>חג</span>
  <span><i style="background:var(--vacation);opacity:.45;outline:1px dashed var(--ink)"></i>משובץ אוטומטית מייבוא</span></div>`;
}

function dayCellInfo(y, m, d) {
  const k = ymd(y, m, d), rec = S.days[k], w = dow(y, m, d), hol = showHol(y, m, d);
  const cls = ['cell'];
  if (w === 6) cls.push('sat');
  if (hol) cls.push('hol');
  if (y === TY && m === TM && d === TD) cls.push('today');
  if (k < S.settings.startDate) cls.push('pre');
  if (rec && rec.est) cls.push('est');
  return { k, rec, w, hol, cls };
}

function viewCal() {
  const head = `<div class="card">
    <div class="spread">
      <button class="iconbtn" data-act="calPrev" aria-label="הקודם">›</button>
      <div class="navtitle">${calTitle()}</div>
      <button class="iconbtn" data-act="calNext" aria-label="הבא">‹</button>
    </div>
    <div class="spread" style="margin-top:10px">
      <div class="seg">
        <button data-act="calMode" data-mode="month" class="${ui.calMode === 'month' ? 'on' : ''}">חודש</button>
        <button data-act="calMode" data-mode="week" class="${ui.calMode === 'week' ? 'on' : ''}">שבוע</button>
      </div>
      <button class="btn small" data-act="calToday">היום</button>
    </div>
    <div class="brushes">
      <span class="muted" style="align-self:center">סימון מהיר:</span>
      ${['shabbat', 'holiday', 'vacation', 'sick', 'unpaid'].map(t => `<button data-act="brush" data-t="${t}" style="background:${TYPES[t].color}" class="${ui.brush === t ? 'on' : ui.brush ? 'off' : ''}">${TYPES[t].short}</button>`).join('')}
      <button data-act="brush" data-t="clear" class="clear ${ui.brush === 'clear' ? 'on' : ''}">ניקוי</button>
    </div>
    ${ui.brush ? `<div class="muted" style="margin-top:6px">מצב סימון מהיר פעיל – כל הקשה על יום מסמנת/מבטלת "${ui.brush === 'clear' ? 'ניקוי' : TYPES[ui.brush].short}". הקישו שוב על הכפתור כדי לצאת.</div>` : ''}
  </div>`;
  const body = ui.calMode === 'month' ? monthGrid() : weekList();
  return head + `<div class="card">${body}${legendHTML()}</div>` + monthSummaryCard(ui.y, ui.m);
}

function calTitle() {
  if (ui.calMode === 'month') return `${HE_MONTHS[ui.m - 1]} ${ui.y}`;
  const [s, e] = weekRange();
  return `${s.getDate()}.${s.getMonth() + 1} – ${e.getDate()}.${e.getMonth() + 1}.${e.getFullYear()}`;
}
function weekRange() {
  const c = new Date(ui.y, ui.m - 1, ui.d);
  const s = new Date(c); s.setDate(c.getDate() - c.getDay());
  const e = new Date(s); e.setDate(s.getDate() + 6);
  return [s, e];
}

function monthGrid() {
  const { y, m } = ui;
  let h = '<div class="cal">' + WD.map(w => `<div class="wd">${w}</div>`).join('');
  const first = dow(y, m, 1);
  for (let i = 0; i < first; i++) h += '<div class="cell empty"></div>';
  for (let d = 1; d <= dim(y, m); d++) {
    const { k, rec, hol, cls } = dayCellInfo(y, m, d);
    h += `<div class="${cls.join(' ')}" data-act="day" data-k="${k}">
      <span class="num">${d}</span>
      ${hol && !(rec && rec.t === 'holiday' && hol === 'חג') ? `<span class="hname">${esc(hol)}</span>` : ''}
      ${rec ? `<span class="chip t-${rec.t}">${TYPES[rec.t].short}</span>${rec.f ? `<span class="frac">${rec.f === 0.5 ? '½' : dnum(rec.f)}</span>` : ''}` : ''}
      ${rec && rec.n ? '<span class="notedot"></span>' : ''}
    </div>`;
  }
  return h + '</div>';
}

function weekList() {
  const [s] = weekRange();
  let h = '<div class="week">';
  for (let i = 0; i < 7; i++) {
    const dt = new Date(s); dt.setDate(s.getDate() + i);
    const y = dt.getFullYear(), m = dt.getMonth() + 1, d = dt.getDate();
    const { k, rec, hol, cls } = dayCellInfo(y, m, d);
    const wcls = cls.map(c => c === 'cell' ? 'wday' : c).join(' ');
    const status = rec ? `<span class="chip t-${rec.t}">${TYPES[rec.t].label}${rec.f && rec.f < 1 ? ` – ${rec.f === 0.5 ? 'חצי יום' : dnum(rec.f) + ' יום'}` : ''}</span>` : `<span class="muted">${dow(y, m, d) === 6 ? 'שבת – מנוחה' : 'יום רגיל'}</span>`;
    h += `<div class="${wcls}" data-act="day" data-k="${k}">
      <div class="dbox"><b>${d}</b><span>${WD_LONG[dow(y, m, d)]}</span></div>
      <div class="info">${status}${hol ? ` <span class="chip t-holiday" style="opacity:.75">${esc(hol)}</span>` : ''}
      ${rec && rec.n ? `<div class="muted">📝 ${esc(rec.n)}</div>` : ''}</div>
      <span class="muted">›</span>
    </div>`;
  }
  return h + '</div>';
}

function monthSummaryCard(y, m) {
  const c = calcMonth(y, m), L = ledger(y, m);
  return `<div class="card">
    <div class="spread"><h2>סיכום ${HE_MONTHS[m - 1]} ${y}</h2>
      <button class="btn small" data-act="markAllSat">סמן את כל השבתות כעבודה</button></div>
    ${!c.started ? '<div class="warnbox">חודש זה לפני תאריך תחילת העבודה (בהגדרות).</div>' : ''}
    ${c.isActual ? '<div class="muted" style="margin-bottom:8px">📥 חודש מיובא: הסכומים כפי ששולמו. בקובץ אין תאריכים, אז הימים שובצו ביומן אוטומטית (מסומנים בקו מקווקו) – אפשר להזיז אותם.</div>' : ''}
    ${c.a.note ? `<div class="muted" style="margin-bottom:8px">📝 ${esc(c.a.note)}</div>` : ''}
    <div class="stats">
      <div class="stat"><div class="k">שבתות שעבדה</div><div class="v">${c.c.shabbat}</div></div>
      <div class="stat"><div class="k">חגים שעבדה</div><div class="v">${c.c.holiday}</div></div>
      <div class="stat"><div class="k">ימי חופש החודש</div><div class="v">${usedDays(c.c.vacation)}</div></div>
      <div class="stat ${L.vac < 0 ? 'warn' : ''}"><div class="k">יתרת חופש</div><div class="v">${days2(L.vac)}</div></div>
      <div class="stat"><div class="k">ברוטו</div><div class="v">${money(c.gross)}</div></div>
      <div class="stat"><div class="k">עלות מעסיק</div><div class="v">${money(c.employerCost)}</div></div>
    </div>
    ${L.vac < 0 ? '<div class="warnbox">יתרת ימי החופש שלילית – אפשר לסמן ימים כ"חופש ללא תשלום" במקום.</div>' : ''}
  </div>`;
}

/* ----- day sheet ----- */
function openDaySheet(k) {
  const [y, m, d] = parseYmd(k), rec = S.days[k] || {}, hol = holOf(y, m, d);
  const custom = S.settings.holidayMode === 'custom', isHol = k in S.holidays, quota = num(S.settings.holidaysPerYear), used = holidaysUsed(y);
  const sh = $('#sheet');
  sh.innerHTML = `
    <h2>יום ${WD_LONG[dow(y, m, d)]}, ${heDate(y, m, d)}</h2>
    <div class="muted">${hebDateStr(y, m, d)}${hol ? ' · ' + esc(hol) : ''}</div>
    ${rec.est ? '<div class="warnbox">היום הזה שובץ אוטומטית מהייבוא – בקובץ יש רק ספירה חודשית, בלי תאריכים. אפשר לשנות או להעביר ליום הנכון.</div>' : ''}
    <div class="typegrid">
      ${Object.entries(TYPES).map(([t, v]) => `<button data-act="pickType" data-t="${t}" class="${rec.t === t ? 'on' : ''}"><i style="background:${v.color}"></i>${v.label}</button>`).join('')}
      <button data-act="pickType" data-t="" class="${!rec.t ? 'on' : ''}"><i style="background:#ddd"></i>ללא סימון</button>
    </div>
    <label class="chk half-row ${HALF_TYPES.includes(rec.t) ? '' : 'hidden'}" style="margin:0 0 10px"><input type="checkbox" id="sh-half" ${rec.f === 0.5 ? 'checked' : ''}> חצי יום בלבד (0.50) – בחצי השני עבדה</label>
    ${custom ? `<div class="card" style="background:var(--brand-2);padding:10px;margin:0 0 10px">
      <label class="chk" style="margin:0"><input type="checkbox" id="sh-hol" ${isHol ? 'checked' : ''}> יום חג שלה (בחרה ${used} מתוך ${quota} ב-${y})</label>
      <input type="text" id="sh-holname" placeholder="שם החג, למשל: דיוואלי" value="${esc(S.holidays[k] || '')}" style="margin-top:6px;width:100%;font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:10px">
      <div class="muted" style="margin-top:4px">אם עבדה ביום החג – לסמן גם "עבדה בחג" (+ תשלום חג).</div></div>` : ''}
    <label class="f">הערה<textarea id="sh-note" rows="2" placeholder="למשל: נסעה לבקר משפחה">${esc(rec.n || '')}</textarea></label>
    <label class="f" style="margin-top:10px">החל על טווח עד תאריך (לא חובה)
      <input type="date" id="sh-until" min="${k}"></label>
    <div class="muted" style="margin-top:4px">בטווח של חופש/מחלה/ללא תשלום – שבתות וחגים מדולגים אוטומטית.</div>
    <div class="row" style="margin-top:14px">
      <button class="btn primary" data-act="saveDay" data-k="${k}" style="flex:1">שמירה</button>
      <button class="btn" data-act="closeSheet">ביטול</button>
    </div>`;
  sh.dataset.type = rec.t || '';
  sh.classList.remove('hidden'); $('#sheet-backdrop').classList.remove('hidden');
}
function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheet-backdrop').classList.add('hidden'); }

const HALF_TYPES = ['vacation', 'sick', 'unpaid']; // absences that can be taken as half a day
function setDay(k, t, note, half) {
  if (!t && !note) delete S.days[k];
  else S.days[k] = Object.assign({ t: t || 'work' }, note ? { n: note } : {}, half && HALF_TYPES.includes(t) ? { f: 0.5 } : {});
  if (S.days[k] && !t && note) S.days[k].t = 'work';
  if (t) consumeEstimate(k, t);
}
/* marking the real date of something an import placed automatically moves it: one estimated day of that type goes away */
function consumeEstimate(k, t) {
  const mk = k.slice(0, 7), fc = (S.months[mk] || {}).fileCounts;
  if (!fc || fc[t] == null) return;
  const same = Object.keys(S.days).filter(x => x.startsWith(mk + '-') && S.days[x].t === t);
  const total = same.reduce((n, x) => n + (S.days[x].f ?? 1), 0);
  if (total <= num(fc[t]) + 0.001) return;
  const est = same.filter(x => x !== k && S.days[x].est).sort((a, b) => (S.days[a].f ?? 1) - (S.days[b].f ?? 1) || b.localeCompare(a));
  if (est.length) delete S.days[est[0]];
}

/* ----- salary ----- */
function viewSalary() {
  const { y, m } = ui, mk = mkey(y, m), a = S.months[mk] || {};
  const field = (key, label, ph = '0') => `<label class="f">${label}<input type="number" inputmode="decimal" step="any" data-madj="${key}" value="${esc(a[key])}" placeholder="${ph}"></label>`;
  const st = S.settings;
  const defaultHavraa = st.havraaMode === 'monthly' ? r2(num(st.havraaAmount) / 12) : (m === num(st.havraaMonth) ? num(st.havraaAmount) : 0);
  const noRates = !ratesFor(mk).base && !a.actual;
  return `${noRates ? '<div class="warnbox">עוד לא הוזן שכר – יש למלא שכר חודשי ותעריפי שבת/חג ב<b>הגדרות</b>, או לייבא קובץ.</div>' : ''}<div class="card">
    <div class="spread">
      <button class="iconbtn" data-act="monPrev">›</button>
      <div class="navtitle">${HE_MONTHS[m - 1]} ${y}</div>
      <button class="iconbtn" data-act="monNext">‹</button>
    </div></div>
    <div class="card" id="sal-calc">${salCalcHTML(y, m)}</div>
    <div class="card">
      <h2>התאמות לחודש</h2>
      <div class="grid2">
        ${field('bonus', 'תוספת / בונוס (₪)')}
        ${field('advance', 'מקדמה ששולמה (₪)')}
        ${field('deduction', 'ניכוי אחר מהעובדת (₪)')}
        ${field('redeemDays', 'פדיון ימי חופש (ימים)')}
        ${field('havraa', 'הבראה בחודש זה (₪)', String(defaultHavraa))}
      </div>
      <h3>ספירה ידנית נוספת (לנתוני עבר בלי פירוט יומי)</h3>
      <div class="grid2">
        ${field('extraShabbat', 'שבתות נוספות')}
        ${field('extraHoliday', 'חגים נוספים')}
        ${field('extraVacation', 'ימי חופש נוספים')}
        ${field('extraSick', 'ימי מחלה נוספים')}
        ${field('extraUnpaid', 'ימים ללא תשלום נוספים')}
      </div>
      <label class="f" style="margin-top:10px">הערה לחודש<input type="text" data-madj="note" value="${esc(a.note || '')}"></label>
      <label class="chk"><input type="checkbox" data-madj="paid" ${a.paid ? 'checked' : ''}> שולם</label>
    </div>
    <div class="card list-actions">
      <h2>ייצוא החודש</h2>
      <div class="row"><button class="btn primary" data-act="exportMenu" data-kind="both">תלוש + דוח נוכחות</button></div>
      <div class="row"><button class="btn" data-act="exportMenu" data-kind="payslip">תלוש</button>
      <button class="btn" data-act="exportMenu" data-kind="attendance">דוח נוכחות</button></div>
      <div class="muted">אחרי הלחיצה בוחרים פורמט (PDF / Excel / CSV) ושפה (עברית / English).</div>
    </div>`;
}

function salCalcHTML(y, m) {
  const c = calcMonth(y, m), L = ledger(y, m);
  if (!c.started) return '<div class="warnbox">חודש זה לפני תאריך תחילת העבודה (ניתן לשנות בהגדרות).</div>';
  const line = (label, v, cls = '', sub = '') => `<tr class="${cls}"><td>${label}${sub ? ` <span class="muted">${sub}</span>` : ''}</td><td class="num">${money(v)}</td></tr>`;
  const banner = c.isActual ? `<div class="warnbox">הסכומים בחודש הזה יובאו מקובץ (${esc(c.a.actual.source || '')}) ומוצגים כפי ששולמו בפועל.
    <button class="btn small" data-act="dropActual" style="margin-top:6px">חישוב מחדש לפי היומן וההגדרות</button></div>` : '';
  return `${banner}<h2>תשלום לעובדת</h2>
  <table>
    ${line('שכר בסיס', c.base)}
    ${c.c.shabbat ? line('שבתות', c.shabbatPay, '', `${c.c.shabbat} × ${money(c.r.shabbat)}`) : ''}
    ${c.c.holiday ? line('חגים', c.holidayPay, '', `${c.c.holiday} × ${money(c.r.holiday)}`) : ''}
    ${c.havraa ? line('דמי הבראה', c.havraa) : ''}
    ${c.bonus ? line('תוספת / בונוס', c.bonus) : ''}
    ${c.redeem ? line('פדיון ימי חופש', c.redeem, '', `${dnum(c.redeemDays)} × ${money(c.daily)}`) : ''}
    ${c.unpaidDed ? line('ניכוי ימים ללא תשלום', -c.unpaidDed, '', `${c.c.unpaid} × ${money(c.daily)}`) : ''}
    ${line('סה״כ ברוטו', c.gross, 'total')}
    ${c.advance ? line('מקדמה ששולמה', -c.advance) : ''}
    ${c.deduction ? line('ניכויים', -c.deduction) : ''}
    ${line('נטו לתשלום לעובדת', c.net, 'total')}
  </table>
  <h3>הפרשות ותשלומי מעסיק</h3>
  <table>
    ${line('ביטוח לאומי', c.bl, '', `${c.blPct}% מהברוטו`)}
    ${line('פנסיה', c.pension, '', `${c.pensionPct}% מ-${money(c.pensionBase)}`)}
    ${line('פיצויים', c.severance, '', `${c.sevPct}% מ-${money(c.pensionBase)}`)}
    ${line('ביטוח בריאות', c.health)}
    ${line('עלות מעסיק כוללת', c.employerCost, 'total')}
  </table>
  <h3>יתרות</h3>
  <table>
    <tr><td>ימי חופש: פתיחה ${days2(L.vOpen)} + צבירה ${days2(L.vAcc)} − ניצול ${days2(L.vUsed)}${L.vRedeem ? ` − פדיון ${days2(L.vRedeem)}` : ''}${L.vAdj ? ` ${L.vAdj > 0 ? '+' : '−'} התאמה ליתרה בקובץ ${days2(Math.abs(L.vAdj))}` : ''}</td><td class="num"><b>${days2(L.vac)}</b></td></tr>
    <tr><td>ימי מחלה: פתיחה ${days2(L.sOpen)} + צבירה ${days2(L.sAcc)} − ניצול ${days2(L.sUsed)}</td><td class="num"><b>${days2(L.sick)}</b></td></tr>
  </table>`;
}

/* ----- year ----- */
function yearRows(Y) {
  return Array.from({ length: 12 }, (_, i) => ({ c: calcMonth(Y, i + 1), L: ledger(Y, i + 1) }));
}
function viewYear() {
  const Y = ui.yearY, rows = yearRows(Y);
  const minis = rows.map(({ c, L }, i) => {
    const m = i + 1;
    let g = '';
    for (let k = 0; k < dow(Y, m, 1); k++) g += '<i class="e"></i>';
    for (let d = 1; d <= dim(Y, m); d++) {
      const rec = S.days[ymd(Y, m, d)];
      const cls = rec ? 't-' + rec.t + (rec.est ? ' est' : '') : (dow(Y, m, d) === 6 ? 'sat' : showHol(Y, m, d) ? 'hol' : '');
      g += `<i class="${cls}"></i>`;
    }
    return `<div class="mini" data-act="gotoMonth" data-y="${Y}" data-m="${m}">
      <h4>${HE_MONTHS[i]}</h4><div class="g">${g}</div>
      <div class="ms">ש׳ ${c.c.shabbat} · ח׳ ${c.c.holiday} · חופש ${usedDays(c.c.vacation)}</div></div>`;
  }).join('');
  const T = k => rows.reduce((s, r) => s + r.c[k], 0);
  const TC = k => rows.reduce((s, r) => s + r.c.c[k], 0);
  const tr = rows.map(({ c, L }, i) => `<tr class="click" data-act="gotoSalary" data-y="${Y}" data-m="${i + 1}">
    <td>${HE_MONTHS[i]}${c.a.paid ? ' ✓' : ''}</td><td>${c.c.shabbat}</td><td>${c.c.holiday}</td><td>${usedDays(c.c.vacation)}</td><td>${c.c.sick}</td><td>${L.before ? '–' : days2(L.vac)}</td>
    <td class="num">${money(c.gross)}</td><td class="num">${money(c.bl)}</td><td class="num">${money(c.pension)}</td><td class="num">${money(c.severance)}</td><td class="num">${money(c.health)}</td><td class="num">${money(c.employerCost)}</td></tr>`).join('');
  return `<div class="card"><div class="spread">
      <button class="iconbtn" data-act="yearPrev">›</button><div class="navtitle">${Y}</div><button class="iconbtn" data-act="yearNext">‹</button>
    </div></div>
    <div class="card">
      <div class="stats">
        <div class="stat"><div class="k">שבתות בשנה</div><div class="v">${TC('shabbat')}</div></div>
        <div class="stat"><div class="k">חגים בשנה</div><div class="v">${TC('holiday')}</div></div>
        <div class="stat"><div class="k">ימי חופש שנוצלו</div><div class="v">${usedDays(TC('vacation'))}</div></div>
        <div class="stat"><div class="k">ברוטו שנתי</div><div class="v">${money(T('gross'))}</div></div>
        <div class="stat"><div class="k">עלות מעסיק שנתית</div><div class="v">${money(T('employerCost'))}</div></div>
        <div class="stat"><div class="k">יתרת חופש בסוף השנה</div><div class="v">${days2(rows[11].L.vac)}</div></div>
        ${S.settings.holidayMode === 'custom' ? `<div class="stat ${holidaysUsed(Y) > num(S.settings.holidaysPerYear) ? 'warn' : ''}"><div class="k">ימי חג (מכסה ${esc(S.settings.holidaysPerYear)})</div><div class="v">${holidaysUsed(Y)} / ${esc(S.settings.holidaysPerYear)}</div></div>` : ''}
      </div>
    </div>
    <div class="card"><div class="minis">${minis}</div>${legendHTML()}</div>
    <div class="card"><div class="spread"><h2>פירוט חודשי</h2><button class="btn small" data-act="yearXlsx">ייצוא ל-Excel</button></div>
    <div class="tablewrap"><table class="yeartable">
      <tr><th>חודש</th><th>שבתות</th><th>חגים</th><th>חופש</th><th>מחלה</th><th>יתרת חופש</th><th class="num">ברוטו</th><th class="num">ב״ל</th><th class="num">פנסיה</th><th class="num">פיצויים</th><th class="num">בריאות</th><th class="num">עלות</th></tr>
      ${tr}
      <tr class="total"><td>סה״כ</td><td>${TC('shabbat')}</td><td>${TC('holiday')}</td><td>${usedDays(TC('vacation'))}</td><td>${TC('sick')}</td><td></td>
      <td class="num">${money(T('gross'))}</td><td class="num">${money(T('bl'))}</td><td class="num">${money(T('pension'))}</td><td class="num">${money(T('severance'))}</td><td class="num">${money(T('health'))}</td><td class="num">${money(T('employerCost'))}</td></tr>
    </table></div><div class="muted" style="margin-top:6px">הקשה על שורה פותחת את חישוב השכר של אותו חודש.</div></div>`;
}

/* ----- data (import/export) ----- */
function viewData() {
  const p = ui.importPreview;
  const lb = S.settings.lastBackup;
  return `<div class="card">
    <h2>ייבוא נתונים רטרואקטיבי (CSV / Excel)</h2>
    <div class="muted">שני פורמטים נתמכים: <b>יומי</b> – עמודות <code>תאריך</code>, <code>סוג</code>, <code>הערה</code>;
     <b>חודשי</b> – עמודות <code>חודש</code>, <code>שבתות</code>, <code>חגים</code>, <code>חופש</code>, <code>מחלה</code>, <code>מקדמה</code>, <code>בונוס</code>.
     סוג יכול להיות: שבת / חג / חופש / מחלה / ללא תשלום / עבודה.</div>
    <div class="row" style="margin-top:10px">
      <label class="btn primary">בחירת קובץ<input type="file" id="importFile" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></label>
      <button class="btn" data-act="templateXlsx">הורדת תבנית</button>
    </div>
    ${p ? importPreviewHTML(p) : ''}
  </div>
  <div class="card list-actions">
    <h2>ייצוא</h2>
    <div class="row"><button class="btn" data-act="attYearXlsx">נוכחות שנתית ${ui.yearY} – Excel</button><button class="btn" data-act="yearXlsx">חישוב שכר שנתי ${ui.yearY} – Excel</button></div>
    <div class="row"><button class="btn" data-act="allXlsx">כל הנתונים מתחילת העבודה – Excel</button></div>
    <div class="muted">תלוש חודשי – במסך "שכר".</div>
  </div>
  <div class="card list-actions">
    <h2>גיבוי ושחזור</h2>
    <div class="muted">הנתונים נשמרים רק באפליקציה. גיבוי נשמר ${isNative() ? `בטלפון בתיקייה <b>Documents/${BACKUP_DIR}</b>` : 'לתיקיית ההורדות'}.
      ${lb ? `גיבוי אחרון: ${new Date(lb).toLocaleDateString('he-IL')} (${daysSinceBackup()} ימים).` : '<b>עדיין לא בוצע גיבוי.</b>'}</div>
    <div class="grid2">
      <label class="f">פורמט הגיבוי<select data-bind="settings.backupFormat">
        <option value="both" ${S.settings.backupFormat === 'both' ? 'selected' : ''}>JSON + CSV</option>
        <option value="json" ${S.settings.backupFormat === 'json' ? 'selected' : ''}>JSON (גיבוי מלא)</option>
        <option value="csv" ${S.settings.backupFormat === 'csv' ? 'selected' : ''}>CSV (נוכחות יומית בלבד)</option></select></label>
    </div>
    <label class="chk"><input type="checkbox" data-bind="settings.autoBackup" ${S.settings.autoBackup ? 'checked' : ''}> גיבוי אוטומטי אחת לשבוע ${isNative() ? '(נשמר במכשיר בפתיחת האפליקציה)' : '(תזכורת)'}</label>
    <div class="muted">JSON שומר הכול (הגדרות, התאמות חודשיות, נוכחות). CSV נפתח ב-Excel ומכיל את הנוכחות היומית, וניתן לטעון אותו חזרה דרך "ייבוא".</div>
    <div class="row"><button class="btn primary" data-act="backupDevice">שמירת גיבוי במכשיר</button>
    <button class="btn" data-act="backupShare">שליחת גיבוי (מייל / Drive)</button></div>
    <div class="row"><label class="btn">שחזור מגיבוי JSON<input type="file" id="restoreFile" accept=".json,application/json" hidden></label></div>
    <div class="row"><button class="btn danger" data-act="wipe">מחיקת כל הנתונים</button></div>
  </div>`;
}

function importPreviewHTML(p) {
  const nM = p.months.length + p.actual.length, g = p.suggest;
  const totals = p.actual.reduce((t, x) => (t.sh += x.counts.shabbat, t.ho += x.counts.holiday, t.va += x.counts.vacation, t), { sh: 0, ho: 0, va: 0 });
  return `<div class="warnbox" style="margin-top:12px">
    <b>${esc(p.fileName)}</b> – ${esc(p.layout.join(' · ') || 'לא זוהה מבנה')}<br>
    נמצאו ${p.days.length} ימים ו-${nM} חודשים לייבוא.
    ${p.skippedFuture ? `<br>${p.skippedFuture} חודשים עתידיים (תחזית) דולגו.` : ''}
    ${p.errors.length ? `<br>${p.errors.length} שורות לא זוהו (למשל: ${esc(p.errors.slice(0, 3).join(' | '))})` : ''}
    ${p.days.length ? `<br>טווח: ${p.days[0].k} עד ${p.days[p.days.length - 1].k}` : ''}
    ${p.overwrite ? `<br>${p.overwrite} ימים קיימים יוחלפו.` : ''}
    ${p.warnings.map(w => `<br>⚠️ ${esc(w)}`).join('')}
  </div>
  ${p.actual.length ? `<div class="tablewrap" style="max-height:260px;overflow:auto"><table>
    <tr><th>חודש</th><th class="num">שכר</th><th>שבתות</th><th>חגים</th><th>חופש</th><th class="num">הבראה</th><th class="num">ב״ל</th><th class="num">פנסיה</th><th class="num">פיצויים</th></tr>
    ${p.actual.map(x => `<tr><td style="white-space:nowrap">${x.mk}</td><td class="num">${money(x.actual.base)}</td><td>${x.counts.shabbat} × ${r2(x.rate)}</td><td>${x.counts.holiday}</td><td>${x.counts.vacation ? days2(x.counts.vacation) : ''}${x.counts.unpaid ? ` +${days2(x.counts.unpaid)} ל״ת` : ''}</td>
      <td class="num">${x.actual.havraa ? money(x.actual.havraa) : ''}</td><td class="num">${money(x.actual.bl)}</td><td class="num">${money(x.actual.pension)}</td><td class="num">${money(x.actual.severance)}</td></tr>`).join('')}
    <tr class="total"><td>סה״כ</td><td></td><td>${totals.sh}</td><td>${totals.ho}</td><td>${days2(totals.va)}</td><td colspan="4"></td></tr>
  </table></div>
  <label class="f" style="margin-top:10px">תאריך תחילת עבודה<input type="date" id="imp-start" value="${p.startDate}"></label>
  ${g ? `<label class="chk"><input type="checkbox" id="imp-settings" checked> לעדכן את ההגדרות לחודשים הבאים לפי החודש האחרון בקובץ:
    שכר ${money(g.base)}, שבת/חג ${money(g.shabbat)}, ב״ל ${g.blRate}%, בריאות ${money(g.health)}, פנסיה ${g.pensionRate}%, פיצויים ${g.severanceRate}% (מ-${g.from})</label>` : ''}
  ${g && g.vacBalance != null ? `<div class="muted">יתרת חופש בסוף הקובץ: ${days2(g.vacBalance)} ימים.</div>` : ''}` : ''}
  ${p.days.length ? `<div class="tablewrap" style="max-height:200px;overflow:auto"><table>${p.days.slice(0, 40).map(d => `<tr><td>${d.k}</td><td>${d.t ? TYPES[d.t].label : 'ניקוי'}</td><td>${esc(d.n || '')}</td></tr>`).join('')}${p.days.length > 40 ? `<tr><td colspan="3" class="muted">ועוד ${p.days.length - 40}…</td></tr>` : ''}</table></div>` : ''}
  ${p.months.length ? `<div class="tablewrap"><table><tr><th>חודש</th><th>שבתות</th><th>חגים</th><th>חופש</th><th>מחלה</th></tr>${p.months.map(x => `<tr><td>${x.mk}</td><td>${x.extraShabbat ?? ''}</td><td>${x.extraHoliday ?? ''}</td><td>${x.extraVacation ?? ''}</td><td>${x.extraSick ?? ''}</td></tr>`).join('')}</table></div>` : ''}
  <div class="row" style="margin-top:10px"><button class="btn primary" data-act="applyImport">אישור וייבוא</button><button class="btn" data-act="cancelImport">ביטול</button></div>`;
}

/* ----- settings ----- */
function viewSettings() {
  const st = S.settings;
  const f = (path, label, type = 'number', extra = '') => {
    const v = path.split('.').reduce((o, k) => o[k], S);
    return `<label class="f">${label}<input type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} data-bind="${path}" value="${esc(v)}" ${extra}></label>`;
  };
  return `<div class="card"><h2>פרטים</h2><div class="grid2">
      ${f('settings.workerName', 'שם המטפלת', 'text')}
      ${f('settings.workerId', 'דרכון / ת.ז.', 'text')}
      ${f('settings.employerName', 'שם המעסיק', 'text')}
      ${f('settings.patientName', 'שם המטופלת', 'text')}
      ${f('settings.startDate', 'תאריך תחילת עבודה', 'date')}
    </div></div>
    <div class="card"><h2>שכר ותעריפים</h2>
      <div class="muted">אפשר להוסיף תקופה חדשה כשהשכר משתנה – החישוב לוקח את התעריף לפי החודש.</div>
      ${st.ratePeriods.map((p, i) => `<div class="grid2" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
        <label class="f">מחודש<input type="month" data-rp="${i}" data-field="from" value="${esc(p.from)}"></label>
        <label class="f">שכר חודשי (₪)<input type="number" step="any" inputmode="decimal" data-rp="${i}" data-field="base" value="${esc(p.base)}"></label>
        <label class="f">שבת – ליום (₪)<input type="number" step="any" inputmode="decimal" data-rp="${i}" data-field="shabbat" value="${esc(p.shabbat)}"></label>
        <label class="f">חג – ליום (₪)<input type="number" step="any" inputmode="decimal" data-rp="${i}" data-field="holiday" value="${esc(p.holiday)}"></label>
        ${st.ratePeriods.length > 1 ? `<button class="btn small danger" data-act="delPeriod" data-i="${i}">מחיקת תקופה</button>` : ''}
      </div>`).join('')}
      <button class="btn small" style="margin-top:10px" data-act="addPeriod">+ תקופת שכר חדשה</button>
    </div>
    <div class="card"><h2>הפרשות מעסיק</h2><div class="grid2">
      ${f('settings.blRate', 'ביטוח לאומי (% מהברוטו)')}
      ${f('settings.healthIns', 'ביטוח בריאות חודשי (₪)')}
      ${f('settings.pensionRate', 'פנסיה (%)')}
      ${f('settings.severanceRate', 'פיצויים (%)')}
    </div>
    <label class="chk"><input type="checkbox" data-bind="settings.pensionOnExtras" ${st.pensionOnExtras ? 'checked' : ''}> לחשב פנסיה ופיצויים גם על תשלומי שבת וחג</label>
    <div class="muted">הבראה ופדיון חופשה לא נכללים בבסיס לפנסיה.</div></div>
    <div class="card"><h2>חופשה, מחלה והבראה</h2><div class="grid2">
      ${f('settings.vacationPerMonth', 'צבירת ימי חופש לחודש')}
      ${f('settings.openingVacation', 'יתרת חופש פתיחה (ימים)')}
      ${f('settings.sickPerMonth', 'צבירת ימי מחלה לחודש')}
      ${f('settings.openingSick', 'יתרת מחלה פתיחה (ימים)')}
      ${f('settings.havraaAmount', 'הבראה שנתית (₪)')}
      <label class="f">אופן תשלום הבראה<select data-bind="settings.havraaMode">
        <option value="annual" ${st.havraaMode === 'annual' ? 'selected' : ''}>פעם בשנה</option>
        <option value="monthly" ${st.havraaMode === 'monthly' ? 'selected' : ''}>פריסה חודשית</option></select></label>
      <label class="f">חודש תשלום הבראה<select data-bind="settings.havraaMonth">
        ${HE_MONTHS.map((n, i) => `<option value="${i + 1}" ${num(st.havraaMonth) === i + 1 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      ${f('settings.dailyDivisor', 'מחלק ליום עבודה (לפדיון / ללא תשלום)')}
      ${f('settings.workerMonthlyDeduction', 'ניכוי קבוע מהעובדת בכל חודש (₪)')}
    </div>
    <div class="grid2" style="margin-top:10px">
      <label class="f">חגים ביומן<select data-bind="settings.holidayMode" data-rerender="1">
        <option value="custom" ${st.holidayMode === 'custom' ? 'selected' : ''}>החגים שהיא בחרה (מסמנים ביומן)</option>
        <option value="jewish" ${st.holidayMode === 'jewish' ? 'selected' : ''}>חגי ישראל</option>
        <option value="none" ${st.holidayMode === 'none' ? 'selected' : ''}>בלי חגים</option></select></label>
      ${f('settings.holidaysPerYear', 'מכסת ימי חג בשנה')}
    </div>
    <div class="muted">בחגים שבחרה: מקישים על יום ביומן ומסמנים "יום חג שלה". הספירה מול המכסה מופיעה בתצוגה השנתית.</div>
    </div>
    <div class="card muted">כל הנתונים נשמרים מקומית על המכשיר בלבד. החישוב הוא כלי עזר ואינו תחליף לייעוץ של רו״ח / יועץ שכר.</div>`;
}

/* ===== export helpers ===== */
function isNative() { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }

async function saveFile(name, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  if (isNative()) {
    const call = (p, m, o) => window.Capacitor.nativePromise(p, m, o);
    const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    try {
      await call('Filesystem', 'writeFile', { path: name, data: b64, directory: 'CACHE' });
      const { uri } = await call('Filesystem', 'getUri', { path: name, directory: 'CACHE' });
      await call('Share', 'share', { title: name, url: uri, dialogTitle: 'שמירה / שליחה' });
    } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('שגיאה בשמירה: ' + (e && e.message)); }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ===== backup ===== */
const BACKUP_DIR = 'נוכחות-מטפלת';
const BACKUP_EVERY_DAYS = 7;
const daysSinceBackup = () => S.settings.lastBackup ? Math.floor((Date.now() - new Date(S.settings.lastBackup)) / 864e5) : Infinity;
const hasData = () => Object.keys(S.days).length > 0 || Object.keys(S.months).length > 0;

function toCsv(rows) {
  return '﻿' + rows.map(r => r.map(v => /[",\n\r]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? '')).join(',')).join('\r\n');
}
function backupFiles() {
  const n = new Date(), stamp = `${ymd(n.getFullYear(), n.getMonth() + 1, n.getDate())}_${pad(n.getHours())}${pad(n.getMinutes())}`;
  const fmt = S.settings.backupFormat || 'both', files = [];
  if (fmt !== 'csv') files.push({ name: `גיבוי_${stamp}.json`, data: JSON.stringify(S, null, 1), mime: 'application/json' });
  if (fmt !== 'json') {
    const rows = [['תאריך', 'סוג', 'הערה'], ...Object.keys(S.days).sort().map(k => { const [y, m, d] = parseYmd(k); return [heDate(y, m, d), TYPES[S.days[k].t].short, S.days[k].n || '']; })];
    files.push({ name: `גיבוי_נוכחות_${stamp}.csv`, data: toCsv(rows), mime: 'text/csv' });
  }
  return files;
}

/* save straight to the device: Documents/<BACKUP_DIR> on Android, downloads in a browser */
async function saveToDevice(name, data, mime) {
  if (!isNative()) {
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return 'הורדות';
  }
  await window.Capacitor.nativePromise('Filesystem', 'writeFile', { path: `${BACKUP_DIR}/${name}`, data, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
  return `Documents/${BACKUP_DIR}`;
}

async function runBackup(mode, auto = false) {
  const files = backupFiles();
  try {
    let where = '';
    for (const f of files) where = mode === 'share' ? (await saveFile(f.name, f.data, f.mime), '') : await saveToDevice(f.name, f.data, f.mime);
    S.settings.lastBackup = new Date().toISOString(); save();
    if (ui.view === 'data') render();
    toast((auto ? 'גיבוי שבועי אוטומטי נשמר' : 'הגיבוי נשמר') + (where ? ` ב-${where}` : ''));
    return true;
  } catch (e) {
    console.error(e);
    toast('הגיבוי נכשל: ' + (e && e.message || e) + (auto ? ' – אפשר לגבות ידנית במסך קבצים' : ''));
    return false;
  }
}

/* weekly: on native save automatically, in a browser show a reminder */
let _autoBackupRunning = false;
async function weeklyBackupCheck() {
  if (_autoBackupRunning || !hasData() || daysSinceBackup() < BACKUP_EVERY_DAYS) return;
  if (S.settings.autoBackup && isNative()) {
    _autoBackupRunning = true;
    await runBackup('device', true);
    _autoBackupRunning = false;
  } else {
    setTimeout(() => toast(`תזכורת: עברו ${daysSinceBackup() === Infinity ? 'יותר מ-7' : daysSinceBackup()} ימים מהגיבוי האחרון (מסך קבצים)`), 1500);
  }
}

function wbFromSheets(sheets, rtl = true) {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: rtl }] };
  for (const [name, aoa, widths, fmt] of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // fmt: { column index: number format } – e.g. vacation days always shown as 0.00
    if (fmt) for (let r = 1; r < aoa.length; r++) for (const [ci, z] of Object.entries(fmt)) {
      const cell = ws[XLSX.utils.encode_cell({ r, c: +ci })]; if (cell && cell.t === 'n') cell.z = z;
    }
    ws['!cols'] = (widths || aoa[0].map(() => 14)).map(w => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  return wb;
}
async function saveXlsx(name, sheets, rtl = true) {
  const out = XLSX.write(wbFromSheets(sheets, rtl), { bookType: 'xlsx', type: 'array' });
  await saveFile(name, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  toast('הקובץ נוצר: ' + name);
}
const fileTag = () => (S.settings.workerName ? '_' + S.settings.workerName.replace(/[^\p{L}\p{N}]+/gu, '_') : '');

/* ===== export documents (Hebrew / English) ===== */
const TR = {
  he: {
    dir: 'rtl', locale: 'he-IL', months: HE_MONTHS, wd: WD_LONG,
    types: Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.label])),
    rest: 'שבת – מנוחה', workday: 'יום עבודה',
    attHead: ['תאריך', 'יום', 'תאריך עברי', 'חג', 'סטטוס', 'הערה'],
    hol: h => h,
    payslip: 'תלוש שכר', attendance: 'דוח נוכחות',
    employer: 'מעסיק', patient: 'מטופלת', worker: 'עובדת', workerId: 'דרכון / ת.ז.', start: 'תחילת עבודה', month: 'חודש',
    earnings: 'תשלומים', base: 'שכר בסיס', shabbat: 'שבתות', holiday: 'חגים', havraa: 'דמי הבראה', bonus: 'תוספת / בונוס',
    redeem: 'פדיון ימי חופש', unpaidDed: 'ניכוי ימים ללא תשלום', gross: 'סה״כ ברוטו', deductions: 'ניכויים', advance: 'מקדמה',
    otherDed: 'ניכויים', net: 'נטו לתשלום', employerSec: 'הפרשות מעסיק', bl: 'ביטוח לאומי', pension: 'פנסיה', severance: 'פיצויים',
    health: 'ביטוח בריאות', cost: 'עלות מעסיק כוללת', attSec: 'נוכחות', workDays: 'ימי עבודה (משוער)', shabbatW: 'שבתות שעבדה',
    holidayW: 'חגים שעבדה', vacation: 'ימי חופשה', sick: 'ימי מחלה', unpaid: 'ימים ללא תשלום', balances: 'יתרות',
    vacBal: 'יתרת חופשה', sickBal: 'יתרת מחלה', summary: 'סיכום', amount: 'סכום',
    generated: d => `הופק ב-${d}. מסמך עזר לחישוב שכר.`, sigEmp: 'חתימת מעסיק', sigWorker: 'חתימת עובדת',
    file: { payslip: 'תלוש', attendance: 'נוכחות', both: 'תלוש_ונוכחות' },
  },
  en: {
    dir: 'ltr', locale: 'en-GB',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    wd: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    types: { shabbat: 'Worked Shabbat', holiday: 'Worked holiday', vacation: 'Vacation (day off)', sick: 'Sick day', unpaid: 'Unpaid leave', work: 'Worked (regular day)' },
    rest: 'Shabbat – rest day', workday: 'Work day',
    attHead: ['Date', 'Day', 'Hebrew date', 'Holiday', 'Status', 'Note'],
    hol: h => ({ 'ראש השנה': 'Rosh Hashana', 'יום כיפור': 'Yom Kippur', 'סוכות': 'Sukkot', 'שמחת תורה': 'Simchat Torah', 'פסח': 'Passover', 'שביעי של פסח': 'Passover (7th day)', 'שבועות': 'Shavuot', 'יום העצמאות': 'Independence Day' }[h] || h),
    payslip: 'Payslip', attendance: 'Attendance report',
    employer: 'Employer', patient: 'Patient', worker: 'Employee', workerId: 'Passport / ID', start: 'Start date', month: 'Month',
    earnings: 'Earnings', base: 'Base salary', shabbat: 'Shabbat work', holiday: 'Holiday work', havraa: 'Recuperation pay (Havra\'a)', bonus: 'Bonus / addition',
    redeem: 'Vacation days paid out', unpaidDed: 'Unpaid days deduction', gross: 'Total gross', deductions: 'Deductions', advance: 'Advance paid',
    otherDed: 'Other deductions', net: 'Net to pay', employerSec: 'Employer contributions', bl: 'National Insurance (Bituach Leumi)', pension: 'Pension', severance: 'Severance fund',
    health: 'Health insurance', cost: 'Total employer cost', attSec: 'Attendance', workDays: 'Work days (approx.)', shabbatW: 'Shabbats worked',
    holidayW: 'Holidays worked', vacation: 'Vacation days', sick: 'Sick days', unpaid: 'Unpaid days', balances: 'Balances',
    vacBal: 'Vacation balance (days)', sickBal: 'Sick leave balance (days)', summary: 'Summary', amount: 'Amount',
    generated: d => `Generated on ${d}. Salary calculation aid.`, sigEmp: 'Employer signature', sigWorker: 'Employee signature',
    file: { payslip: 'payslip', attendance: 'attendance', both: 'payslip_attendance' },
  },
};
const _hebEnY = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const hebDateIn = (lang, y, m, d) => lang === 'en' ? _hebEnY.format(new Date(Date.UTC(y, m - 1, d, 12))) : hebDateStr(y, m, d);

function attendanceRows(fromY, fromM, toY, toM, lang = 'he') {
  const T = TR[lang], rows = [T.attHead];
  let y = fromY, m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    for (let d = 1; d <= dim(y, m); d++) {
      const rec = S.days[ymd(y, m, d)], w = dow(y, m, d), h = holOf(y, m, d);
      const status = rec ? T.types[rec.t] + (rec.f && rec.f < 1 ? (lang === 'en' ? ` (${rec.f === 0.5 ? 'half day' : rec.f + ' day'})` : ` – ${rec.f === 0.5 ? 'חצי יום' : dnum(rec.f) + ' יום'}`) : '') : (w === 6 ? T.rest : T.workday);
      rows.push([heDate(y, m, d), T.wd[w], hebDateIn(lang, y, m, d), h ? T.hol(h) : '', status, rec?.n || '']);
    }
    [y, m] = addMonths(y, m, 1);
  }
  return rows;
}
const ATT_W = [12, 11, 20, 16, 22, 30];

function attendanceSummary(y, m, lang = 'he') {
  const T = TR[lang], c = calcMonth(y, m).c;
  return [[T.workDays, c.workDays], [T.shabbatW, c.shabbat], [T.holidayW, c.holiday], [T.vacation, c.vacation], [T.sick, c.sick], ...(c.unpaid ? [[T.unpaid, c.unpaid]] : [])];
}
function monthSummaryRows(y, m, lang = 'he') { return [[], [TR[lang].summary], ...attendanceSummary(y, m, lang)]; }

function payslipModel(y, m, lang = 'he') {
  const T = TR[lang], c = calcMonth(y, m), L = ledger(y, m), st = S.settings;
  const earn = [[T.base, c.base]];
  if (c.c.shabbat) earn.push([`${T.shabbat} (${c.c.shabbat} × ${r2(c.r.shabbat)})`, c.shabbatPay]);
  if (c.c.holiday) earn.push([`${T.holiday} (${c.c.holiday} × ${r2(c.r.holiday)})`, c.holidayPay]);
  if (c.havraa) earn.push([T.havraa, c.havraa]);
  if (c.bonus) earn.push([T.bonus, c.bonus]);
  if (c.redeem) earn.push([`${T.redeem} (${dnum(c.redeemDays)})`, c.redeem]);
  if (c.unpaidDed) earn.push([`${T.unpaidDed} (${c.c.unpaid})`, -c.unpaidDed]);
  const ded = [];
  if (c.advance) ded.push([T.advance, c.advance]);
  if (c.deduction) ded.push([T.otherDed, c.deduction]);
  const emp = [[`${T.bl} (${c.blPct}%)`, c.bl], [`${T.pension} (${c.pensionPct}%)`, c.pension], [`${T.severance} (${c.sevPct}%)`, c.severance], [T.health, c.health]];
  const meta = [[T.worker, st.workerName || '—'], [T.workerId, st.workerId || '—'], [T.employer, st.employerName || '—'], ...(st.patientName ? [[T.patient, st.patientName]] : []), [T.start, heDate(...parseYmd(st.startDate))]];
  return { T, c, L, earn, ded, emp, meta, title: `${T.payslip} – ${T.months[m - 1]} ${y}`, att: attendanceSummary(y, m, lang), bal: [[T.vacBal, days2(L.vac)], [T.sickBal, days2(L.sick)]] };
}

/* --- HTML (for PDF) --- */
function docHTML(lang, title, bodies) {
  const T = TR[lang], start = T.dir === 'rtl' ? 'right' : 'left', end = T.dir === 'rtl' ? 'left' : 'right';
  return `<!doctype html><html lang="${lang}" dir="${T.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>
  <style>@page{size:A4;margin:12mm}body{font-family:Arial,"Noto Sans Hebrew",sans-serif;color:#111;margin:0;font-size:12px}
  h1{font-size:19px;margin:0 0 4px}h2{font-size:15px;margin:0 0 8px}.page{padding:4px}.page+.page{page-break-before:always;break-before:page}
  .hdr{display:flex;justify-content:space-between;gap:12px;border-bottom:2px solid #2f6f6a;padding-bottom:8px;margin-bottom:12px}
  .meta td{border:0;padding:1px 6px 1px 0}.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  table{width:100%;border-collapse:collapse;margin-bottom:10px}td,th{border-bottom:1px solid #ddd;padding:4px;text-align:${start};vertical-align:top}
  th{background:#e6f1ef}td.n{text-align:${end};direction:ltr;white-space:nowrap}tr.t td{font-weight:bold;border-top:2px solid #111}
  .att td,.att th{font-size:10.5px;padding:3px}.att tr.sat td{background:#f3f0fb}.att tr.hol td{background:#fdf3e8}
  .s-shabbat{color:#5a3fb5;font-weight:bold}.s-holiday{color:#b4641a;font-weight:bold}.s-vacation{color:#1f6fae;font-weight:bold}.s-sick{color:#b33;font-weight:bold}.s-unpaid{color:#555;font-weight:bold}
  .muted{color:#666;font-size:10px}.sig{margin-top:36px;display:flex;justify-content:space-between}</style></head><body>${bodies.join('')}</body></html>`;
}
const _metaHTML = meta => `<table class="meta">${meta.map(([k, v]) => `<tr><td>${esc(k)}:</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>`;
function payslipBody(y, m, lang) {
  const P = payslipModel(y, m, lang), T = P.T;
  const rows = arr => arr.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${money(v)}</td></tr>`).join('');
  const plain = arr => arr.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${esc(v)}</td></tr>`).join('');
  return `<div class="page"><div class="hdr"><div><h1>${esc(P.title)}</h1></div>${_metaHTML(P.meta)}</div>
  <div class="cols"><div>
  <table><tr><th colspan="2">${T.earnings}</th></tr>${rows(P.earn)}<tr class="t"><td>${T.gross}</td><td class="n">${money(P.c.gross)}</td></tr></table>
  ${P.ded.length ? `<table><tr><th colspan="2">${T.deductions}</th></tr>${rows(P.ded)}</table>` : ''}
  <table><tr class="t"><td>${T.net}</td><td class="n">${money(P.c.net)}</td></tr></table>
  </div><div>
  <table><tr><th colspan="2">${T.employerSec}</th></tr>${rows(P.emp)}<tr class="t"><td>${T.cost}</td><td class="n">${money(P.c.employerCost)}</td></tr></table>
  <table><tr><th colspan="2">${T.attSec}</th></tr>${plain(P.att)}</table>
  <table><tr><th colspan="2">${T.balances}</th></tr>${plain(P.bal)}</table>
  </div></div>
  <p class="muted">${T.generated(new Date().toLocaleDateString(T.locale))}</p>
  <div class="sig"><span>${T.sigEmp}: ____________</span><span>${T.sigWorker}: ____________</span></div></div>`;
}
function attendanceBody(y, m, lang) {
  const T = TR[lang], st = S.settings, rows = attendanceRows(y, m, y, m, lang);
  let body = '';
  for (let d = 1; d <= dim(y, m); d++) {
    const r = rows[d], rec = S.days[ymd(y, m, d)];
    const cls = dow(y, m, d) === 6 ? 'sat' : holOf(y, m, d) ? 'hol' : '';
    body += `<tr class="${cls}">${r.map((v, i) => `<td${i === 4 && rec ? ` class="s-${rec.t}"` : ''}>${esc(v)}</td>`).join('')}</tr>`;
  }
  const sum = attendanceSummary(y, m, lang).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v}</td></tr>`).join('');
  return `<div class="page"><div class="hdr"><div><h1>${T.attendance} – ${T.months[m - 1]} ${y}</h1></div>
  ${_metaHTML([[T.worker, st.workerName || '—'], [T.employer, st.employerName || '—']])}</div>
  <table class="att"><tr>${rows[0].map(h => `<th>${esc(h)}</th>`).join('')}</tr>${body}</table>
  <h2>${T.summary}</h2><table style="width:50%">${sum}</table>
  <div class="sig"><span>${T.sigEmp}: ____________</span><span>${T.sigWorker}: ____________</span></div></div>`;
}

/* --- spreadsheet rows (Excel / CSV) --- */
function payslipAoa(y, m, lang) {
  const P = payslipModel(y, m, lang), T = P.T, n = ([k, v]) => [k, r2(v)];
  return [[P.title], ...P.meta, [],
    [T.earnings, T.amount], ...P.earn.map(n), [T.gross, r2(P.c.gross)], [],
    ...(P.ded.length ? [[T.deductions, T.amount], ...P.ded.map(n), []] : []),
    [T.net, r2(P.c.net)], [],
    [T.employerSec, T.amount], ...P.emp.map(n), [T.cost, r2(P.c.employerCost)], [],
    [T.attSec], ...P.att, [], [T.balances], ...P.bal];
}
function attendanceAoa(y, m, lang) {
  const T = TR[lang];
  return [[`${T.attendance} – ${T.months[m - 1]} ${y}`], [], ...attendanceRows(y, m, y, m, lang), ...monthSummaryRows(y, m, lang)];
}

async function printHTML(html, name) {
  if (isNative()) {
    try { await window.Capacitor.nativePromise('HtmlPrint', 'print', { html, name }); }
    catch (e) { toast('הדפסה לא זמינה – נשמר כקובץ HTML'); await saveFile(name + '.html', html, 'text/html'); }
    return;
  }
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px';
  document.body.appendChild(fr);
  fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
  setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); }, 300);
}

/* kind: payslip | attendance | both ; fmt: pdf | xlsx | csv ; lang: he | en */
async function exportMonth(kind, fmt, lang, y = ui.y, m = ui.m) {
  const T = TR[lang], name = `${T.file[kind]}_${mkey(y, m)}${fileTag()}`;
  const parts = kind === 'both' ? ['payslip', 'attendance'] : [kind];
  if (fmt === 'pdf') {
    const bodies = parts.map(p => p === 'payslip' ? payslipBody(y, m, lang) : attendanceBody(y, m, lang));
    return printHTML(docHTML(lang, name, bodies), name);
  }
  const aoa = p => p === 'payslip' ? payslipAoa(y, m, lang) : attendanceAoa(y, m, lang);
  if (fmt === 'xlsx') {
    const sheets = parts.map(p => [p === 'payslip' ? T.payslip : T.attendance, aoa(p), p === 'payslip' ? [36, 18] : ATT_W]);
    return saveXlsx(name + '.xlsx', sheets, lang === 'he');
  }
  const rows = parts.flatMap((p, i) => [...(i ? [[], []] : []), ...aoa(p)]);
  await saveFile(name + '.csv', toCsv(rows), 'text/csv');
  toast('הקובץ נוצר: ' + name + '.csv');
}

function openExportSheet(kind) {
  const titles = { payslip: 'ייצוא תלוש', attendance: 'ייצוא דוח נוכחות', both: 'ייצוא תלוש + דוח נוכחות' };
  const lang = ui.exportLang;
  const sh = $('#sheet');
  sh.innerHTML = `<h2>${titles[kind]}</h2><div class="muted">${HE_MONTHS[ui.m - 1]} ${ui.y}</div>
    <div style="margin:14px 0 6px" class="muted">שפה</div>
    <div class="seg"><button data-act="exportLang" data-lang="he" class="${lang === 'he' ? 'on' : ''}">עברית</button>
    <button data-act="exportLang" data-lang="en" class="${lang === 'en' ? 'on' : ''}">English</button></div>
    <div style="margin:14px 0 6px" class="muted">פורמט</div>
    <div class="typegrid" style="grid-template-columns:1fr 1fr 1fr;margin-top:0">
      <button data-act="doExport" data-kind="${kind}" data-fmt="pdf"><b>PDF</b></button>
      <button data-act="doExport" data-kind="${kind}" data-fmt="xlsx"><b>Excel</b></button>
      <button data-act="doExport" data-kind="${kind}" data-fmt="csv"><b>CSV</b></button>
    </div>
    <div class="muted">PDF נפתח בחלון הדפסה – בוחרים שם "שמירה כ-PDF".</div>
    <button class="btn" style="width:100%;margin-top:12px" data-act="closeSheet">ביטול</button>`;
  sh.classList.remove('hidden'); $('#sheet-backdrop').classList.remove('hidden');
}

const DAYS_FMT = { 3: '0.00', 6: '0.00' }; // vacation used / vacation balance columns
function salaryRow(c, L) {
  return [c.mk, c.c.shabbat, c.c.holiday, c.c.vacation, c.c.sick, c.c.unpaid, L.before ? '' : r2(L.vac), r2(c.base), r2(c.shabbatPay), r2(c.holidayPay), r2(c.havraa), r2(c.bonus), r2(c.redeem), r2(-c.unpaidDed), r2(c.gross), r2(c.advance), r2(c.deduction), r2(c.net), r2(c.bl), r2(c.pension), r2(c.severance), r2(c.health), r2(c.employerCost), c.a.paid ? 'כן' : ''];
}
const SAL_HEAD = ['חודש', 'שבתות', 'חגים', 'חופש', 'מחלה', 'ללא תשלום', 'יתרת חופש', 'בסיס', 'תשלום שבתות', 'תשלום חגים', 'הבראה', 'בונוס', 'פדיון חופש', 'ניכוי ל״ת', 'ברוטו', 'מקדמה', 'ניכויים', 'נטו', 'ביטוח לאומי', 'פנסיה', 'פיצויים', 'ביטוח בריאות', 'עלות מעסיק', 'שולם'];

/* ===== import ===== */
/* Three layouts are recognised automatically, per sheet:
   1. daily        – columns: date, type, note
   2. monthly      – columns: month, shabbat count, holiday count, vacation, sick, advance, bonus, note
   3. yearly blocks – a row with a year (2024) followed by a header row "חודש | שכר | שבת | חג | ..."
                     and rows 1..12 with the AMOUNTS that were paid (the payments-workbook layout). */
const TYPE_WORDS = [
  ['unpaid', ['ללא תשלום', 'לא בתשלום', 'ל"ת', 'ל״ת', 'unpaid']],
  ['shabbat', ['שבת', 'shabbat', 'saturday', 'sabbath']],
  ['holiday', ['חג', 'holiday']],
  ['sick', ['מחלה', 'sick']],
  ['vacation', ['חופש', 'חופשה', 'vacation', 'לא עבדה', 'off', 'absent']],
  ['work', ['עבודה', 'עבדה', 'רגיל', 'work', 'worked']],
];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const normH = v => String(v ?? '').replace(/["״׳'`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const isNum = v => toNum(v) !== null;

function parseType(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'ניקוי' || s === 'clear' || s === '-') return '';
  for (const [t, words] of TYPE_WORDS) if (words.some(w => s.includes(w))) return t;
  return undefined;
}
function parseDateCell(v, order = 'dmy') {
  if (v instanceof Date && !isNaN(v)) return ymd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === 'number' && v > 20000 && v < 80000) { const o = XLSX.SSF.parse_date_code(v); return ymd(o.y, o.m, o.d); }
  const s = String(v ?? '').replace(BIDI, '').trim();
  let mt = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (mt) return validYmd(+mt[1], +mt[2], +mt[3]);
  mt = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (mt) { let y = +mt[3]; if (y < 100) y += 2000; return order === 'mdy' ? validYmd(y, +mt[1], +mt[2]) : validYmd(y, +mt[2], +mt[1]); }
  // "5 בדצמבר 2026", "5 Dec 2026", "December 5, 2026"
  const y4 = s.match(/(19|20)\d\d/);
  if (y4) {
    const low = s.toLowerCase(), hm = HE_MONTHS.findIndex(n => s.includes(n)), em = EN_MONTHS.findIndex(n => low.includes(n)), mi = hm >= 0 ? hm : em;
    const dm = s.replace(y4[0], ' ').match(/(^|\D)(\d{1,2})(\D|$)/);
    if (mi >= 0 && dm) return validYmd(+y4[0], mi + 1, +dm[2]);
  }
  return null;
}
function validYmd(y, m, d) { return m >= 1 && m <= 12 && d >= 1 && d <= dim(y, m) ? ymd(y, m, d) : null; }
/* day-first unless the file itself proves month-first (a "day" part above 12 in the second position) */
function detectDateOrder(values) {
  let dmy = false, mdy = false;
  for (const v of values) {
    const mt = typeof v === 'string' && v.replace(BIDI, '').trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
    if (!mt) continue;
    if (+mt[1] > 12) dmy = true;
    if (+mt[2] > 12) mdy = true;
  }
  return mdy && !dmy ? 'mdy' : 'dmy';
}
function parseMonthCell(v) {
  if (v instanceof Date && !isNaN(v)) return mkey(v.getFullYear(), v.getMonth() + 1);
  if (typeof v === 'number' && v > 20000 && v < 80000) { const o = XLSX.SSF.parse_date_code(v); return mkey(o.y, o.m); }
  const s = String(v ?? '').replace(BIDI, '').trim(), low = s.toLowerCase();
  let mt = s.match(/^(\d{4})[-/.](\d{1,2})$/) || s.match(/^(\d{4})[-/.](\d{1,2})[-/.]/); if (mt && +mt[2] <= 12) return mkey(+mt[1], +mt[2]);
  mt = s.match(/^(\d{1,2})[-/.](\d{4})/); if (mt && +mt[1] <= 12) return mkey(+mt[2], +mt[1]);
  const yy = s.match(/\d{4}/);
  if (!yy) return null;
  const hm = HE_MONTHS.findIndex(n => s.includes(n));
  if (hm >= 0) return mkey(+yy[0], hm + 1);
  const em = EN_MONTHS.findIndex(n => low.includes(n));
  if (em >= 0) return mkey(+yy[0], em + 1);
  return null;
}
/* exact header match first, then "contains" */
function findCol(hdr, names) {
  const H = hdr.map(normH), N = names.map(normH);
  let i = H.findIndex(h => N.includes(h));
  if (i < 0) i = H.findIndex(h => h && h.length <= 30 && N.some(n => h.includes(n)));
  return i;
}
const COLS = {
  date: ['תאריך', 'date'], month: ['חודש', 'month'], type: ['סוג', 'type', 'סטטוס', 'status', 'נוכחות'], note: ['הערה', 'הערות', 'note', 'notes'],
  shabbat: ['שבתות', 'שבת', 'shabbat'], holiday: ['חגים', 'חג', 'holiday', 'holidays'], vacation: ['ימי חופש', 'חופש', 'חופשה', 'vacation'], sick: ['מחלה', 'sick'],
  advance: ['מקדמה', 'advance'], bonus: ['בונוס', 'תוספת', 'bonus'],
  salary: ['שכר', 'salary'], total: ['סהכ שולם', 'total paid'], bl: ['ביטוח לאומי', 'bituach leumi', 'national insurance'], health: ['ביטוח בריאות', 'health'],
  pension: ['פנסיה', 'pension'], severance: ['פיצויים', 'severance'], havraa: ['הבראה', 'havraa', 'recuperation'],
};
const colsOf = (hdr, keys) => Object.fromEntries(keys.map(k => [k, findCol(hdr, COLS[k])]));
const yearOf = v => { const n = toNum(v); return n !== null && Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : null; };

async function readImportFile(file) {
  let wb;
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('�')) text = new TextDecoder('windows-1255').decode(buf);
    wb = XLSX.read(text.replace(/^﻿/, ''), { type: 'string', raw: true });
  } else {
    wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  }
  const out = { fileName: file.name, days: [], months: [], actual: [], errors: [], warnings: [], overwrite: 0, skippedFuture: 0, layout: [] };
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: '' });
    if (parseYearBlocks(rows, out)) { out.layout.push(`${sn}: טבלת תשלומים שנתית`); continue; }
    const hi = rows.findIndex(r => {
      const c = colsOf(r, ['date', 'month', 'type', 'note', 'shabbat', 'holiday', 'vacation', 'sick', 'advance', 'bonus']);
      return (c.date >= 0 && (c.type >= 0 || c.note >= 0)) || (c.month >= 0 && ['shabbat', 'holiday', 'vacation', 'sick', 'advance', 'bonus'].some(k => c[k] >= 0));
    });
    if (hi < 0) continue;
    const hdr = rows[hi], c = colsOf(hdr, Object.keys(COLS));
    const body = rows.slice(hi + 1).filter(r => !r.every(x => x === '' || x == null));
    if (c.date >= 0) {
      out.layout.push(`${sn}: נוכחות יומית`);
      const order = detectDateOrder(body.map(r => r[c.date]));
      if (order === 'mdy') out.warnings.push(`בגיליון "${sn}" התאריכים זוהו כחודש/יום/שנה (פורמט אמריקאי).`);
      for (const r of body) {
        const k = parseDateCell(r[c.date], order);
        const t = c.type >= 0 ? parseType(r[c.type]) : undefined;
        const n = c.note >= 0 ? String(r[c.note] ?? '').trim() : '';
        if (!k || (t === undefined && !n)) { out.errors.push(r.filter(Boolean).join(',')); continue; }
        out.days.push({ k, t: t === undefined ? 'work' : t, n });
      }
    } else {
      out.layout.push(`${sn}: סיכום חודשי`);
      const map = { extraShabbat: 'shabbat', extraHoliday: 'holiday', extraVacation: 'vacation', extraSick: 'sick', advance: 'advance', bonus: 'bonus', note: 'note' };
      for (const r of body) {
        const mk = parseMonthCell(r[c.month]);
        if (!mk) { out.errors.push(r.filter(Boolean).join(',')); continue; }
        const o = { mk };
        for (const [k, col] of Object.entries(map)) if (c[col] >= 0 && r[c[col]] !== '') o[k] = k === 'note' ? String(r[c[col]]) : num(r[c[col]]);
        out.months.push(o);
      }
    }
  }
  out.days.sort((a, b) => a.k.localeCompare(b.k));
  if (out.actual.length || out.months.length) out.warnings.push('בקובץ יש ספירה חודשית בלבד – הימים ישובצו ביומן אוטומטית (שבתות בשבתות, חופש מתחילת החודש) ויסומנו כמשוערים. אפשר לתקן כל יום.');
  out.actual.sort((a, b) => a.mk.localeCompare(b.mk));
  out.overwrite = out.days.filter(d => S.days[d.k]).length;
  const dbl = [...out.months.map(x => x.mk), ...out.actual.map(x => x.mk)].filter(mk => Object.keys(S.days).some(k => k.startsWith(mk)));
  if (dbl.length) out.warnings.push(`ב-${dbl.length} חודשים יש כבר סימונים יומיים ביומן – הספירה מהקובץ תשלים אותם ולא תיספר פעמיים.`);
  if (out.actual.length) {
    const first = out.actual[0].mk, last = out.actual.at(-1);
    out.startDate = S.settings.startDate.slice(0, 7) === first ? S.settings.startDate : `${first}-01`;
    const A = last.actual, gross = A.base + A.shabbatPay + A.holidayPay + A.havraa;
    out.suggest = {
      from: mkey(...addMonths(...parseYmd(last.mk + '-01').slice(0, 2), 1)),
      base: A.base, shabbat: r2(last.rate), holiday: r2(last.rate), health: A.health,
      blRate: gross ? Math.round(A.bl / gross * 1000) / 10 : S.settings.blRate,
      pensionRate: A.base ? Math.round(A.pension / A.base * 1000) / 10 : S.settings.pensionRate,
      severanceRate: A.base ? Math.round(A.severance / A.base * 1000) / 10 : S.settings.severanceRate,
      vacBalance: last.vacBalance,
    };
  }
  return out;
}

/* yearly blocks of monthly payments; returns true when the sheet has this layout */
function parseYearBlocks(rows, out) {
  const blocks = [];
  for (let i = 0; i < rows.length; i++) {
    const Y = yearOf(rows[i][0]);
    if (!Y) continue;
    for (let j = i + 1; j <= i + 3 && j < rows.length; j++) {
      const c = colsOf(rows[j], ['month', 'salary', 'shabbat']);
      if (c.month >= 0 && c.salary >= 0) { blocks.push({ Y, rateRow: rows[i], hi: j }); break; }
    }
  }
  if (!blocks.length) return false;
  const curMk = mkey(TY, TM), keys = ['month', 'salary', 'shabbat', 'holiday', 'total', 'bl', 'health', 'vacation', 'pension', 'severance', 'havraa'];
  let prevCols = null, rate = null, vacBal = null, prevBase = null;
  for (const b of blocks) {
    const c = colsOf(rows[b.hi], keys);
    if (prevCols) for (const k of keys) if (c[k] < 0) c[k] = prevCols[k];   // e.g. a header cell holding a number
    prevCols = c;
    b.hasHavraa = false;
    for (let r = b.hi + 1; r < rows.length && r <= b.hi + 13; r++) {
      const mm = rows[r][c.month];
      const mn = toNum(mm);
      if (mn >= 1 && mn <= 12 && c.havraa >= 0 && toNum(rows[r][c.havraa]) > 0) b.hasHavraa = true;
    }
    if (c.shabbat >= 0 && toNum(b.rateRow[c.shabbat]) && !rate) rate = toNum(b.rateRow[c.shabbat]);
    for (let r = b.hi + 1; r < rows.length; r++) {
      const row = rows[r], m = toNum(row[c.month]);
      if (yearOf(row[0]) && r !== b.hi) break;
      if (!(m !== null && Number.isInteger(m) && m >= 1 && m <= 12)) { if (normH(row[c.month]).startsWith('סהכ')) break; continue; }
      const mk = mkey(b.Y, m);
      const v = k => (c[k] >= 0 ? toNum(row[c[k]]) : null) ?? 0;
      const base = v('salary'), shP = v('shabbat'), hoP = v('holiday');
      if (!base && !shP && !hoP) continue;
      if (mk > curMk) { out.skippedFuture++; continue; }
      // counts from amounts: follow the per-day rate as it changes over the years
      const cnt = p => { if (!p) return 0; const k = Math.max(1, Math.round(p / (rate || p))); return k; };
      const nSh = cnt(shP); if (nSh) rate = shP / nSh;
      const nHo = cnt(hoP); if (nHo && !nSh) rate = hoP / nHo;
      const total = c.total >= 0 ? toNum(row[c.total]) : null;
      const havraa = b.hasHavraa ? v('havraa') : (total !== null ? Math.max(0, r2(total - base - shP - hoP)) : 0);
      // vacation: the sheet keeps a running balance; usage = previous + accrual − current
      const acc = num(S.settings.vacationPerMonth) || 1.16, hv = c.vacation >= 0 ? row[c.vacation] : '';
      let used = 0;
      // usage is kept exact to two decimals (0.5, 1.16, 2.32 …) – never rounded to whole days
      if (isNum(hv)) {
        const h = toNum(hv);
        // a balance saved as text keeps only the digits shown ("2" for 2.32): differences within that rounding are ignored
        const dec = typeof hv === 'string' ? (hv.replace(BIDI, '').split('.')[1] || '').length : 3;
        const tol = 0.5 * Math.pow(10, -dec) + 1e-9;
        if (vacBal === null) { const k = Math.round(h / acc); vacBal = Math.abs(k * acc - h) <= tol ? r2(k * acc) : h; }
        else {
          const diff = vacBal + acc - h;
          // exact when the cell holds the real number (or text with 2+ decimals);
          // only a balance saved with fewer digits ("9.9" for 9.94) can't say more than half days
          used = diff <= tol ? 0 : dec >= 2 ? r2(diff) : Math.max(0.5, Math.round(diff * 2) / 2);
          vacBal = r2(vacBal + acc - used);
        }
      }
      else if (/נוצל/.test(String(hv))) { used = r2((vacBal ?? 0) + acc); vacBal = 0; }
      else if (vacBal !== null) vacBal = r2(vacBal + acc);
      // a big drop in salary next to vacation used = the rest of the month was unpaid leave
      let unpaid = 0;
      if (prevBase && base < prevBase * 0.9 && used > 0) {
        let wd = 0; for (let d = 1; d <= dim(b.Y, m); d++) if (dow(b.Y, m, d) !== 6) wd++;
        unpaid = r2(Math.max(0, wd - used));
      }
      prevBase = base;
      const notes = row.filter((x, i) => typeof x === 'string' && x.trim() && i !== c.month && toNum(x) === null).map(x => x.replace(BIDI, '').trim());
      if (unpaid) notes.push(`ימים ללא תשלום – הערכה (${dnum(unpaid)})`);
      out.actual.push({ mk, rate: rate || 0, vacBalance: vacBal,
        counts: { shabbat: nSh, holiday: nHo, vacation: used, unpaid },
        actual: { base, shabbatPay: shP, holidayPay: hoP, havraa, bl: v('bl'), health: v('health'), pension: v('pension'), severance: v('severance'), source: out.fileName },
        note: notes.join(' · ') });
    }
  }
  return out.actual.length > 0 || out.skippedFuture > 0;
}

/* the file only has monthly counts: put them on calendar days so the month is coloured.
   Saturdays for Shabbat; her chosen holiday dates, then the first free weekday, for holidays;
   weekdays from the start of the month for vacation/sick, from the end for unpaid leave. */
function placeEstimates(mk, counts) {
  for (const k of Object.keys(S.days)) if (k.startsWith(mk + '-') && S.days[k].est) delete S.days[k];
  const [y, m] = parseYmd(mk + '-01'), days = [];
  for (let d = 1; d <= dim(y, m); d++) { const k = ymd(y, m, d); if (k >= S.settings.startDate) days.push({ k, sat: dow(y, m, d) === 6 }); }
  const marked = t => days.reduce((n, x) => n + (S.days[x.k]?.t === t ? (S.days[x.k].f ?? 1) : 0), 0);
  const put = (list, t, n) => {
    let left = r2(num(n) - marked(t));
    for (const x of list) {
      if (left <= 0.001) break;
      if (S.days[x.k]) continue;
      const f = left >= 1 ? 1 : r2(left);
      S.days[x.k] = f < 1 ? { t, est: 1, f } : { t, est: 1 };
      left = r2(left - f);
    }
  };
  const weekdays = days.filter(x => !x.sat);
  put(days.filter(x => x.sat), 'shabbat', counts.shabbat);
  put([...weekdays.filter(x => x.k in S.holidays), ...weekdays.filter(x => !(x.k in S.holidays))], 'holiday', counts.holiday);
  const free = weekdays.filter(x => !(x.k in S.holidays));
  put(free, 'vacation', counts.vacation);
  put(free, 'sick', counts.sick);
  put([...free].reverse(), 'unpaid', counts.unpaid);
}

/* how many days of a type are already marked in the calendar for a month */
const markedIn = (mk, t) => Object.keys(S.days).filter(k => k.startsWith(mk) && S.days[k].t === t).length;

function applyImportData(p, opts = {}) {
  for (const d of p.days) { if (!d.t && !d.n) delete S.days[d.k]; else S.days[d.k] = Object.assign({ t: d.t || 'work' }, d.n ? { n: d.n } : {}); }
  if (opts.startDate) S.settings.startDate = opts.startDate;
  const setCounts = (mk, counts) => {
    const a = (S.months[mk] = S.months[mk] || {});
    a.fileCounts = Object.fromEntries(Object.entries(counts).filter(([, v]) => v != null));
    for (const k of ['extraShabbat', 'extraHoliday', 'extraVacation', 'extraSick', 'extraUnpaid']) delete a[k];
    placeEstimates(mk, a.fileCounts);
    return a;
  };
  for (const mo of p.months) {
    const { mk, extraShabbat, extraHoliday, extraVacation, extraSick, ...rest } = mo;
    const a = setCounts(mk, { shabbat: extraShabbat, holiday: extraHoliday, vacation: extraVacation, sick: extraSick });
    Object.assign(a, rest);
  }
  for (const x of p.actual) {
    const a = setCounts(x.mk, x.counts);
    a.actual = x.actual;
    if (x.vacBalance != null) a.fileVacBal = x.vacBalance; else delete a.fileVacBal;
    delete a.havraa; delete a.redeemDays;
    if (x.note) a.note = x.note;
    else if (a.note && /^[\d.,\s·₪-]+$/.test(a.note)) delete a.note;   // leftovers of numbers read as text
  }
  if (opts.updateSettings && p.suggest) {
    const g = p.suggest, st = S.settings;
    st.ratePeriods = st.ratePeriods.filter(x => x.from < g.from);
    st.ratePeriods.push({ from: g.from, base: g.base, shabbat: g.shabbat, holiday: g.holiday });
    Object.assign(st, { healthIns: g.health, blRate: g.blRate, pensionRate: g.pensionRate, severanceRate: g.severanceRate });
    // the file's balance starts from zero on the start date, so an opening balance would be counted twice
    if (p.actual.some(x => x.vacBalance != null)) st.openingVacation = 0;
  }
}

/* ===== actions ===== */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2600);
}
function shiftMonth(k) { [ui.y, ui.m] = addMonths(ui.y, ui.m, k); ui.d = Math.min(ui.d, dim(ui.y, ui.m)); }

const actions = {
  nav: ds => { ui.view = ds.view; ui.brush = null; render(); window.scrollTo(0, 0); },
  calMode: ds => { ui.calMode = ds.mode; localStorage.setItem('calMode', ds.mode); render(); },
  calPrev: () => { ui.calMode === 'month' ? shiftMonth(-1) : shiftDays(-7); render(); },
  calNext: () => { ui.calMode === 'month' ? shiftMonth(1) : shiftDays(7); render(); },
  calToday: () => { ui.y = TY; ui.m = TM; ui.d = TD; render(); },
  brush: ds => { ui.brush = ui.brush === ds.t ? null : ds.t; render(); },
  day: ds => {
    if (!ui.brush) return openDaySheet(ds.k);
    const cur = S.days[ds.k];
    if (ui.brush === 'clear') delete S.days[ds.k];
    else if (cur && cur.t === ui.brush) { cur.n ? (cur.t = 'work') : delete S.days[ds.k]; }
    else {
      S.days[ds.k] = Object.assign({}, cur, { t: ui.brush }); delete S.days[ds.k].est; delete S.days[ds.k].f;
      consumeEstimate(ds.k, ui.brush);
      if (ui.brush === 'holiday' && S.settings.holidayMode === 'custom' && !(ds.k in S.holidays)) S.holidays[ds.k] = '';
    }
    save(); render();
  },
  pickType: (ds, el) => {
    $('#sheet').dataset.type = ds.t;
    document.querySelectorAll('#sheet .typegrid button').forEach(b => b.classList.toggle('on', b === el));
    $('#sheet .half-row').classList.toggle('hidden', !HALF_TYPES.includes(ds.t));
  },
  saveDay: ds => {
    const t = $('#sheet').dataset.type, note = $('#sh-note').value.trim(), until = $('#sh-until').value, half = $('#sh-half').checked;
    const hc = $('#sh-hol');
    if (hc) {
      const [hy] = parseYmd(ds.k), was = ds.k in S.holidays;
      if (hc.checked) S.holidays[ds.k] = $('#sh-holname').value.trim();
      else delete S.holidays[ds.k];
      if (t === 'holiday' && !(ds.k in S.holidays)) S.holidays[ds.k] = $('#sh-holname').value.trim();
      if ((hc.checked || t === 'holiday') && !was && holidaysUsed(hy) > num(S.settings.holidaysPerYear)) toast(`שימו לב: ${holidaysUsed(hy)} ימי חג ב-${hy} – מעל המכסה (${S.settings.holidaysPerYear})`);
    }
    if (until && until > ds.k) {
      let [y, m, d] = parseYmd(ds.k); let n = 0;
      const skipRest = ['vacation', 'sick', 'unpaid'].includes(t);
      for (;;) {
        const k = ymd(y, m, d);
        if (k > until) break;
        if (!(skipRest && (dow(y, m, d) === 6 || holOf(y, m, d)))) { setDay(k, t, note, half); n++; }
        const nx = new Date(y, m - 1, d + 1); y = nx.getFullYear(); m = nx.getMonth() + 1; d = nx.getDate();
      }
      toast(`סומנו ${n} ימים`);
    } else setDay(ds.k, t, note, half);
    save(); closeSheet(); render();
  },
  closeSheet,
  markAllSat: () => {
    const { y, m } = ui; let n = 0;
    for (let d = 1; d <= dim(y, m); d++) if (dow(y, m, d) === 6 && !S.days[ymd(y, m, d)]) { S.days[ymd(y, m, d)] = { t: 'shabbat' }; n++; }
    save(); render(); toast(n ? `סומנו ${n} שבתות` : 'כל השבתות כבר מסומנות');
  },
  monPrev: () => { shiftMonth(-1); render(); },
  monNext: () => { shiftMonth(1); render(); },
  yearPrev: () => { ui.yearY--; render(); },
  yearNext: () => { ui.yearY++; render(); },
  gotoMonth: ds => { ui.y = +ds.y; ui.m = +ds.m; ui.d = 1; ui.calMode = 'month'; ui.view = 'cal'; render(); window.scrollTo(0, 0); },
  gotoSalary: ds => { ui.y = +ds.y; ui.m = +ds.m; ui.view = 'salary'; render(); window.scrollTo(0, 0); },
  addPeriod: () => { const l = S.settings.ratePeriods.at(-1); S.settings.ratePeriods.push(Object.assign({}, l, { from: mkey(TY, TM) })); save(); render(); },
  delPeriod: ds => { S.settings.ratePeriods.splice(+ds.i, 1); save(); render(); },

  exportMenu: ds => openExportSheet(ds.kind),
  exportLang: ds => { ui.exportLang = ds.lang; localStorage.setItem('exportLang', ds.lang); document.querySelectorAll('#sheet [data-act=exportLang]').forEach(b => b.classList.toggle('on', b.dataset.lang === ds.lang)); },
  doExport: async ds => { closeSheet(); await exportMonth(ds.kind, ds.fmt, ui.exportLang); },
  attYearXlsx: () => saveXlsx(`נוכחות_${ui.yearY}${fileTag()}.xlsx`, [['נוכחות', attendanceRows(ui.yearY, 1, ui.yearY, 12), ATT_W]]),
  yearXlsx: () => {
    const Y = ui.yearY, rows = yearRows(Y).map(({ c, L }) => salaryRow(c, L));
    const tot = SAL_HEAD.map((_, i) => i === 0 ? 'סה״כ' : (i === 6 || i === 23) ? '' : r2(rows.reduce((s, r) => s + (+r[i] || 0), 0)));
    saveXlsx(`שכר_${Y}${fileTag()}.xlsx`, [['שכר ' + Y, [SAL_HEAD, ...rows, tot], null, DAYS_FMT], ['נוכחות ' + Y, attendanceRows(Y, 1, Y, 12), ATT_W]]);
  },
  allXlsx: () => {
    const [sy, sm] = parseYmd(S.settings.startDate); const rows = []; let y = sy, m = sm;
    while (y < TY || (y === TY && m <= TM)) { rows.push(salaryRow(calcMonth(y, m), ledger(y, m))); [y, m] = addMonths(y, m, 1); }
    saveXlsx(`כל_הנתונים${fileTag()}.xlsx`, [['שכר', [SAL_HEAD, ...rows], null, DAYS_FMT], ['נוכחות', attendanceRows(sy, sm, TY, TM), ATT_W]]);
  },
  templateXlsx: () => saveXlsx('תבנית_ייבוא.xlsx', [
    ['יומי', [['תאריך', 'סוג', 'הערה'], ['04/01/2025', 'שבת', ''], ['14/04/2025', 'חג', 'ערב פסח'], ['20/05/2025', 'חופש', 'נסיעה'], ['21/05/2025', 'חופש', ''], ['02/06/2025', 'מחלה', '']], [14, 14, 30]],
    ['חודשי', [['חודש', 'שבתות', 'חגים', 'חופש', 'מחלה', 'מקדמה', 'בונוס', 'הערה'], ['2024-11', 3, 0, 1, 0, 0, 0, ''], ['2024-12', 4, 0, 0, 2, 500, 0, '']], [10, 8, 8, 8, 8, 8, 8, 20]],
  ]),
  applyImport: () => {
    const p = ui.importPreview; if (!p) return;
    const sd = $('#imp-start'), upd = $('#imp-settings');
    applyImportData(p, { startDate: sd && sd.value ? sd.value : null, updateSettings: !!(upd && upd.checked) });
    toast(`יובאו ${p.days.length} ימים ו-${p.months.length + p.actual.length} חודשים`);
    ui.importPreview = null; save(); render();
  },
  cancelImport: () => { ui.importPreview = null; render(); },
  dropActual: () => {
    if (!confirm('לבטל את הסכומים שיובאו לחודש הזה ולחשב לפי היומן וההגדרות?')) return;
    const a = S.months[mkey(ui.y, ui.m)]; if (a) { delete a.actual; delete a.fileVacBal; } save(); render();
  },
  backupDevice: () => runBackup('device'),
  backupShare: () => runBackup('share'),
  wipe: () => {
    if (!confirm('למחוק את כל הנתונים מהמכשיר? לא ניתן לשחזר בלי קובץ גיבוי.')) return;
    S = defaultState(); save(); render(); toast('הנתונים נמחקו');
  },
};
function shiftDays(k) { const dt = new Date(ui.y, ui.m - 1, ui.d + k); ui.y = dt.getFullYear(); ui.m = dt.getMonth() + 1; ui.d = dt.getDate(); }

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = actions[el.dataset.act];
  if (fn) fn(el.dataset, el, e);
});

document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.bind) {
    const path = el.dataset.bind.split('.'); let o = S;
    for (const k of path.slice(0, -1)) o = o[k];
    o[path.at(-1)] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? num(el.value) : el.value;
    save(); $('#title').textContent = (S.settings.workerName ? S.settings.workerName + ' · ' : '') + ({ data: 'ייבוא וייצוא', settings: 'הגדרות' }[ui.view] || '');
    toast('נשמר');
  } else if (el.dataset.rp !== undefined) {
    const p = S.settings.ratePeriods[+el.dataset.rp];
    p[el.dataset.field] = el.dataset.field === 'from' ? el.value : num(el.value);
    save(); toast('נשמר');
  } else if (el.dataset.madj) {
    const mk = mkey(ui.y, ui.m), a = (S.months[mk] = S.months[mk] || {}), k = el.dataset.madj;
    if (el.type === 'checkbox') a[k] = el.checked;
    else if (el.type === 'number') { if (el.value === '') delete a[k]; else a[k] = num(el.value); }
    else a[k] = el.value;
    if (!Object.keys(a).length) delete S.months[mk];
    save(); $('#sal-calc').innerHTML = salCalcHTML(ui.y, ui.m);
  } else if (el.id === 'importFile' && el.files[0]) {
    try { ui.importPreview = await readImportFile(el.files[0]); render(); }
    catch (err) { console.error(err); toast('שגיאה בקריאת הקובץ: ' + err.message); }
  } else if (el.id === 'restoreFile' && el.files[0]) {
    try {
      const data = JSON.parse(await el.files[0].text());
      if (!data.settings || !data.days) throw new Error('קובץ גיבוי לא תקין');
      if (!confirm('השחזור יחליף את כל הנתונים הנוכחיים. להמשיך?')) return;
      localStorage.setItem(STORE_KEY, JSON.stringify(data)); S = load(); render(); toast('הנתונים שוחזרו');
    } catch (err) { toast('שגיאה: ' + err.message); }
  }
});

render();
weeklyBackupCheck();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') weeklyBackupCheck(); });
if ('serviceWorker' in navigator && !isNative() && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// expose for tests
window.__app = { calcMonth, ledger, holidayOf, countMonth, applyImportData, get S() { return S; }, set S(v) { S = v; }, readImportFile };
