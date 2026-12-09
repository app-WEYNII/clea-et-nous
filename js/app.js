// Clea & Nous — démarrage de l'application.
// Phase 0 : uniquement l'enregistrement du service worker.
// (Routage, rôle et paramètre ?action= viendront dans les phases suivantes.)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
      console.error("Échec de l'enregistrement du service worker", err);
    });
  });
}
