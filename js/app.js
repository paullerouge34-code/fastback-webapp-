// Démarrage, écran d'accueil et routage. L'écran principal est dans box.js.
import * as db from './db.js';
import { closeBox, flushDetail, leaveDetail, openBox, pasteImages } from './box.js';
import { dismissAll } from './overlay.js';
import { APP_VERSION, APP_DATE } from './version.js';
import * as backup from './backup.js';
import { ICON, askName, bar, esc, fmtDate, plural, sheet, toast } from './ui.js';

const app = document.getElementById('app');

// ---------- Coller une capture (Ctrl+V sur ordinateur) ----------
document.addEventListener('paste', async (e) => {
  if (document.querySelector('.sheet, .annot')) return;
  const images = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/'));
  if (!images.length) return;
  // Un texte copié depuis un document peut venir avec son image : dans un champ, on garde le texte.
  if (e.target.closest?.('input, textarea') && e.clipboardData.getData('text/plain')) return;
  e.preventDefault();
  if (!await pasteImages(images)) toast('Ouvre un projet pour y coller ta capture');
});

// ---------- Écran : mes projets ----------
async function projectsScreen() {
  const rows = (await db.overview()).map((c) => `<a class="project-card" href="#/p/${c.project.id}">
      <span class="pc-name">${esc(c.project.name)}</span>
      <span class="pc-meta">${plural(c.branches, 'branche')} · ${plural(c.total, 'retour')}</span>
      ${c.todo ? `<span class="chip todo">${c.todo} à faire</span>` : '<span class="chip status">à jour</span>'}
    </a>`);
  app.innerHTML = `${bar('Fastback', { sub: 'Mes projets' })}
    <main class="page">
      ${rows.length ? `<div class="stack">${rows.join('')}</div>` : `<div class="empty">
        <p class="empty-title">Aucun projet pour l'instant</p>
        <p class="muted">Crée un projet par app que tu testes, par exemple DopaBreak.</p></div>`}
      <button class="btn primary wide" data-act="new-project">${ICON.plus} Nouveau projet</button>
      <section class="backup">
        <span class="label">Sauvegarde</span>
        <p class="muted">${backup.lastBackup() ? `Dernière sauvegarde : ${fmtDate(backup.lastBackup())}` : 'Aucune sauvegarde pour l\'instant. Tes retours ne sont que sur cet appareil.'}</p>
        <div class="actions-row">
          <button class="btn ghost" data-act="export">Exporter</button>
          <label class="btn ghost">Importer<input type="file" id="import-file" accept="application/json,.json" hidden></label>
        </div>
      </section>
      <p class="version">Fastback version ${APP_VERSION} · ${APP_DATE}</p>
    </main>`;
  app.querySelector('[data-act="export"]').onclick = async () => {
    const { file, counts } = await backup.exportFile();
    const canShare = navigator.canShare?.({ files: [file] });
    await sheet({
      title: 'Sauvegarde prête',
      body: `<p class="muted">${plural(counts.projects, 'projet')}, ${plural(counts.feedbacks, 'retour')}, ${plural(counts.images, 'capture')}. Garde ce fichier en lieu sûr, par exemple dans Google Drive.</p>`,
      actions: [
        { label: 'Fermer', value: null },
        { label: 'Télécharger le fichier', value: null, kind: canShare ? 'ghost' : 'primary', run: () => { backup.download(file); toast('Fichier enregistré dans Téléchargements'); } },
        ...(canShare ? [{ label: 'Partager (Drive…)', value: null, kind: 'primary', run: () => navigator.share({ files: [file] }).catch(() => {}) }] : []),
      ],
    });
    route();
  };
  app.querySelector('#import-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = await backup.readFile(file);
      const ok = await sheet({
        title: 'Importer cette sauvegarde ?',
        body: `<p class="muted">${plural(data.projects.length, 'projet')}, ${plural((data.feedbacks || []).length, 'retour')}. Ce qui est déjà sur cet appareil est gardé ; les éléments identiques sont remplacés.</p>`,
        actions: [{ label: 'Annuler', value: false }, { label: 'Importer', kind: 'primary', value: true }],
      });
      if (!ok) return;
      await backup.importData(data);
      toast('Sauvegarde importée');
      route();
    } catch (err) {
      toast(err.message);
    }
  };
  app.querySelector('[data-act="new-project"]').onclick = async () => {
    const name = await askName('Nouveau projet');
    if (!name) return;
    const p = await db.createProject(name);
    location.hash = `#/p/${p.id}`;
  };
}

function notFound() {
  app.innerHTML = `${bar('Introuvable', { back: '#/' })}<main class="page"><div class="empty"><p class="empty-title">Cet élément n'existe plus</p><p class="muted">Il a peut-être été supprimé.</p></div></main>`;
}

// ---------- Routeur ----------
// #/ accueil · #/p/projet branches · #/p/projet/tous tous les retours · #/b/branche · #/f/retour
// #/s/… : anciennes adresses de session, qui sont maintenant des branches.
let homeScroll = 0;
let atHome = false;

// Animation d'arrivée de l'accueil.
function animateHome() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  app.querySelector('.bar')?.classList.add('enter-bar');
  app.querySelectorAll('.project-card, .backup, .empty, .page > .btn').forEach((el, i) => { el.style.setProperty('--i', Math.min(i, 10)); el.classList.add('enter'); });
}

async function route() {
  const [path, query] = location.hash.replace(/^#/, '').split('?');
  const [, kind, id, sub] = path.split('/');
  if (atHome) homeScroll = window.scrollY;
  dismissAll();
  try {
    await leaveDetail(kind === 'f' ? id : null);
    const isBox = ['p', 'b', 's', 'f'].includes(kind);
    const wasHome = atHome;
    atHome = !isBox;
    if (!isBox) {
      closeBox();
      await projectsScreen();
      window.scrollTo(0, homeScroll);
      if (!wasHome) animateHome();
    } else {
      const found = await openBox(app, {
        projectId: kind === 'p' ? id : null,
        nodeId: kind === 'b' || kind === 's' ? id : null,
        feedbackId: kind === 'f' ? id : null,
        view: kind === 'f' ? 'detail' : kind === 'p' && sub !== 'tous' ? 'tree' : 'list',
        isNew: query === 'new',
      });
      if (!found) { closeBox(); notFound(); }
    }
  } catch (err) {
    console.error(err);
    closeBox();
    app.innerHTML = `${bar('Erreur', { back: '#/' })}<main class="page"><div class="empty"><p class="empty-title">Quelque chose a planté</p><p class="muted">${esc(err.message)}</p></div></main>`;
  }
}

// Un changement d'écran à la fois, dans l'ordre.
let queue = Promise.resolve();
window.addEventListener('hashchange', () => { queue = queue.then(route); });
// Fermer l'onglet ou changer d'app juste après avoir écrit : rien n'est perdu.
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDetail(); });
queue = queue.then(route);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
// Demande au navigateur de ne pas effacer les données en cas de manque de place.
navigator.storage?.persist?.().catch(() => {});
