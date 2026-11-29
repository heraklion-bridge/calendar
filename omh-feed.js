/* Διαβάζει το δημοσιευμένο πρόγραμμα από το Firestore (έγγραφο lessons/public) με απλό fetch, χωρίς το SDK.
 * Επιστρέφει το «δημόσιο αρχείο» (το ίδιο περιεχόμενο με το calendar.json) ή null αν δεν υπάρχει / δεν απαντά.
 * Ο καλών κάνει μόνος του τον αυστηρό έλεγχο μορφής, όπως και για το calendar.json. */
window.OMH_PUBLIC_FETCH = function (timeoutMs) {
  var c = window.FIREBASE_CONFIG;
  if (!c || !c.projectId || !c.apiKey || typeof fetch !== 'function') return Promise.resolve(null);
  var url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(c.projectId) +
    '/databases/(default)/documents/lessons/public?key=' + encodeURIComponent(c.apiKey);   // ΟΧΙ επιπλέον παράμετροι: το Google API απορρίπτει άγνωστες (HTTP 400)
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 6000) : null;
  return fetch(url, ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (doc) {
    var f = doc && doc.fields && doc.fields.json;
    return f && typeof f.stringValue === 'string' ? JSON.parse(f.stringValue) : null;
  }).catch(function () { return null; }).then(function (res) { if (timer) clearTimeout(timer); return res; });
};
