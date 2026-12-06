// הלפרן שירות – אפליקציית קריאות שירות
const sb = supabase.createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey);
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => new Date().toISOString().slice(0, 10);
const fmt = d => d ? d.split('-').reverse().join('.') : '';
const ROLE_NAMES = {pending:'ממתין לאישור', worker:'מנהל עבודה', office:'בק אופיס', owner:'בעל החברה', dev:'מפתח'};

let me = null, profile = null, calls = [], current = null, editing = null, signup = false;

function toast(t){ const el=$('#toast'); el.textContent=t; el.hidden=false; clearTimeout(toast.t); toast.t=setTimeout(()=>el.hidden=true,2600); }
function can(...roles){ return profile && roles.includes(profile.role); }

function show(view){
  $$('main > section').forEach(s => s.hidden = s.id !== 'v-' + view);
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  if (view === 'list') renderList();
  if (view === 'dash') renderDash();
  if (view === 'report') renderReport();
  if (view === 'users') renderUsers();
  if (view === 'new' && !editing) resetForm();
  window.scrollTo(0, 0);
}

// ---------- כניסה ----------
$('#btnToggle').onclick = () => {
  signup = !signup;
  $('#lNameWrap').hidden = !signup;
  $('#btnLogin').textContent = signup ? 'הרשמה' : 'כניסה';
  $('#btnToggle').textContent = signup ? 'יש לי משתמש – כניסה' : 'משתמש חדש? הרשמה';
  $('#lPass').autocomplete = signup ? 'new-password' : 'current-password';
};
$('#btnLogin').onclick = async () => {
  const email = $('#lEmail').value.trim(), password = $('#lPass').value;
  $('#lMsg').textContent = '';
  if (!email || !password) { $('#lMsg').textContent = 'צריך מייל וסיסמה'; return; }
  const res = signup
    ? await sb.auth.signUp({ email, password, options: { data: { full_name: $('#lName').value.trim() }, emailRedirectTo: location.origin + location.pathname } })
    : await sb.auth.signInWithPassword({ email, password });
  if (res.error) { $('#lMsg').textContent = res.error.message; return; }
  if (signup && !res.data.session) { $('#lMsg').style.color = 'var(--ok)'; $('#lMsg').textContent = 'נשלח אליך מייל לאישור. אחרי האישור נכנסים כאן.'; }
};
const okMsg = (el, t) => { el.style.color = 'var(--ok)'; el.textContent = t; };
const badMsg = (el, t) => { el.style.color = 'var(--bad)'; el.textContent = t; };
$('#btnForgot').onclick = async () => {
  const email = $('#lEmail').value.trim();
  if (!email) { badMsg($('#lMsg'), 'כתוב קודם את המייל, ואז לחץ שוב על "שכחתי סיסמה"'); return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) badMsg($('#lMsg'), error.message);
  else okMsg($('#lMsg'), 'נשלח אליך מייל עם קישור לבחירת סיסמה חדשה. הקישור עובד פעם אחת.');
};
let recovering = false;
$('#btnSetPass').onclick = async () => {
  const p = $('#rPass').value;
  if (p.length < 8) { badMsg($('#rMsg'), 'לפחות 8 תווים'); return; }
  if (p !== $('#rPass2').value) { badMsg($('#rMsg'), 'הסיסמאות לא זהות'); return; }
  const { error } = await sb.auth.updateUser({ password: p });
  if (error) { badMsg($('#rMsg'), error.message); return; }
  recovering = false; history.replaceState(null, '', location.pathname);
  toast('הסיסמה עודכנה'); const { data } = await sb.auth.getUser(); start(data.user);
};
$('#btnMenu').onclick =() => { $('#menu').hidden = !$('#menu').hidden; };
$('#btnLogout').onclick = async () => { await sb.auth.signOut(); location.reload(); };
$$('#tabs button').forEach(b => b.onclick = () => { editing = null; show(b.dataset.view); });

sb.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') { recovering = true; $$('main > section').forEach(s => s.hidden = s.id !== 'v-reset'); return; }
  if (!recovering && session?.user && session.user.id !== me?.id) start(session.user);
});
if (location.hash.includes('type=recovery')) recovering = true;
if (location.hash.includes('error_code=otp_expired')) setTimeout(() => badMsg($('#lMsg'), 'הקישור מהמייל כבר נוצל או פג תוקף. אפשר להיכנס רגיל, או לבקש קישור חדש.'), 300);

async function start(user){
  me = user;
  const { data } = await sb.from('profiles').select('*').eq('id', user.id).single();
  profile = data || { role: 'pending', full_name: user.email };
  $('#whoami').innerHTML = `<b>${esc(profile.full_name || user.email)}</b><br><span class="hint">${ROLE_NAMES[profile.role]}</span>`;
  $('#btnMenu').hidden = false;
  if (profile.role === 'pending') {
    $$('main > section').forEach(s => s.hidden = s.id !== 'v-login');
    $('#v-login').innerHTML = `<h2>ההרשמה התקבלה ✅</h2><p>שלום ${esc(profile.full_name || '')}, החשבון שלך ממתין לאישור מנהל המערכת.</p><p class="hint">אחרי האישור – לרענן את הדף.</p><button class="ghost" onclick="location.reload()">רענון</button>`;
    return;
  }
  $('#tabs').hidden = false;
  $$('#tabs [data-roles]').forEach(b => b.hidden = !b.dataset.roles.split(',').includes(profile.role));
  if (profile.role === 'owner') $('#tabs [data-view="new"]').hidden = true;
  await loadCalls(); loadSites();
  sb.channel('calls').on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, () => loadCalls()).subscribe();
  // גיבוי לעדכון חי: רענון כל 20 שניות, ומיד כשחוזרים לאפליקציה
  setInterval(() => { if (!document.hidden && $('#v-new').hidden) loadCalls(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadCalls(); });
  window.addEventListener('focus', () => loadCalls());
  show(can('office', 'owner', 'dev') ? 'dash' : 'list');
  if (can('dev')) { const { count } = await sb.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'pending'); if (count) toast(`${count} משתמשים ממתינים לאישור – לשונית "משתמשים"`); }
}

// ---------- נתונים ----------
async function loadCalls(){
  const { data, error } = await sb.from('calls').select('*').order('num', { ascending: false });
  if (error) { toast('לא הצלחתי לטעון קריאות'); return; }
  calls = data;
  const regions = [...new Set(calls.map(c => c.region).filter(Boolean))];
  const sel = $('#fRegion'), cur = sel.value;
  sel.innerHTML = '<option value="">כל האזורים</option>' + regions.map(r => `<option>${esc(r)}</option>`).join('');
  sel.value = cur;
  const dsel = $('#dRegion'), dcur = dsel.value;
  dsel.innerHTML = '<option value="">כל האזורים – כל החברה</option>' + regions.map(r => `<option>${esc(r)}</option>`).join('');
  dsel.value = dcur;
  if (!$('#v-list').hidden) renderList();
  if (!$('#v-dash').hidden) renderDash();
  if (current && !$('#v-call').hidden) { current = calls.find(c => c.id === current.id) || current; renderCall(); }
}

function badge(s){ return `<span class="badge b-${esc((s||'').split(' ')[0])}">${esc(s || '—')}</span>`; }
const pending = c => c.close && !c.close.approved && !c.close.returned;
const badgeFor = c => pending(c) ? '<span class="badge b-pend">ממתינה לאישור</span>' : badge(c.status);
const OPEN = ['לבדיקה', 'בעבודה'];
const isLate = c => OPEN.includes(c.status) && c.sched && c.sched < today();
const days = d => d ? Math.max(0, Math.round((Date.now() - new Date(d)) / 864e5)) : '—';
function openCall(id){ current = calls.find(c => c.id === id); show('call'); renderCall(); }

// ---------- דשבורד ניהול ----------
function hbars(el, rows){
  const max = Math.max(1, ...rows.map(r => r[1]));
  el.innerHTML = rows.map(([l, v, col]) => `<div class="hbar"><span>${esc(l)}</span><i style="width:${v / max * 100}%;background:${col}"></i><em>${v}</em></div>`).join('');
}
function groupRows(list, key){
  const m = {};
  list.forEach(c => { const k = c[key] || '—'; m[k] = m[k] || [0, 0]; m[k][0]++; if (OPEN.includes(c.status)) m[k][1]++; });
  return Object.entries(m).sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0])
    .map(([k, [t, o]]) => `<tr><td>${esc(k)}</td><td class="r">${t}</td><td class="r">${o}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">אין נתונים</td></tr>';
}
function renderDash(){
  const dr = $('#dRegion').value;
  const L = dr ? calls.filter(c => (c.region || '—') === dr) : calls;
  const n = s => L.filter(c => c.status === s).length;
  const open = L.filter(c => OPEN.includes(c.status));
  const late = L.filter(isLate).length, pend = L.filter(pending).length;
  $('#dTitle').textContent = (open.length ? `${open.length} קריאות פתוחות מתוך ${L.length}` : 'אין קריאות פתוחות') + (dr ? ` · אזור ${dr}` : '');
  $('#dSub').textContent = `מצב נכון ל-${new Date().toLocaleDateString('he-IL')}` + (late ? ` · ${late} באיחור ממועד הביצוע` : '');
  $('#kpis').innerHTML = [['סה״כ קריאות', L.length, ''], ['פתוחות', open.length, 'o'], ['ממתינות לאישור סגירה', pend, 'p'], ['טופלו', n('טופל'), 'g'], ['באיחור', late, 'r'], ['לא באחריות', n('לא באחריות'), '']]
    .map(([l, v, c]) => `<div class="kpi ${c}"><span>${l}</span><b>${v}</b></div>`).join('');
  hbars($('#bStatus'), [['לבדיקה', n('לבדיקה'), '#f08a24'], ['בעבודה', n('בעבודה'), '#1f4aa8'], ['טופל', n('טופל'), '#17863f'], ['לא באחריות', n('לא באחריות'), '#8a949e']]);
  hbars($('#bCharge'), [['באחריות', L.filter(c => c.charge === 'באחריות').length, '#1f4aa8'], ['בתשלום', L.filter(c => c.charge === 'בתשלום').length, '#f08a24'], ['לא צוין', L.filter(c => !c.charge).length, '#8a949e']]);
  const regs = [...new Set(L.map(c => c.region || '—'))];
  $('#byRegion').innerHTML = regs.map(r => {
    const R = L.filter(c => (c.region || '—') === r), o = R.filter(c => OPEN.includes(c.status)), lt = R.filter(isLate).length;
    const mgrs = [...new Set(R.map(c => c.rmgr).filter(Boolean))].join(', ') || '—';
    return `<tr><td><b>${esc(r)}</b></td><td>${esc(mgrs)}</td><td class="r">${R.length}</td><td class="r">${o.length}</td><td class="r">${R.filter(c => c.status === 'טופל').length}</td><td class="r ${lt ? 'late' : ''}">${lt}</td></tr>`;
  }).join('');
  const canSet = can('office', 'dev');
  $('#openNote').hidden = !canSet;
  $('#openTb').innerHTML = open.sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(c => {
    const lt = isLate(c);
    const st = canSet ? `<select data-id="${esc(c.id)}" aria-label="סטטוס">${['לבדיקה', 'בעבודה', 'טופל', 'לא באחריות'].map(s => `<option${s === c.status ? ' selected' : ''}>${s}</option>`).join('')}</select>` : badgeFor(c);
    return `<tr class="click" data-id="${esc(c.id)}"><td class="num">${c.num}</td><td>${esc(c.region || '—')}</td><td>${esc(c.site)}</td><td>${esc(c.company)}</td><td>${esc(c.handler)}</td><td>${days(c.date)} ימים</td><td class="${lt ? 'late' : ''}">${fmt(c.sched) || '—'}${lt ? ' · באיחור' : ''}</td><td>${st}</td></tr>`;
  }).join('') || '<tr><td colspan="8" class="empty">כל הקריאות סגורות</td></tr>';
  $('#byCompany').innerHTML = groupRows(L, 'company');
  $('#byHandler').innerHTML = groupRows(L, 'handler');
}
$('#dRegion').onchange = renderDash;
$('#openTb').onchange = e => { const id = e.target.dataset.id; if (id) saveCall(id, { status: e.target.value }, 'הסטטוס עודכן'); };
$('#openTb').onclick = e => { if (e.target.tagName === 'SELECT' || e.target.tagName === 'OPTION') return; const tr = e.target.closest('tr[data-id]'); if (tr) openCall(tr.dataset.id); };

function filtered(){
  const q = $('#fSearch').value.trim(), st = $('#fStatus').value, rg = $('#fRegion').value;
  return calls.filter(c =>
    (!st || c.status === st) && (!rg || c.region === rg) &&
    (!q || [c.site, c.site_num, c.company, c.description, c.handler, c.reporter, String(c.num)].join(' ').includes(q)));
}
['#fSearch', '#fStatus', '#fRegion'].forEach(s => $(s).oninput = renderList);

function renderList(){
  const list = filtered();
  const count = s => calls.filter(c => c.status === s).length;
  const pending = calls.filter(c => c.close && !c.close.approved && !c.close.returned).length;
  $('#stats').innerHTML = ['לבדיקה', 'בעבודה', 'טופל', 'לא באחריות'].map(s => `<span class="stat">${s}: <b>${count(s)}</b></span>`).join('')
    + (pending && can('office', 'dev') ? `<span class="stat" style="border-color:var(--warn)">ממתינות לאישור סגירה: <b>${pending}</b></span>` : '');
  $('#listTb').innerHTML = list.length ? list.map(c => `<tr class="click" data-id="${esc(c.id)}"><td><input type="checkbox" class="sel" data-id="${esc(c.id)}" ${selected.has(c.id) ? 'checked' : ''} aria-label="סימון להדפסה"></td><td class="num">${c.num}</td><td>${fmt(c.date)}</td><td>${esc(c.region)}</td><td>${esc(c.site)}</td><td>${esc(c.site_num || '—')}</td><td>${esc(c.company)}</td><td>${esc(c.handler)}</td><td>${badgeFor(c)}</td></tr>`).join('')
    : '<tr><td colspan="9" class="empty">אין קריאות להצגה.</td></tr>';
  $$('#listTb tr[data-id]').forEach(el => el.onclick = e => { if (e.target.classList.contains('sel')) return; openCall(el.dataset.id); });
  $$('#listTb .sel').forEach(cb => cb.onchange = () => { cb.checked ? selected.add(cb.dataset.id) : selected.delete(cb.dataset.id); updSel(); });
  updSel();
  $('#list').innerHTML = list.length ? list.map(c => `
    <div class="item" data-id="${esc(c.id)}">
      <div class="h"><span>#${c.num} · ${esc(c.site)}</span>${badgeFor(c)}</div>
      <div class="s">${esc(c.company)} · ${esc(c.region)} · ${fmt(c.date)}${c.handler ? ' · מטפל: ' + esc(c.handler) : ''}</div>
      <div class="s">${esc((c.description || '').slice(0, 120))}</div>
      ${c.close && !c.close.approved && !c.close.returned ? '<div class="s" style="color:var(--warn)">⏳ סגירה ממתינה לאישור</div>' : ''}
    </div>`).join('') : '<p class="hint">אין קריאות להצגה.</p>';
  $$('#list .item').forEach(el => el.onclick = () => { current = calls.find(c => c.id === el.dataset.id); show('call'); renderCall(); });
}

// ---------- הדפסה / PDF ----------
const selected = new Set();
function updSel(){
  $('#selCount').textContent = selected.size;
  $('#btnPrintSel').disabled = !selected.size;
  $('#btnMailSel').disabled = !selected.size;
  const vis = $$('#listTb .sel');
  $('#selAll').checked = vis.length > 0 && vis.every(cb => cb.checked);
}
$('#selAll').onchange = e => { $$('#listTb .sel').forEach(cb => { cb.checked = e.target.checked; e.target.checked ? selected.add(cb.dataset.id) : selected.delete(cb.dataset.id); }); updSel(); };
$('#btnPrintSel').onclick = () => printCalls(calls.filter(c => selected.has(c.id)).sort((a, b) => a.num - b.num));
$('#btnPrintAll').onclick = () => { const l = filtered(); if (l.length > 40 && !confirm(`להדפיס ${l.length} קריאות?`)) return; printCalls([...l].sort((a, b) => a.num - b.num)); };

// ---------- שליחה במייל ----------
function callText(c){
  const cl = c.close, L = [];
  L.push(`קריאת שירות #${c.num} – ${pending(c) ? 'ממתינה לאישור סגירה' : c.status}`);
  L.push(`תאריך: ${fmt(c.date)} | חברה: ${c.company || '—'} | אזור: ${c.region || '—'}`);
  L.push(`אתר: ${c.site || '—'}${c.site_num ? " | מס' אתר: " + c.site_num : ''}`);
  L.push(`מדווח: ${c.reporter || '—'} | מטפל: ${c.handler || '—'} | חיוב: ${c.charge || '—'}`);
  if (c.sched) L.push(`מועד מתוכנן: ${fmt(c.sched)}`);
  L.push(`תיאור: ${c.description || '—'}`);
  if (c.treat) L.push(`טיפול: ${c.treat}`);
  if (cl) {
    L.push('— סגירה —');
    L.push(`נסגרה ע"י ${cl.by || '—'} בתאריך ${fmt(cl.date)} | תוצאה: ${cl.res || '—'}${cl.hand ? ' | נמסר ל: ' + cl.hand : ''}`);
    L.push(`מה בוצע: ${cl.desc || '—'}`);
    L.push(cl.approved ? `אושרה ע"י ${cl.approvedBy || ''} ${fmt(cl.approvedAt)}` : cl.returned ? 'הוחזרה לטיפול' : 'ממתינה לאישור');
  }
  return L.join('\n');
}
function mailCalls(list){
  if (!list.length) return;
  const subj = list.length === 1 ? `קריאת שירות #${list[0].num} – ${list[0].site || ''} – א. הלפרן` : `קריאות שירות (${list.length}) – א. הלפרן`;
  let body = list.map(callText).join('\n\n────────────\n\n');
  body += `\n\nלצפייה במערכת: ${location.origin + location.pathname}\nלקבלת הדוח כקובץ PDF: "הדפסה / PDF" ← שמירה כ-PDF, וצירוף למייל.`;
  if (body.length > 1800) body = body.slice(0, 1800) + '\n…(הרשימה קוצרה – מומלץ לצרף PDF)';
  location.href = `mailto:?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
}
$('#btnMailSel').onclick = () => mailCalls(calls.filter(c => selected.has(c.id)).sort((a, b) => a.num - b.num));

async function photoUrls(list){
  return Promise.all((list || []).map(async p => {
    if (p.path) { const { data } = await sb.storage.from('photos').createSignedUrl(p.path, 3600); return data?.signedUrl; }
    return p.url;
  })).then(a => a.filter(Boolean));
}
async function printCalls(list){
  if (!list.length) return;
  toast('מכין להדפסה…');
  const f = (l, v) => `<div class="pf"><span>${l}</span><b>${esc(v) || '—'}</b></div>`;
  const imgs = a => {
    if (!a.length) return '<p class="pnone">אין תמונות</p>';
    const n = Math.min(a.length, 9), cls = n <= 3 ? 'g1' : n <= 6 ? 'g2' : 'g3';
    return `<div class="pimgs ${cls}">${a.slice(0, 9).map(u => `<img src="${esc(u)}" alt="">`).join('')}</div>`;
  };
  const head = (c, title, st) => `<header class="phead"><img src="logo.png" alt=""><div><h1>${title} – קריאה #${c.num}</h1><p>א. הלפרן חברה לאיטום · ${esc(c.site)}${c.site_num ? ' · אתר ' + esc(c.site_num) : ''}</p></div><div class="pst">${esc(st)}<small>הופק ${new Date().toLocaleDateString('he-IL')}</small></div></header>`;
  const pages = await Promise.all(list.map(async c => {
    const cl = c.close, open = await photoUrls(c.photos), after = cl ? await photoUrls(cl.photos) : [];
    const st = pending(c) ? 'ממתינה לאישור סגירה' : c.status;
    const total = cl ? 2 : 1;
    let html = `<section class="ppage">${head(c, 'דוח פתיחת קריאה', st)}
      <div class="pgrid">${f('תאריך', fmt(c.date))}${f('חברה / לקוח', c.company)}${f('אתר', c.site)}${f("מס' אתר", c.site_num)}${f('אזור', c.region)}${f('מנהל אזור', c.rmgr)}${f('מדווח', c.reporter)}${f('מטפל', c.handler)}${f('מבצע', c.exec)}${f('חיוב', c.charge)}${f('מועד מתוכנן', fmt(c.sched))}${f('נפתח ע"י', c.filled_by)}</div>
      <h2>תיאור התקלה</h2><p class="ptext">${esc(c.description) || '—'}</p>
      <div class="p2"><div><h2>מקור הבעיה</h2><p class="ptext">${esc(c.source) || '—'}</p></div><div><h2>טיפול נדרש</h2><p class="ptext">${esc(c.treat) || '—'}</p></div></div>
      <h2>תמונות מהפתיחה</h2>${imgs(open)}
      <footer class="pfoot"><span>חתימת מנהל עבודה: ____________</span><span>עמוד 1 מתוך ${total}</span></footer></section>`;
    if (cl) html += `<section class="ppage">${head(c, 'דוח סגירת קריאה', st)}
      <div class="pgrid">${f('נסגרה ע"י', cl.by)}${f('תאריך סגירה', fmt(cl.date))}${f('תוצאה', cl.res)}${f('נמסר ל', cl.hand)}${f('חברה / לקוח', c.company)}${f('מטפל', c.handler)}${f('מבצע', c.exec)}${f('אישור', cl.approved ? `אושרה – ${cl.approvedBy || ''} ${fmt(cl.approvedAt)}` : cl.returned ? 'הוחזרה לטיפול' : 'ממתינה לאישור')}</div>
      <h2 class="pclose">מה בוצע</h2><p class="ptext">${esc(cl.desc) || '—'}</p>
      ${cl.rev ? `<h2>הערת החזרה</h2><p class="ptext">${esc(cl.rev)}</p>` : ''}
      <h2 class="pclose">תמונות אחרי הטיפול</h2>${imgs(after)}
      <footer class="pfoot"><span>חתימת מנהל עבודה: ____________</span><span>חתימת הלקוח: ____________</span><span>עמוד 2 מתוך 2</span></footer></section>`;
    return html;
  }));
  const area = $('#printArea');
  area.innerHTML = pages.join('');
  await Promise.all([...area.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  document.title = list.length === 1 ? `קריאת שירות ${list[0].num} – הלפרן` : `קריאות שירות – הלפרן (${list.length})`;
  window.print();
  document.title = 'הלפרן שירות';
}

// ---------- תמונות ----------
async function uploadPhotos(files, callKey){
  const out = [];
  for (const f of files) {
    const blob = await shrink(f);
    const path = `${callKey}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
    if (error) { toast('העלאת תמונה נכשלה'); continue; }
    out.push({ path });
  }
  return out;
}
function shrink(file, max = 1600){
  return new Promise(res => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => res(b || file), 'image/jpeg', 0.82);
    };
    img.onerror = () => res(file);
    img.src = URL.createObjectURL(file);
  });
}
async function photosHtml(list){
  if (!list?.length) return '<p class="hint">אין תמונות</p>';
  const parts = await Promise.all(list.map(async p => {
    if (p.path) {
      const { data } = await sb.storage.from('photos').createSignedUrl(p.path, 3600);
      return data ? `<a href="${data.signedUrl}" target="_blank"><img src="${data.signedUrl}" alt=""></a>` : '';
    }
    if (p.url) return `<a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="" onerror="this.outerHTML='<div class=ph>תמונה ב-Jotform – לחיצה לפתיחה</div>'"></a>`;
    return '<div class="ph">תמונה לא זמינה</div>';
  }));
  return `<div class="photos">${parts.join('')}</div>`;
}

// ---------- פרטי קריאה ----------
async function renderCall(){
  const c = current; if (!c) return;
  const cl = c.close;
  const mine = c.created_by === me.id;
  const canEdit = can('office', 'dev') || (can('worker') && mine);
  const rows = [['חברה', c.company], ['אתר', c.site], ["מס' אתר", c.site_num],['אזור', c.region], ['תאריך', fmt(c.date)], ['מדווח', c.reporter], ['מטפל', c.handler],
    ['מנהל אזור', c.rmgr], ['חיוב', c.charge], ['תאריך מתוכנן', fmt(c.sched)], ['מבצע', c.exec], ['תיאור', c.description], ['מקור', c.source], ['טיפול', c.treat]];
  let html = `<div class="row" style="justify-content:space-between"><h2>#${c.num} · ${esc(c.site)}</h2>${badge(c.status)}</div>
    <div class="kv">${rows.filter(r => r[1]).map(r => `<div>${r[0]}</div><div style="white-space:pre-wrap">${esc(r[1])}</div>`).join('')}</div>
    <b>תמונות מהפתיחה</b>${await photosHtml(c.photos)}`;
  if (cl) {
    html += `<div class="box"><b>סגירת הקריאה</b> ${cl.approved ? '✅ אושרה' : cl.returned ? '↩️ הוחזרה לטיפול' : '⏳ ממתינה לאישור'}
      <div class="kv"><div>נסגרה ע"י</div><div>${esc(cl.by)} · ${fmt(cl.date)}</div><div>תוצאה</div><div>${esc(cl.res)}</div>
      ${cl.hand ? `<div>נמסר ל</div><div>${esc(cl.hand)}</div>` : ''}<div>תיאור</div><div style="white-space:pre-wrap">${esc(cl.desc)}</div>
      ${cl.approved ? `<div>אושרה ע"י</div><div>${esc(cl.approvedBy)} · ${fmt(cl.approvedAt)}</div>` : ''}
      ${cl.rev ? `<div>הערת חזרה</div><div>${esc(cl.rev)}</div>` : ''}</div>${await photosHtml(cl.photos)}
      ${!cl.approved && !cl.returned && can('office', 'dev') ? `<div class="row"><button class="primary" id="btnApprove">אישור סגירה</button>
        <input id="revNote" placeholder="סיבת החזרה (לא חובה)" style="flex:1"><button class="ghost" id="btnReturn">החזרה לטיפול</button></div>` : ''}</div>`;
  }
  const actions = [];
  if (canEdit) actions.push('<button class="ghost" id="btnEdit">עריכה</button>');
  if (canEdit && (!cl || cl.returned) && c.status !== 'טופל') actions.push('<button class="primary" id="btnClose">סגירת קריאה</button>');
  actions.push('<button class="warn" id="btnWa">שליחה בוואטסאפ</button>');
  actions.push('<button class="ghost" id="btnPrint">🖨️ הדפסה / PDF</button>');
  actions.push('<button class="ghost" id="btnMail">✉️ שליחה במייל</button>');
  actions.push('<button class="ghost" id="btnBack">חזרה לרשימה</button>');
  html += `<div class="row" style="margin-top:14px">${actions.join('')}</div><div id="closeForm"></div>`;
  $('#v-call').innerHTML = html;

  $('#btnBack').onclick = () => show('list');
  $('#btnPrint').onclick = () => printCalls([c]);
  $('#btnMail').onclick = () => mailCalls([c]);
  $('#btnWa').onclick = () => {
    const t = [`*קריאת שירות #${c.num} – א. הלפרן*`, `📍 ${c.site}${c.site_num ? ' · אתר מס\' ' + c.site_num : ''}${c.region ? ' (' + c.region + ')' : ''}`, `🏢 ${c.company || '—'}`, `📅 ${fmt(c.date)}${c.sched ? ' · מתוכנן ' + fmt(c.sched) : ''}`,
      `📝 ${c.description || ''}`, c.treat ? `🔧 טיפול: ${c.treat}` : '', `סטטוס: ${pending(c) ? 'ממתינה לאישור סגירה' : c.status}`, '', `לפרטים: ${location.origin + location.pathname}`].filter(Boolean).join('\n');
    window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank');
  };
  $('#btnEdit') && ($('#btnEdit').onclick = () => { editing = c; fillForm(c); show('new'); });
  $('#btnClose') && ($('#btnClose').onclick = openCloseForm);
  $('#btnApprove') && ($('#btnApprove').onclick = () => saveCall(c.id, { status: 'טופל', close: { ...cl, approved: true, approvedBy: profile.full_name, approvedAt: today() } }, 'הסגירה אושרה'));
  $('#btnReturn') && ($('#btnReturn').onclick = () => saveCall(c.id, { status: 'בעבודה', close: { ...cl, returned: true, rev: $('#revNote').value.trim() } }, 'הקריאה הוחזרה לטיפול'));
}

function openCloseForm(){
  $('#closeForm').innerHTML = `<div class="box"><b>סגירת קריאה</b>
    <label>מה בוצע<textarea id="cDesc" rows="3"></textarea></label>
    <label>תוצאה<select id="cRes"><option>טופל במלואו</option><option>טופל חלקית</option><option>לא ניתן לטפל</option></select></label>
    <label>נמסר ל (שם ותפקיד)<input id="cHand"></label>
    <label>תמונות אחרי הטיפול<input id="cPhotos" type="file" accept="image/*" multiple capture="environment"></label>
    <button class="primary" id="cSave">שליחה לאישור</button></div>`;
  $('#cSave').onclick = async () => {
    const desc = $('#cDesc').value.trim(); if (!desc) { toast('צריך לכתוב מה בוצע'); return; }
    $('#cSave').disabled = true;
    const photos = await uploadPhotos($('#cPhotos').files, current.id + '/close');
    const close = { by: profile.full_name, date: today(), desc, res: $('#cRes').value, hand: $('#cHand').value.trim(), photos, approved: false, returned: false, rev: '' };
    await saveCall(current.id, { close }, 'הסגירה נשלחה לאישור');
  };
}

async function saveCall(id, patch, msg){
  const { error } = await sb.from('calls').update(patch).eq('id', id);
  if (error) { toast('השמירה נכשלה: ' + error.message); return; }
  toast(msg); await loadCalls();
}

// התראה במייל לעוז ולבק אופיס על קריאה שנפתחה באפליקציה (דרך טופס התראות ב-Jotform)
function notifyNew(c){
  const f = new FormData();
  [['q1_callNum', c.num], ['q2_site', c.site], ['q3_siteNum', c.site_num], ['q4_company', c.company], ['q5_region', c.region],
   ['q6_openedBy', profile?.full_name], ['q7_desc', c.description], ['q8_link', location.origin + location.pathname]]
    .forEach(([k, v]) => f.append(k, v ?? ''));
  fetch('https://submit.jotform.com/submit/263392380101449/', { method: 'POST', body: f, mode: 'no-cors' }).catch(() => {});
}

// ---------- אתרים פתוחים / סגורים ----------
let sites = [], pickedSite = null, suggIdx = -1;
async function loadSites(){
  const all = []; let from = 0;
  while (true) {
    const { data, error } = await sb.from('sites').select('site_num,company,site_name,address,pm,contact,phone,final_bill').eq('active', true).range(from, from + 999);
    if (error || !data?.length) break;
    all.push(...data); if (data.length < 1000) break; from += 1000;
  }
  sites = all;
}
const norm = v => String(v ?? '').toLowerCase().replace(/[\u0591-\u05C7"'׳״.\-]/g, '').trim();
function siteMatches(q){
  q = norm(q); if (!q) return [];
  const starts = [], contains = [];
  for (const x of sites) {
    const fields = [x.company, x.site_name, x.site_num, x.address].map(norm);
    if (fields.some(f => f.startsWith(q) || f.split(/\s+/).some(w => w.startsWith(q)))) starts.push(x);
    else if (fields.some(f => f.includes(q))) contains.push(x);
    if (starts.length >= 15) break;
  }
  return [...starts, ...contains].slice(0, 15);
}
function isOpenSite(){ return $('#callForm').querySelector('[name=site_open]:checked')?.value === '1'; }
function applySiteMode(){
  const open = isOpenSite(), f = $('#callForm');
  $('#sitePick').hidden = !open;
  ['company', 'site', 'site_num'].forEach(k => { f[k].readOnly = open; });
  if (open && !sites.length) $('#siteChosen').textContent = 'רשימת האתרים הפתוחים עדיין ריקה – אפשר לבחור "אתר סגור" ולמלא ידנית.';
  else if (!pickedSite) $('#siteChosen').textContent = '';
}
function pickSite(x){
  pickedSite = x; const f = $('#callForm');
  f.company.value = x.company || ''; f.site.value = x.site_name || x.address || ''; f.site_num.value = x.site_num || '';
  if (x.pm && !f.rmgr.value) f.rmgr.value = x.pm;
  $('#siteSearch').value = [x.company, x.site_name].filter(Boolean).join(' – ');
  $('#siteChosen').textContent = `נבחר: ${x.company || ''} · ${x.site_name || ''} · אתר ${x.site_num}` + (x.pm ? ` · מנה"פ ${x.pm}` : '') + (x.contact ? ` · איש קשר באתר: ${x.contact}${x.phone ? ' ' + x.phone : ''}` : '');
  $('#siteSugg').hidden = true;
}
function renderSugg(){
  const list = siteMatches($('#siteSearch').value), box = $('#siteSugg');
  suggIdx = -1;
  if (!list.length) { box.hidden = !$('#siteSearch').value; box.innerHTML = '<p class="hint" style="padding:10px">לא נמצא אתר. אם הוא לא ברשימה – לבחור "אתר סגור".</p>'; return; }
  box.innerHTML = list.map((x, i) => `<button type="button" data-i="${i}"><b>${esc(x.company || '—')}</b> · ${esc(x.site_name || '')}<small>אתר ${esc(x.site_num)}${x.pm ? ' · מנה"פ ' + esc(x.pm) : ''}${x.final_bill ? ' · חשבון סופי' : ''}</small></button>`).join('');
  box.hidden = false;
  box.querySelectorAll('button').forEach(b => b.onmousedown = e => { e.preventDefault(); pickSite(list[+b.dataset.i]); });
  box._list = list;
}
$('#siteSearch').oninput = () => { pickedSite = null; $('#siteChosen').textContent = ''; renderSugg(); };
$('#siteSearch').onkeydown = e => {
  const box = $('#siteSugg'), btns = [...box.querySelectorAll('button')];
  if (!btns.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); suggIdx = (suggIdx + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length; btns.forEach((b, i) => b.classList.toggle('on', i === suggIdx)); btns[suggIdx].scrollIntoView({ block: 'nearest' }); }
  if (e.key === 'Enter') { e.preventDefault(); pickSite(box._list[Math.max(0, suggIdx)]); }
};
$('#siteSearch').onblur = () => setTimeout(() => $('#siteSugg').hidden = true, 150);
$$('#callForm [name=site_open]').forEach(r => r.onchange = () => { pickedSite = null; $('#siteSearch').value = ''; applySiteMode(); });

// ---------- טופס פתיחה / עריכה ----------
function resetForm(){
  const f = $('#callForm'); f.reset(); f.date.value = today();
  pickedSite = null; $('#siteSearch').value = ''; $('#siteChosen').textContent = '';
  f.querySelector(`[name=site_open][value="${sites.length ? 1 : 0}"]`).checked = true; applySiteMode();
  f.handler.value = profile?.full_name || '';
  $('#formTitle').textContent = 'קריאה חדשה';
}
function fillForm(c){
  const f = $('#callForm');
  ['date', 'company', 'site', 'site_num', 'region', 'reporter', 'handler', 'rmgr', 'charge', 'status', 'sched', 'exec', 'description', 'source', 'treat']
    .forEach(k => { if (f[k]) f[k].value = c[k] ?? ''; });
  const open = c.site_open ?? sites.some(x => x.site_num === c.site_num);
  f.querySelector(`[name=site_open][value="${open ? 1 : 0}"]`).checked = true;
  pickedSite = open ? (sites.find(x => x.site_num === c.site_num) || { site_num: c.site_num, company: c.company, site_name: c.site }) : null;
  applySiteMode();
  $('#siteSearch').value = open ? [c.company, c.site].filter(Boolean).join(' – ') : '';
  $('#siteChosen').textContent = open && c.site_num ? `נבחר: ${c.company || ''} · ${c.site || ''} · אתר ${c.site_num}` : '';
  $('#formTitle').textContent = `עריכת קריאה #${c.num}`;
}
$('#btnCancelForm').onclick = () => { const back = editing; editing = null; back ? (show('call'), renderCall()) : show('list'); };
$('#callForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('[type=submit]'); btn.disabled = true;
  const rec = Object.fromEntries(new FormData(f));
  rec.site_open = rec.site_open === '1';
  if (rec.site_open && !pickedSite) { toast('בחרו אתר מהרשימה, או סמנו "אתר סגור"'); btn.disabled = false; $('#siteSearch').focus(); return; }
  ['sched', 'date'].forEach(k => { if (!rec[k]) rec[k] = null; });
  try {
    if (editing) {
      const add = await uploadPhotos($('#newPhotos').files, editing.id);
      rec.photos = [...(editing.photos || []), ...add];
      const { error } = await sb.from('calls').update(rec).eq('id', editing.id);
      if (error) throw error;
      current = { ...editing, ...rec }; editing = null; toast('הקריאה עודכנה'); await loadCalls(); show('call'); renderCall();
    } else {
      rec.filled_by = profile.full_name;
      const { data, error } = await sb.from('calls').insert(rec).select().single();
      if (error) throw error;
      const photos = await uploadPhotos($('#newPhotos').files, data.id);
      if (photos.length) await sb.from('calls').update({ photos }).eq('id', data.id);
      notifyNew(data);
      toast(`קריאה #${data.num} נפתחה`); await loadCalls(); show('list');
    }
  } catch (err) { toast('השמירה נכשלה: ' + err.message); }
  finally { btn.disabled = false; }
};

// ---------- דוחות ----------
function inRange(c){ const a = $('#rFrom').value, b = $('#rTo').value; return (!a || c.date >= a) && (!b || c.date <= b); }
function renderReport(){
  const rows = calls.filter(inRange);
  const group = key => Object.entries(rows.reduce((m, c) => (m[c[key] || '—'] = (m[c[key] || '—'] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]);
  const table = (title, key) => `<h3>${title}</h3><table><tr><th>${title}</th><th>קריאות</th></tr>${group(key).map(([k, n]) => `<tr><td>${esc(k)}</td><td>${n}</td></tr>`).join('')}</table>`;
  $('#reportBody').innerHTML = `<p>סה"כ <b>${rows.length}</b> קריאות בטווח.</p>` + table('סטטוס', 'status') + table('אזור', 'region') + table('חברה', 'company') + table('מטפל', 'handler');
}
['#rFrom', '#rTo'].forEach(s => $(s).onchange = renderReport);
$('#btnExport').onclick = () => {
  const cols = [['num', 'מספר'], ['date', 'תאריך'], ['company', 'חברה'], ['site', 'אתר'], ['site_num', "מס' אתר"], ['region', 'אזור'], ['reporter', 'מדווח'], ['handler', 'מטפל'], ['rmgr', 'מנהל אזור'],
    ['status', 'סטטוס'], ['charge', 'חיוב'], ['sched', 'מתוכנן'], ['exec', 'מבצע'], ['description', 'תיאור'], ['source', 'מקור'], ['treat', 'טיפול']];
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = [cols.map(c => q(c[1])).concat([q('תאריך סגירה'), q('תיאור סגירה'), q('אושר')]).join(',')];
  calls.filter(inRange).forEach(c => lines.push(cols.map(k => q(c[k[0]])).concat([q(c.close?.date), q(c.close?.desc), q(c.close?.approved ? 'כן' : '')]).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `קריאות-שירות-${today()}.csv`; a.click();
};

// ---------- משתמשים ----------
async function renderUsers(){
  let { data, error } = await sb.from('profiles').select('*').order('created_at');
  if (data) data = [...data.filter(u => u.role === 'pending'), ...data.filter(u => u.role !== 'pending')];
  if (error) { $('#usersBody').textContent = 'לא הצלחתי לטעון'; return; }
  $('#usersBody').innerHTML = `<table><tr><th>שם</th><th>תפקיד</th></tr>${data.map(u => `<tr><td>${esc(u.full_name)}</td><td>
    <select data-uid="${u.id}" ${u.id === me.id ? 'disabled' : ''}>${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td></tr>`).join('')}</table>`;
  $$('#usersBody select').forEach(s => s.onchange = async () => {
    const { error } = await sb.from('profiles').update({ role: s.value }).eq('id', s.dataset.uid);
    toast(error ? 'העדכון נכשל' : 'התפקיד עודכן');
  });
}

// ---------- הפעלה ----------
(async () => {
  const { data } = await sb.auth.getSession();
  if (recovering) { $$('main > section').forEach(s => s.hidden = s.id !== 'v-reset'); return; }
  if (data.session) start(data.session.user); else show('login');
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
