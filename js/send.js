// Fenêtre « Envoyer à Claude » : texte à copier, images à partager ou à télécharger.
import { buildMessage, shareImages, shareText, splitFiles } from './share.js';
import { downloadAll } from './backup.js';
import { esc, plural, sheet, toast } from './ui.js';

const TARGET_KEY = 'fastback-send-target';
const TARGETS = { chat: 'Claude (discussion)', code: 'Claude Code' };

// « Claude connaît déjà mon projet », retenu par projet et par destination.
const KNOWN_KEY = 'fastback-known';
const getKnown = () => { try { return JSON.parse(localStorage.getItem(KNOWN_KEY) || '{}'); } catch { return {}; } };
const setKnown = (k) => { try { localStorage.setItem(KNOWN_KEY, JSON.stringify(k)); } catch { /* sans importance */ } };

export async function sendSheet(payload) {
  const now = new Date();
  const stamp = [now.getDate(), now.getMonth() + 1, '-', now.getHours(), now.getMinutes()].map((x) => String(x).padStart(x === '-' ? 1 : 2, '0')).join('');
  const msgs = {};
  for (const t of ['chat', 'code']) {
    msgs[t] = {};
    for (const k of [false, true]) msgs[t][k] = await buildMessage({ ...payload, target: t, known: k, stamp });
  }
  let target = 'chat';
  try { if (localStorage.getItem(TARGET_KEY) === 'code') target = 'code'; } catch { /* sans importance */ }
  const knownAll = getKnown();
  const kKey = (t) => `${payload.project.id}:${t}`;
  let known = !!knownAll[kKey(target)];
  let msg = msgs[target][known];
  const n = msg.files.length;
  const parts = splitFiles(msg.files);
  let part = 0; // prochaine partie à partager
  let busy = false;
  const copy = () => navigator.clipboard.writeText(msg.text)
    .then(() => toast('Texte copié'), () => toast('Copie impossible sur cet appareil'));
  const share = () => shareText(msg.text).then((r) => {
    if (r === 'copied') toast('Partage indisponible : texte copié à la place');
    else if (r === 'failed') toast('Partage impossible sur cet appareil');
  });
  const shareLabel = () => {
    if (parts.length > 1) return `Partager la partie ${part + 1} sur ${parts.length} (${plural(parts[part].length, 'image')})`;
    return `Partager ${n > 1 ? `les ${n} images` : 'l\'image'} + copier le texte`;
  };
  const setStatus = (form, text, error = false) => {
    const el = form.querySelector('.send-status');
    el.textContent = text;
    el.classList.toggle('error', error);
    el.hidden = false;
  };
  const shareNext = async (form, btn) => {
    if (busy) return;
    busy = true;
    const { status, copied } = await shareImages({ text: msg.text, files: parts[part], copyText: part === 0 });
    busy = false;
    if (status === 'shared') {
      const done = part + 1;
      const paste = copied ? ' Texte copié : colle-le dans le message Claude.' : '';
      part = done % parts.length;
      setStatus(form, done < parts.length
        ? `Partie ${done} sur ${parts.length} partagée.${paste} Reviens ici pour la partie ${done + 1}.`
        : `${parts.length > 1 ? 'Toutes les parties sont partagées' : 'Partagé'}.${paste} Il manque des images dans Claude ? Télécharge-les.`);
    } else if (status === 'failed') {
      setStatus(form, `Les images n'ont pas pu être partagées.${copied ? ' Le texte est copié.' : ''} Appuie sur « Télécharger », puis ajoute-les dans Claude depuis ta galerie.`, true);
    }
    btn.textContent = shareLabel();
  };
  const downloadImages = async (form, btn) => {
    const label = btn.textContent;
    btn.disabled = true;
    await downloadAll(msg.files, (i) => { btn.textContent = `Téléchargement ${i} sur ${n}…`; });
    btn.disabled = false;
    btn.textContent = label;
    setStatus(form, `${plural(n, 'téléchargement')} ${n > 1 ? 'lancés' : 'lancé'}. Dans ta galerie, cherche l'album « Download » ou « Téléchargements ». Si Chrome demande d'autoriser plusieurs téléchargements, accepte.`);
  };
  const where = (t, k) => (t === 'code' ? 'ta session Claude Code' : k ? 'ta discussion Claude' : 'une nouvelle discussion Claude');
  await sheet({
    title: 'Envoyer à Claude',
    body: `<div class="seg target" role="group" aria-label="Destination">
        ${Object.entries(TARGETS).map(([k, l]) => `<button type="button" class="seg-btn" data-target="${k}" aria-pressed="${k === target}">${l}</button>`).join('')}
      </div>
      <label class="check"><input type="checkbox" id="known"${known ? ' checked' : ''}>
        <span><b>Claude connaît déjà mon projet</b><br><small>Texte court, sans la présentation : pour une discussion ou une session déjà commencée.</small></span></label>
      ${n
        ? `<ol class="steps"><li>Appuie sur <b>Partager</b> et choisis l'app Claude, dans <span data-where>${where(target, known)}</span> : ${plural(n, 'image')} y ${n > 1 ? 'sont ajoutées' : 'est ajoutée'}.</li>
         <li>Le texte est copié en même temps. Dans Claude, fais un <b>appui long dans la zone de message</b>, puis <b>Coller</b>.</li>
         ${parts.length > 1 ? `<li>Le téléphone limite chaque partage à 10 images : reviens ici pour envoyer la suite (${parts.length} parties).</li>` : ''}</ol>
         <p class="send-status" role="status" hidden></p>`
        : `<p class="muted">Partage le texte dans <span data-where>${where(target, known)}</span>, ou copie-le.</p>`}
      ${!payload.project.repo ? `<p class="muted small" data-repo-hint${target === 'code' ? '' : ' hidden'}>Astuce : indique le dépôt GitHub du projet (menu ⋯ du projet) pour qu'il soit écrit dans le texte.</p>` : ''}
      <pre class="preview">${esc(msg.text)}</pre>`,
    onOpen: (form) => {
      const knownBox = form.querySelector('#known');
      const refresh = () => {
        msg = msgs[target][known];
        form.querySelector('.preview').textContent = msg.text;
        form.querySelectorAll('[data-where]').forEach((el) => { el.textContent = where(target, known); });
      };
      knownBox.addEventListener('change', () => {
        known = knownBox.checked;
        setKnown({ ...getKnown(), [kKey(target)]: known });
        refresh();
      });
      form.querySelectorAll('[data-target]').forEach((btn) => btn.addEventListener('click', () => {
        target = btn.dataset.target;
        known = !!getKnown()[kKey(target)];
        knownBox.checked = known;
        msg = msgs[target][known];
        try { localStorage.setItem(TARGET_KEY, target); } catch { /* sans importance */ }
        form.querySelectorAll('[data-target]').forEach((b) => b.setAttribute('aria-pressed', b === btn));
        refresh();
        const hint = form.querySelector('[data-repo-hint]');
        if (hint) hint.hidden = target !== 'code';
      }));
    },
    actions: [
      ...(n ? [{ label: 'Fermer', value: null }] : []),
      { label: 'Copier le texte seulement', value: null, run: copy, keep: n > 0 },
      ...(n ? [
        { label: `Télécharger ${n > 1 ? `les ${n} images` : 'l\'image'} dans la galerie`, run: downloadImages, keep: true },
        { label: shareLabel(), kind: 'primary', run: shareNext, keep: true },
      ] : [{ label: 'Partager', kind: 'primary', value: null, run: share }]),
    ],
  });
}
