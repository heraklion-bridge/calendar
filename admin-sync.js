/* Σύνδεση της εφαρμογής διαχείρισης (admin.html) με το Firebase: είσοδος με Google, ηλεκτρονική αποθήκευση του
 * ιδιωτικού πρόχειρου, δημοσίευση και ιστορικό. Η ίδια η εφαρμογή δεν αλλάζει: συνεχίζει να γράφει στο localStorage
 * και αυτό το αρχείο «καθρεφτίζει» τις αλλαγές στο Firestore.
 *
 * Έγγραφα Firestore:
 *   lessons/private   ιδιωτικό πρόχειρο { json, rev, updatedAt, updatedBy }  – μόνο διαχειριστές
 *   lessons/public    δημοσιευμένο πρόγραμμα { json, cutoff, updatedAt, updatedBy } – διαβάζουν όλοι
 *   lessons_history/* αντίγραφο κάθε δημοσίευσης (για επαναφορά)
 * Η εφαρμογή ξεκινά (window.OMH_READY) μόνο αφού συνδεθεί διαχειριστής και φορτωθούν τα δεδομένα. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import { getFirestore, doc, getDoc, getDocs, setDoc, deleteDoc, collection, runTransaction, writeBatch, serverTimestamp, query, orderBy, limit }
  from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
const KEY = 'omh-calendar-v10-8';
const K = { data: KEY, candidate: KEY + '-publication-candidate', approved: KEY + '-approved-test', cutoff: KEY + '-cutoff' };
const DIRTY = KEY + '-sync-dirty';
const WATCH = new Set(Object.values(K));
const MAX_JSON = 900000;
const rawGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const origSet = Storage.prototype.setItem;
const rawSet = (k, v) => origSet.call(localStorage, k, v);   // γράφει χωρίς να ενεργοποιεί τον «καθρέφτη» παρακάτω
const cfg = window.FIREBASE_CONFIG;

function h(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
function btn(label, cls, fn) { const b = h('button', 'btn ' + (cls || ''), label); b.type = 'button'; b.onclick = fn; return b; }

/* ---------- οθόνη εισόδου / μηνυμάτων ---------- */
const gateEl = $('omhGate'), card = $('omhCard');
function gate(title, lines, buttons, closable) {
  card.textContent = '';
  card.appendChild(h('h2', '', title));
  (lines || []).forEach((l) => card.appendChild(typeof l === 'string' ? h('p', '', l) : l));
  const row = h('div', 'row'); (buttons || []).forEach((b) => row.appendChild(b)); card.appendChild(row);
  if (closable) row.appendChild(btn('Κλείσιμο', '', () => { gateEl.hidden = true; }));
  gateEl.hidden = false;
}
const closeGate = () => { gateEl.hidden = true; };

/* ---------- γραμμή κατάστασης ---------- */
let state = 'clean';   // clean | pending | saving | error | conflict | toobig
let errText = '';
let baseRev = 0, lastJson = null, me = null, role = null, firstRun = false;
const isDirty = () => rawGet(DIRTY) === '1';
function setStatus() {
  const t = $('syncText'); if (!t) return;
  let msg, cls = 'ok';
  if (state === 'saving') { msg = 'Αποθήκευση…'; cls = 'busy'; }
  else if (state === 'pending') { msg = 'Αλλαγές σε αναμονή αποθήκευσης…'; cls = 'busy'; }
  else if (state === 'error') { msg = '⚠ Δεν αποθηκεύτηκε online (νέα προσπάθεια σε λίγο)' + (errText ? ': ' + errText : ''); cls = 'bad'; }
  else if (state === 'toobig') { msg = '⛔ Το πρόγραμμα είναι πολύ μεγάλο για αποθήκευση. Κάντε εκκαθάριση παλιών ετών.'; cls = 'bad'; }
  else if (state === 'conflict') { msg = '⛔ Κάποιος άλλος αποθήκευσε νεότερη έκδοση'; cls = 'bad'; }
  else if (firstRun && (rawGet(K.data) || '[]').length <= 2) { msg = 'Η ηλεκτρονική βάση είναι κενή. Πατήστε Διαχείριση → «↑ Εισαγωγή ιδιωτικού backup».'; cls = 'busy'; }
  else { msg = '✓ Όλες οι αλλαγές αποθηκεύτηκαν online'; }
  t.textContent = msg; t.className = 'syncText ' + cls;
}

/* ---------- αποθήκευση ιδιωτικού πρόχειρου ---------- */
const bundle = () => JSON.stringify({ v: 1, data: rawGet(K.data), candidate: rawGet(K.candidate), approved: rawGet(K.approved), cutoff: rawGet(K.cutoff) });
let db, auth, PRIV, saveTimer = null, retryTimer = null, chain = Promise.resolve();

function schedule(ms) { clearTimeout(saveTimer); saveTimer = setTimeout(() => { flush().catch(() => {}); }, ms); }
function onLocalChange() {
  if (state === 'conflict') return;
  rawSet(DIRTY, '1'); state = 'pending'; setStatus(); schedule(1500);
}
async function doSave() {
  if (state === 'conflict') throw Object.assign(new Error('conflict'), { code: 'conflict' });
  const json = bundle();
  if (json === lastJson) { rawSet(DIRTY, '0'); state = 'clean'; setStatus(); return; }
  if (json.length > MAX_JSON) { state = 'toobig'; setStatus(); throw new Error('Πολύ μεγάλο πρόγραμμα'); }
  state = 'saving'; setStatus();
  try {
    await runTransaction(db, async (tx) => {
      const s = await tx.get(PRIV), cur = s.exists() ? (s.data().rev || 0) : 0;
      if (cur !== baseRev) throw Object.assign(new Error('conflict'), { code: 'conflict' });
      tx.set(PRIV, { json, rev: cur + 1, updatedAt: serverTimestamp(), updatedBy: me });
    });
    baseRev += 1; lastJson = json; firstRun = false; errText = '';
    if (bundle() === json) { rawSet(DIRTY, '0'); state = 'clean'; } else { state = 'pending'; schedule(500); }
    setStatus();
  } catch (e) {
    if (e.code === 'conflict') { state = 'conflict'; setStatus(); showConflict(); }
    else { state = 'error'; errText = e.code === 'permission-denied' ? 'δεν έχετε δικαίωμα' : (e.code || e.message); setStatus(); clearTimeout(retryTimer); retryTimer = setTimeout(() => { flush().catch(() => {}); }, 10000); }
    throw e;
  }
}
const flush = () => { clearTimeout(saveTimer); chain = chain.then(doSave, doSave); return chain; };

function showConflict() {
  gate('Κάποιος άλλος αποθήκευσε νεότερη έκδοση', [
    'Για να μη χαθεί η δουλειά του άλλου διαχειριστή, οι αλλαγές που κάνατε εδώ δεν θα αποθηκευτούν.',
    'Κατεβάστε αντίγραφο των δικών σας αλλαγών (αν τις χρειάζεστε), και μετά φορτώστε την τρέχουσα έκδοση.'
  ], [
    btn('↓ Λήψη αντιγράφου των αλλαγών μου', '', () => { const e = $('export'); if (e) e.click(); }),
    btn('Φόρτωση τρέχουσας έκδοσης', 'primary', () => { rawSet(DIRTY, '0'); location.reload(); })
  ]);
}

/* ---------- σύνδεση ---------- */
async function detectRole() {
  try { await getDocs(query(collection(db, 'editors'), limit(1))); return 'owner'; } catch (e) { /* όχι ιδιοκτήτης */ }
  try { if ((await getDoc(doc(db, 'editors', me))).exists()) return 'editor'; } catch (e) { /* όχι διαχειριστής */ }
  return null;
}
function applyBundle(b) {
  [['data', K.data], ['candidate', K.candidate], ['approved', K.approved], ['cutoff', K.cutoff]].forEach(([f, k]) => {
    if (typeof b[f] === 'string') rawSet(k, b[f]); else { try { localStorage.removeItem(k); } catch (e) { /* τίποτα */ } }
  });
}
async function loadPrivate() {
  const snap = await getDoc(PRIV);
  if (!snap.exists()) {                       // πρώτη χρήση: κενή βάση
    baseRev = 0; lastJson = null; firstRun = true;
    if (rawGet(K.data) && rawGet(K.data) !== '[]') rawSet(DIRTY, '1');   // τοπικά δεδομένα προς ανέβασμα
    return;
  }
  const d = snap.data(); baseRev = d.rev || 0;
  const b = JSON.parse(d.json);
  const local = rawGet(K.data);
  if (isDirty() && local && local !== b.data &&
      confirm('Σε αυτή τη συσκευή υπάρχουν αλλαγές που δεν αποθηκεύτηκαν online.\n\nOK = κράτα τις αλλαγές αυτής της συσκευής (θα αντικαταστήσουν την online έκδοση)\nΆκυρο = φόρτωσε την online έκδοση (οι τοπικές αλλαγές χάνονται)')) {
    lastJson = d.json; return;               // μένουν τα τοπικά· θα αποθηκευτούν στο επόμενο flush
  }
  applyBundle(b); lastJson = bundle(); rawSet(DIRTY, '0');
}

function install() {
  Storage.prototype.setItem = function (k, v) { origSet.call(this, k, v); if (this === localStorage && WATCH.has(k)) onLocalChange(); };
  window.addEventListener('beforeunload', (e) => { if (isDirty() && state !== 'clean') { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && isDirty()) flush().catch(() => {}); });
  if (isDirty()) { state = 'pending'; schedule(500); }
}

async function signOutNow() {
  if (isDirty() && state !== 'clean') { try { await flush(); } catch (e) { if (!confirm('Οι τελευταίες αλλαγές δεν αποθηκεύτηκαν online και θα χαθούν. Να γίνει αποσύνδεση;')) return; } }
  Object.values(K).forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* τίποτα */ } });
  try { localStorage.removeItem(DIRTY); } catch (e) { /* τίποτα */ }
  await signOut(auth); location.reload();
}

/* ---------- δημοσίευση & ιστορικό ---------- */
async function publish(snapshot) {
  if (!me) throw new Error('Δεν έχετε συνδεθεί');
  await flush();                                // πρώτα αποθηκεύεται το πρόχειρο (αποτυγχάνει αν υπάρχει σύγκρουση)
  const json = JSON.stringify(snapshot);
  const hist = JSON.stringify({ v: 1, data: rawGet(K.data) || '[]', cutoff: rawGet(K.cutoff) });
  if (json.length > MAX_JSON || hist.length > MAX_JSON) throw new Error('Πολύ μεγάλο αρχείο προς δημοσίευση');
  const batch = writeBatch(db);
  batch.set(doc(db, 'lessons', 'public'), { json, cutoff: String(snapshot.cutoff), updatedAt: serverTimestamp(), updatedBy: me });
  batch.set(doc(collection(db, 'lessons_history')), { json: hist, snapshot: json, cutoff: String(snapshot.cutoff), publishedAt: serverTimestamp(), publishedBy: me });
  await batch.commit();
}
async function showHistory() {
  gate('Ιστορικό δημοσιεύσεων', ['Φόρτωση…'], [], true);
  try {
    const snap = await getDocs(query(collection(db, 'lessons_history'), orderBy('publishedAt', 'desc'), limit(10)));
    const ul = h('ul', 'omh-hist');
    if (snap.empty) ul.appendChild(h('li', '', 'Δεν υπάρχουν ακόμη δημοσιεύσεις.'));
    snap.forEach((s) => {
      const d = s.data(), li = h('li');
      let n = '?'; try { n = JSON.parse(d.snapshot).events.length; } catch (e) { /* τίποτα */ }
      const when = d.publishedAt && d.publishedAt.toDate ? d.publishedAt.toDate().toLocaleString('el-GR') : '—';
      li.appendChild(h('span', '', when + ' · ' + (d.publishedBy || '—') + ' · ' + n + ' γεγονότα · έως ' + (d.cutoff || '—')));
      li.appendChild(btn('Επαναφορά πρόχειρου', 'small', async () => {
        if (!confirm('Το τρέχον πρόχειρο θα αντικατασταθεί από το πρόχειρο εκείνης της δημοσίευσης. (Δεν αλλάζει το δημόσιο πρόγραμμα μέχρι να ξαναδημοσιεύσετε.) Συνέχεια;')) return;
        try {
          const b = JSON.parse(d.json);
          rawSet(K.data, b.data); if (b.cutoff) rawSet(K.cutoff, b.cutoff);
          await flush(); location.reload();
        } catch (e) { alert('Η επαναφορά απέτυχε: ' + (e.code || e.message)); }
      }));
      ul.appendChild(li);
    });
    gate('Ιστορικό δημοσιεύσεων', [h('p', 'tiny', 'Οι τελευταίες 10 δημοσιεύσεις. Η επαναφορά φορτώνει το πρόχειρο εκείνης της στιγμής· δεν αλλάζει το δημόσιο πρόγραμμα.'), ul], [], true);
  } catch (e) { gate('Ιστορικό δημοσιεύσεων', ['Δεν ήταν δυνατή η φόρτωση: ' + (e.code || e.message)], [], true); }
}

/* ---------- διαχειριστές (μόνο ιδιοκτήτες) ---------- */
async function showEditors() {
  gate('Διαχειριστές', ['Φόρτωση…'], [], true);
  const draw = async (note) => {
    const ul = h('ul', 'omh-hist');
    try {
      const snap = await getDocs(collection(db, 'editors'));
      if (snap.empty) ul.appendChild(h('li', '', 'Κανένας ακόμη (εκτός από τους ιδιοκτήτες).'));
      snap.forEach((s) => {
        const li = h('li'); li.appendChild(h('span', '', s.id));
        li.appendChild(btn('Αφαίρεση', 'small', async () => {
          if (!confirm('Να αφαιρεθεί ο/η ' + s.id + ' από τους διαχειριστές;')) return;
          try { await deleteDoc(doc(db, 'editors', s.id)); draw(); } catch (e) { draw('Σφάλμα: ' + (e.code || e.message)); }
        }));
        ul.appendChild(li);
      });
    } catch (e) { ul.appendChild(h('li', '', 'Δεν ήταν δυνατή η φόρτωση: ' + (e.code || e.message))); }
    const input = h('input', 'field'); input.type = 'email'; input.placeholder = 'email@gmail.com'; input.setAttribute('aria-label', 'Email νέου διαχειριστή');
    input.style.cssText = 'flex:1;min-width:200px;padding:9px 12px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--ink)';
    const add = btn('Προσθήκη', 'primary', async () => {
      const email = input.value.trim().toLowerCase();
      if (!/^[^\s@\/]+@[^\s@\/]+\.[^\s@\/]+$/.test(email)) { draw('Μη έγκυρο email.'); return; }
      try { await setDoc(doc(db, 'editors', email), { addedBy: me, addedAt: serverTimestamp() }); draw('Προστέθηκε ο/η ' + email + '. Πρέπει να συνδεθεί με αυτόν τον λογαριασμό Google.'); }
      catch (e) { draw('Σφάλμα: ' + (e.code || e.message)); }
    });
    const form = h('div', 'row'); form.style.marginTop = '12px'; form.appendChild(input); form.appendChild(add);
    gate('Διαχειριστές', [h('p', 'tiny', 'Οι λογαριασμοί Google που μπορούν να αλλάζουν το ημερολόγιο. Οι «ιδιοκτήτες» ορίζονται μόνο στους κανόνες του Firebase.')].concat(note ? [h('p', '', note)] : [], [ul, form]), [], true);
  };
  draw();
}

/* ---------- εκκίνηση ---------- */
function ready() {
  $('syncUser').textContent = me || '';
  $('syncEditors').hidden = role !== 'owner'; $('syncEditors').onclick = showEditors;
  setStatus(); closeGate(); window.__omhResolve();
}

if (!cfg || !cfg.projectId) {
  /* Τοπική λειτουργία (δεν έχει ρυθμιστεί Firebase): όπως πριν, μόνο στον browser αυτής της συσκευής. */
  window.OMH = {
    publish: async () => { throw new Error('Δεν έχει ρυθμιστεί το Firebase (firebase-config.js)'); },
    fetchPublic: () => fetch('../calendar.json?check=' + Date.now(), { cache: 'no-store', credentials: 'omit' }).then((r) => { if (!r.ok) throw Error('HTTP ' + r.status); return r.json(); })
  };
  $('syncText').textContent = 'Τοπική λειτουργία χωρίς σύνδεση: τα στοιχεία αποθηκεύονται μόνο σε αυτόν τον browser. Δεν υπάρχει συγχρονισμός ούτε δημοσίευση online.';
  $('syncText').className = 'syncText busy'; $('syncHistory').hidden = true; $('syncOut').hidden = true; $('syncEditors').hidden = true;
  closeGate(); window.__omhResolve();
} else {
  window.OMH = {
    publish,
    fetchPublic: () => window.OMH_PUBLIC_FETCH().then((p) => { if (!p) throw new Error('Δεν βρέθηκε δημοσιευμένο πρόγραμμα online'); return p; })
  };
  const app = initializeApp(cfg);
  auth = getAuth(app); db = getFirestore(app); PRIV = doc(db, 'lessons', 'private');
  $('syncOut').onclick = signOutNow; $('syncHistory').onclick = showHistory;
  let started = false;
  const login = () => gate('Σύνδεση διαχειριστών', ['Συνδεθείτε με τον λογαριασμό Google που έχει δηλωθεί ως διαχειριστής του ημερολογίου.'], [
    btn('Σύνδεση με Google', 'primary', async () => {
      try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) {
        const c = e && e.code || '';
        if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return;
        const why = c === 'auth/unauthorized-domain' ? 'Αυτή η διεύθυνση δεν έχει εγκριθεί στο Firebase (Authentication → Settings → Authorized domains).'
          : c === 'auth/popup-blocked' ? 'Ο browser μπλόκαρε το παράθυρο σύνδεσης· επιτρέψτε τα αναδυόμενα παράθυρα και ξαναδοκιμάστε.' : 'Η σύνδεση δεν ολοκληρώθηκε (' + (c || e.message) + ').';
        gate('Σύνδεση διαχειριστών', [why], [btn('Ξανά', 'primary', login)]);
      }
    })
  ]);
  gate('Φόρτωση…', []);
  onAuthStateChanged(auth, async (user) => {
    if (started) { if (!user) location.reload(); return; }
    if (!user || !user.email || !user.emailVerified) { if (user) await signOut(auth); login(); return; }
    me = user.email.toLowerCase();
    gate('Φόρτωση…', []);
    role = await detectRole();
    if (!role) {
      gate('Δεν έχετε δικαίωμα πρόσβασης', ['Ο λογαριασμός ' + me + ' δεν είναι στη λίστα διαχειριστών. Ζητήστε από τον υπεύθυνο να τον προσθέσει, ή συνδεθείτε με άλλον λογαριασμό.'], [btn('Αποσύνδεση', 'primary', () => signOut(auth).then(() => location.reload()))]);
      return;
    }
    try { await loadPrivate(); } catch (e) {
      gate('Δεν ήταν δυνατή η φόρτωση', [String(e.code || e.message)], [btn('Ξανά', 'primary', () => location.reload())]);
      return;
    }
    started = true; install(); ready();
  });
}
