// Clea & Nous — export JSON (V2, bloc C), pour les parents (Réglages).
// Contenu : calc.js › buildExport (sans saisies supprimées, réactions ni photo ; avec notes,
// commentaires et réponses ; noms affichés, jamais d'e-mail). Lu dans la base locale, après
// un coup d'œil au serveur (3 s au plus) : l'export marche aussi hors ligne.
// Envoi : feuille de partage du téléphone si elle accepte ce fichier (navigator.canShare),
// sinon téléchargement (<a download>).

import * as sync from '../sync.js';
import * as store from '../store.js';
import { buildExport, exportFileName } from '../calc.js';

/**
 * Prépare et envoie l'export.
 * @returns {Promise<{ how: 'partage'|'telechargement'|'annule', name: string, count: number }>}
 */
export async function exportData(ctx) {
  if (navigator.onLine) await Promise.race([sync.pullDelta(), new Promise((r) => { setTimeout(r, 3000); })]);
  const nowMs = Date.now();
  const data = buildExport({
    household: ctx.household,
    members: ctx.members || [],
    babies: ctx.babies || [],
    reminders: ctx.reminders || [],
    events: await store.listEvents(ctx.householdId),
    nowMs,
  });
  const name = exportFileName(nowMs);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const result = { name, count: data.saisies.length };

  // Feuille de partage (iPhone : Fichiers, Mail, AirDrop…). Chrome Android refuse souvent le
  // JSON : canShare le dit, et on télécharge.
  const file = typeof File === 'function' ? new File([blob], name, { type: 'application/json' }) : null;
  if (file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return { ...result, how: 'partage' };
    } catch (err) {
      if (err?.name === 'AbortError') return { ...result, how: 'annule' };
      // autre refus : on retombe sur le téléchargement
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { ...result, how: 'telechargement' };
}
