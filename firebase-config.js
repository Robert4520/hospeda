// Configuración pública de la aplicación web Hospeda en Firebase.
// La seguridad de los datos se aplica mediante firestore.rules.
window.HOSPEDA_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCtVDsLmRqbmOkWLwRzkPhb2IGDkFeRSLA",
  authDomain: "hospeda-e421e.firebaseapp.com",
  projectId: "hospeda-e421e",
  storageBucket: "hospeda-e421e.firebasestorage.app",
  messagingSenderId: "38791978424",
  appId: "1:38791978424:web:7d154905fb54dd1991034d",
  measurementId: "G-Z3J3W8NE4V",
  messagingVapidKey: ""
};
window.hospedaFirebaseReady = import('./firebase-init.js').then(module => module.default);
