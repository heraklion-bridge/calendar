/* Ρυθμίσεις Firebase του project «omh-calendar» (δημόσιες – δεν είναι μυστικά· η ασφάλεια ορίζεται από τους κανόνες Firestore).
 * Οδηγίες: ADMIN-SETUP.md.
 *
 * Αν γίνει null: η δημόσια σελίδα διαβάζει το calendar.json όπως πάντα, και η σελίδα διαχείρισης (/admin)
 * δουλεύει μόνο τοπικά στον browser, χωρίς σύνδεση και χωρίς συγχρονισμό.
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyDNF9uGGTxfaxnmXs4Npa2utXXRBW4b4sM",
  authDomain: "omh-calendar.firebaseapp.com",
  projectId: "omh-calendar",
  storageBucket: "omh-calendar.firebasestorage.app",
  messagingSenderId: "200381634703",
  appId: "1:200381634703:web:e7c04a145f9b541cce38fa"
};
