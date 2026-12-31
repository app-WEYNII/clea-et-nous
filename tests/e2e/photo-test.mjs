// Photo de TEST de la fiche du bébé : un petit renard dessiné, jamais une vraie photo. Trois anneaux
// centrés : un cadrage décalé ou déformé se voit, et se mesure.
import assert from 'node:assert/strict';
import { restWrite, TEST_HOUSEHOLD } from './helpers.mjs';
import { SUPABASE_URL, SUPABASE_KEY } from '../../config.js';

/** JPEG carré dessiné dans le navigateur. teinte : couleur du fond, pour distinguer deux photos. */
export async function drawTestPhoto(browser, teinte = '#7FB7BE', side = 512) {
  const page = await browser.newPage();
  const base64 = await page.evaluate(([color, n]) => {
    const c = Object.assign(document.createElement('canvas'), { width: n, height: n });
    const g = c.getContext('2d');
    g.scale(n / 512, n / 512);
    const disc = (x, y, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    const tri = (pts, fill) => { g.fillStyle = fill; g.beginPath(); pts.forEach(([x, y]) => g.lineTo(x, y)); g.fill(); };
    g.fillStyle = color; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 6;
    for (const r of [250, 215, 180]) { g.beginPath(); g.arc(256, 256, r, 0, 7); g.stroke(); }
    tri([[130, 90], [120, 250], [240, 170]], '#D9763A'); tri([[382, 90], [392, 250], [272, 170]], '#D9763A');
    disc(256, 270, 145, '#E58B4C');
    tri([[125, 290], [256, 420], [387, 290], [256, 330]], '#FFF3E6');
    disc(200, 250, 15, '#3B2A20'); disc(312, 250, 15, '#3B2A20'); disc(256, 335, 18, '#3B2A20');
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }, [teinte, side]);
  await page.close();
  return Buffer.from(base64, 'base64');
}

/** Pose une photo sur la fiche de test (fichier, puis chemin et date, comme l'app). null : plus de photo. */
export async function setTestPhoto(session, babyId, jpeg) {
  const path = `${TEST_HOUSEHOLD}/${babyId}.jpg`;
  if (jpeg) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/avatars/${path}`, {
      method: 'POST', body: jpeg,
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'cache-control': 'max-age=0' },
    });
    assert.ok(res.ok, `photo de test : ${res.status} ${await res.text()}`);
  }
  await restWrite(session, 'PATCH', `babies?id=eq.${babyId}`, jpeg
    ? { photo_path: path, photo_updated_at: new Date().toISOString() }
    : { photo_path: null, photo_updated_at: null });
}
