// Morceaux d'interface communs : barre, messages, fenêtres.
import { pushOverlay } from './overlay.js';

// ---------- Petits utilitaires ----------
export const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtDate = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
export const firstLine = (s) => (s || '').trim().split('\n')[0];
export const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

export const ICON = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 20 4l-6 16-3-7-7-1z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17 19 7"/></svg>',
  pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>',
  fold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  split: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5"/></svg>',
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v.01M15 6v.01M9 12v.01M15 12v.01M9 18v.01M15 18v.01"/></svg>',
  branch: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v9a4 4 0 0 0 4 4h8M15 13l4 4-4 4"/></svg>',
};

export function bar(title, { back, menu, sub } = {}) {
  return `<header class="bar">
    ${back ? `<a class="icon-btn" href="${back}" aria-label="Retour">${ICON.back}</a>` : '<span class="brand-mark" aria-hidden="true"></span>'}
    <div class="bar-title"><h1>${esc(title)}</h1>${sub ? `<span>${esc(sub)}</span>` : ''}</div>
    ${menu ? `<button class="icon-btn" data-act="menu" aria-label="Plus d'options">${ICON.more}</button>` : ''}
  </header>`;
}

// action : { label, run } affiche un bouton dans le message (ex. Annuler).
export function toast(msg, action) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="toast-btn">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { el.remove(); action.run(); };
  document.body.appendChild(el);
  const life = action ? 5000 : 2200;
  setTimeout(() => el.classList.add('out'), life);
  setTimeout(() => el.remove(), life + 400);
}

// Feuille modale. actions : [{ label, value, kind: 'primary'|'danger'|'ghost', run }]
// keep : la feuille reste ouverte et run reçoit aussi le bouton.
// run(form) s'exécute tout de suite dans le geste (nécessaire pour partager / copier).
// Le bouton retour du téléphone ferme la feuille.
export function sheet({ title, body = '', actions = [{ label: 'Fermer', value: null, kind: 'ghost' }], onOpen }) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'sheet';
    el.innerHTML = `<form class="sheet-in" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2>${body}
      <div class="sheet-actions">${actions.map((a, i) => `<button type="${a.kind === 'primary' ? 'submit' : 'button'}" class="btn ${a.kind || 'ghost'}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>
    </form>`;
    const form = el.querySelector('form');
    let closed = false;
    const finish = (v) => { if (closed) return; closed = true; el.remove(); resolve(v); };
    const release = pushOverlay(() => finish(null));
    const done = async (v) => { if (closed) return; el.remove(); await release(); finish(v); };
    const primary = actions.findIndex((a) => a.kind === 'primary');
    const pick = (a) => { a.run?.(form); return typeof a.value === 'function' ? a.value(form) : a.value; };
    const press = (a, btn) => { if (a.keep) a.run(form, btn); else done(pick(a)); };
    form.addEventListener('submit', (e) => { e.preventDefault(); press(actions[primary], form.querySelector(`[data-i="${primary}"]`)); });
    el.addEventListener('click', (e) => {
      if (e.target === el) return done(null);
      const b = e.target.closest('button[data-i]');
      if (b && b.type === 'button') press(actions[Number(b.dataset.i)], b);
    });
    document.body.appendChild(el);
    onOpen?.(form, done);
    form.querySelector('input, textarea')?.focus();
  });
}

export const askName = (title, value = '') => sheet({
  title,
  body: `<input class="input" name="name" maxlength="60" placeholder="Ex. DopaBreak" value="${esc(value)}" autocomplete="off">`,
  actions: [{ label: 'Annuler', value: null }, { label: 'Valider', kind: 'primary', value: (f) => f.name.value.trim() || null }],
});

// Renommer : vide = revenir au nom automatique.
export const askRename = (title, value, auto) => sheet({
  title,
  body: `<input class="input" name="name" maxlength="60" placeholder="${esc(auto)}" value="${esc(value || '')}" autocomplete="off">
    <p class="muted small">Laisse vide pour revenir à « ${esc(auto)} ».</p>`,
  actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', kind: 'primary', value: (f) => f.name.value.trim() }],
});

export const confirmDelete = (what) => sheet({
  title: `Supprimer ${what} ?`,
  body: '<p class="muted">Cette action est définitive.</p>',
  actions: [{ label: 'Annuler', value: false }, { label: 'Supprimer', kind: 'danger', value: true }],
});

// Choisir dans une liste (défile si elle est longue). options : [{ label, value, depth, off }]
export const pick = (title, options) => sheet({
  title,
  body: `<div class="picker">${options.map((o, i) => `<button type="button" class="pick" data-pick="${i}" style="--d:${Math.min(o.depth || 0, 8)}"${o.off ? ' disabled' : ''}>${esc(o.label)}${o.off ? ` <small>${esc(o.off)}</small>` : ''}</button>`).join('')}</div>`,
  onOpen: (form, done) => form.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) done(options[Number(b.dataset.pick)].value); }),
});
