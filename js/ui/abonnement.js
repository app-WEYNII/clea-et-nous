// Clea & Nous — « S'abonner au calendrier de Cléa » (v36) : tous les RDV à venir dans l'agenda du
// téléphone, tenus à jour. Le lien lui-même est dans js/abonnement.js.
// Parents seulement, comme les notifications : la garde n'a pas l'entrée, et le serveur refuse son lien.
// - iPhone : un lien webcal:, l'app Calendrier propose de s'abonner ; juste à côté, copier le lien (https),
//   avec les étapes pour le coller dans Calendrier (assistance Apple, iOS 26) ;
// - Android : l'app Google Agenda ne sait pas s'abonner (aide de Google, déc. 2026) : copier le lien,
//   puis l'ajouter depuis un ordinateur.

import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { babyName } from './sommeil.js';
import { linkState, newLink, feedUrl, webcalUrl } from '../abonnement.js';

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = () => /Android/i.test(navigator.userAgent);

/** Un choix d'une feuille : icône, libellé, explication. Un bouton (run) ou un vrai lien (href). */
export function choice({ testid, iconName, label, hint, strong = false, run, href }) {
  return h(href ? 'a' : 'button', {
    ...(href ? { href } : { type: 'button', onclick: async () => { await run(); } }),
    class: `agenda-opt${strong ? ' agenda-opt-strong' : ''}`, 'data-testid': testid,
  },
  h('span', { class: 'agenda-ico' }, icon(iconName, 22)),
  h('span', { class: 'agenda-txt' }, h('span', { class: 'agenda-label' }, label), hint ? h('span', { class: 'agenda-hint' }, nb(hint)) : null));
}

export const subscriptionTitle = (ctx) => `S'abonner au calendrier de ${babyName(ctx)}`;

const dayFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long' });
/** Espaces insécables devant « : » et autour des guillemets : jamais seuls en début de ligne. */
const nb = (text) => text.replace(/ ([:»])/g, '\u00a0$1').replace(/« /g, '«\u00a0');
const note = (text) => h('p', { class: 'sheet-note' }, nb(text));
const steps = (title, ...list) => h('div', { class: 'abo-etapes', 'data-testid': 'abo-etapes' },
  h('p', { class: 'abo-etapes-titre' }, nb(title)), h('ol', {}, ...list.map((t) => h('li', {}, nb(t)))));
const notes = (...list) => h('ul', { class: 'abo-notes' }, ...list.map((t) => h('li', {}, nb(t))));

/** Ouvre la feuille d'abonnement ; crée le lien de ce compte s'il n'en a pas encore. */
export function openSubscription(ctx) {
  const sheet = openSheet({
    title: subscriptionTitle(ctx), subtitle: 'Tous les rendez-vous à venir, tenus à jour.', testid: 'sheet-abonnement',
  });
  const main = h('div', { class: 'agenda-opts' });
  const status = h('p', { class: 'form-status', role: 'status', 'data-testid': 'abo-statut' });
  const say = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };
  const button = (testid, label, onclick) => h('button', { type: 'button', class: 'btn btn-neutral btn-wide', 'data-testid': testid, onclick }, label);
  const renew = () => button('abo-nouveau', 'Créer un nouveau lien', () => {
    if (!confirm("L'ancien lien s'arrête : il faudra se réabonner là où il servait. Continuer ?")) return;
    run('Création du lien…', () => newLink(ctx), 'Nouveau lien créé : il faut maintenant se réabonner.');
  });

  async function copy(token) {
    const url = feedUrl(token);
    try {
      await navigator.clipboard.writeText(url);
      say('Lien copié.', 'ok');
    } catch {
      // Presse-papiers refusé : le lien, à copier à la main.
      const field = h('input', { class: 'input', readonly: true, value: url, 'aria-label': 'Lien du calendrier', 'data-testid': 'abo-lien' });
      main.querySelector('[data-testid=abo-lien]')?.remove();
      main.append(field);
      field.select();
      say('Copie impossible : sélectionne le lien pour le copier.', 'error');
    }
  }

  function choices(token) {
    const copyChoice = (hint, strong) => choice({ testid: 'abo-copier', iconName: 'note', label: 'Copier le lien', hint, strong, run: () => copy(token) });
    if (isAndroid()) {
      return [copyChoice("Pour Google Agenda, depuis un ordinateur : Autres agendas › + › À partir de l'URL.", true),
        note("L'application Google Agenda ne permet pas de s'abonner depuis le téléphone. Une fois ajouté sur l'ordinateur, le calendrier y apparaît.")];
    }
    return [
      h('div', { class: 'agenda-paire' },
        choice({ testid: 'abo-ouvrir', iconName: 'agenda', label: "S'abonner", hint: 'Ouvre Calendrier', strong: true, href: webcalUrl(token) }),
        copyChoice('À coller soi-même')),
      isIOS()
        ? steps('Pour coller le lien, dans Calendrier :',
          'Touche Calendriers, puis Nouv. calendrier.',
          '« Ajouter un calendrier avec abonnement ».',
          "Colle le lien, puis touche S'abonner.",
          'Compte : choisis iCloud, puis touche Terminé.')
        : note("Pour Google Agenda : copie le lien, puis Autres agendas › + › À partir de l'URL."),
    ];
  }

  async function draw() {
    let link = await linkState(ctx);
    if (link.state === 'aucun') { await newLink(ctx); link = await linkState(ctx); }
    const since = dayFmt.format(new Date(link.createdAt));
    sheet.body.dataset.state = link.state;
    if (link.state === 'ailleurs') {
      main.replaceChildren(
        note(`Ce compte a déjà un lien, créé le ${since}, que ce téléphone ne connaît pas : autre téléphone, ou déconnexion depuis.`),
        note("Rien à faire si le calendrier est déjà dans l'agenda. Sinon, crée un nouveau lien : l'ancien s'arrêtera."),
        renew());
      return;
    }
    main.replaceChildren(
      ...choices(link.token),
      notes(
        'Un changement suit, parfois après plusieurs heures.',
        ...(isIOS() ? ['Pour voir un changement tout de suite : Calendrier › Calendriers, puis tire la liste vers le bas.'] : []),
        "RDV déjà ajouté seul : en double, supprime l'ancien.",
        "Alerte non garantie : garde les notifications.",
        "Lien sans mot de passe : garde-le pour toi. Il montre le titre et l'heure, jamais les notes.",
      ),
      renew());
  }

  /** Exécute une action, puis redessine ; en cas d'échec, le dit et propose de réessayer. */
  async function run(first, work, done = '') {
    main.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    say(first);
    try {
      await work?.();
      await draw();
      say(done, 'ok');
    } catch (err) {
      main.replaceChildren(button('abo-reessayer', 'Réessayer', () => run('Vérification…')));
      say(err?.message || String(err), 'error');
    }
  }

  sheet.body.append(status, main);
  run('Vérification…');
  return sheet;
}
