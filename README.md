# calendar
Ημερολόγιο Ομίλου Μπριτζ Ηρακλείου — https://calendar.heraklion-bridge.gr

- `index.html` – δημόσια σελίδα. Διαβάζει το πρόγραμμα από το Firestore (`lessons/public`) και, αν δεν υπάρχει, από το `calendar.json`.
- `admin/index.html` (διεύθυνση `/admin`) + `admin-sync.js` – εφαρμογή διαχείρισης (noindex) με σύνδεση Google. Δείτε `ADMIN-SETUP.md`.
- `firebase-config.js` – δημόσιες ρυθμίσεις Firebase (`null` = λειτουργία χωρίς Firebase). `omh-feed.js` – ανάγνωση του δημοσιευμένου προγράμματος.
- `firestore.rules` – κανόνες ασφαλείας για επικόλληση στο Firebase Console.
- `calendar.json` – δίχτυ ασφαλείας (το τελευταίο πρόγραμμα που ανέβηκε χειροκίνητα).

**Μην ανεβάζετε ποτέ στο GitHub το ιδιωτικό backup (`OMH_PRIVATE_BACKUP_*.json`): έχει ιδιωτικές σημειώσεις.**
