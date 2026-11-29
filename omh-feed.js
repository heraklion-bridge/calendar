/* Διαβάζει το δημοσιευμένο πρόγραμμα από το Firestore (έγγραφο lessons/public) με απλό fetch, χωρίς το SDK.
 * Επιστρέφει το «δημόσιο αρχείο» ή null. Ο καλών κάνει μόνος του τον αυστηρό έλεγχο μορφής.
 * Αν το Firestore δεν απαντά, η δημόσια σελίδα δείχνει το τελευταίο πρόγραμμα που φόρτωσε επιτυχώς ο ίδιος browser
 * (strict = true: χωρίς αυτό το εφεδρικό, για επαλήθευση δημοσίευσης στη σελίδα διαχείρισης).
 * ΠΡΟΣΟΧΗ: μην προσθέσετε επιπλέον παραμέτρους στη διεύθυνση· το Google API απορρίπτει τις άγνωστες (HTTP 400). */
window.OMH_PUBLIC_FETCH = function (timeoutMs, strict) {
  var KEY = 'omh-public-last-v1';
  var c = window.FIREBASE_CONFIG;
  if (!c || !c.projectId || !c.apiKey || typeof fetch !== 'function') return Promise.resolve(null);
  var url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(c.projectId) +
    '/databases/(default)/documents/lessons/public?key=' + encodeURIComponent(c.apiKey);
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 6000) : null;
  return fetch(url, ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (doc) {
    var f = doc && doc.fields && doc.fields.json;
    var p = f && typeof f.stringValue === 'string' ? JSON.parse(f.stringValue) : null;
    if (p && !strict) { try { localStorage.setItem(KEY, f.stringValue); } catch (e) { /* τίποτα */ } }
    return p;
  }).catch(function () { return null; }).then(function (res) {
    if (timer) clearTimeout(timer);
    if (res || strict) return res;
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  });
};
