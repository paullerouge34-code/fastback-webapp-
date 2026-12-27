// La boîte : branches du projet à gauche, retours au milieu, retour ouvert à droite.
// Sur téléphone, un seul des trois volets est visible à la fois.
import * as db from './db.js';
import { openAnnotator } from './annotate.js';
import { sendSheet } from './send.js';
import { enableReorder, isDragging } from './reorder.js';
import { ICON, askName, askRename, confirmDelete, esc, firstLine, fmtDate, pick, plural, sheet, toast } from './ui.js';

const OLD_PRIO = { high: 'haute', mid: 'moyenne', low: 'basse' };
const OLD_TYPE = { bug: 'bug', idea: 'idée', design: 'design' };
const FILTERS = [['all', 'Tous'], ['todo', 'À faire'], ['done', 'Corrigés']];

// Filtre et branches repliées, gardés sur cet appareil.
const read = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sans importance */ } };
const VIEW_KEY = 'fastback-session-view';
const FOLD_KEY = 'fastback-folded';

let root = null;     // l'élément .box affiché, ou null
let project = null;
let tree = null;
let projects = [];
let scope = null;    // identifiant de la branche affichée, ou null pour tout le projet
let query = '';
let filter = read(VIEW_KEY, {}).filter || 'all';
let detail = null;   // le retour ouvert : { id, flush, setStatus, addImages }
let listHtml = '';
let turn = 0;
const thumbs = new Map(); // image → adresse de sa vignette, gardée tant qu'on reste dans le projet
const scrolls = new Map();

const $ = (sel) => root.querySelector(sel);
const node = () => (scope ? tree.nodes.get(scope) : null);
const scopeHash = () => (scope ? `#/b/${scope}` : `#/p/${project.id}/tous`);
const inScope = () => (node() ? db.subtree(node()) : [...tree.nodes.values()]);
const nodeOf = (fbId) => [...tree.nodes.values()].find((n) => n.feedbacks.some((f) => f.id === fbId));
const pathText = (n) => db.pathOf(n).map((x) => x.label).join(' › ');
const isEmpty = (f) => !(f.note || '').trim() && !f.imageIds.length && !(f.title || '').trim();

// ---------- Ouvrir, quitter ----------
// target : { projectId } ou { nodeId } ou { feedbackId } ; view : 'tree' | 'list' | 'detail' (volet visible sur téléphone)
// Renvoie false si l'élément n'existe plus.
export async function openBox(app, { projectId, nodeId, feedbackId, view, isNew }) {
  const fb = feedbackId ? await db.get('feedbacks', feedbackId) : null;
  if (feedbackId && !fb) return false;
  const home = nodeId || fb?.sessionId;
  const next = projectId ? await db.get('projects', projectId) : await db.projectOfNode(home);
  if (!next) return false;

  if (root?.isConnected) rememberScroll();
  const changedProject = project?.id !== next.id;
  if (!root?.isConnected || changedProject) {
    closeBox();
    app.innerHTML = `<div class="box">
      <nav class="tree-pane" aria-label="Projets et branches"></nav>
      <section class="list-pane" aria-label="Retours"><div class="list-head"></div><div class="new-zone" data-drop="new">${ICON.plus} Lâche ici : nouveau retour</div><div class="rows"></div></section>
      <main class="detail-pane"></main></div>`;
    root = app.firstElementChild;
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    makeSortable();
    makeCardsMovable();
  }
  project = next;
  await load();
  const before = scope;
  if (nodeId) scope = nodeId;
  else if (projectId) scope = null;
  // Un retour ouvert depuis une liste garde cette liste à côté de lui.
  else if (changedProject || (scope && !inScope().some((n) => n.id === home))) scope = home;
  if (before !== scope || changedProject) query = '';
  root.dataset.view = view;
  renderTree();
  renderHead();
  renderRows(before !== scope || changedProject);
  if (fb) { if (detail?.id !== fb.id) await openDetail(fb.id, isNew); } else showDrop();
  restoreScroll();
  return true;
}

// À appeler avant de changer d'écran : enregistre ce qui vient d'être écrit,
// et supprime un retour laissé complètement vide.
export async function leaveDetail(nextId) {
  if (!detail || detail.id === nextId) return;
  const { id, flush } = detail;
  await flush();
  detail = null;
  const f = await db.get('feedbacks', id);
  if (f && isEmpty(f)) await db.deleteFeedback(id);
}

export function closeBox() {
  thumbs.forEach((u) => URL.revokeObjectURL(u));
  thumbs.clear();
  scrolls.clear();
  root = project = tree = scope = detail = null;
  listHtml = '';
}

export const flushDetail = () => detail?.flush();

// Un volet caché perd sa position dans certains navigateurs : on la note à chaque changement.
const panes = () => [['.tree-pane', 'tree'], ['.rows', `rows:${scope}`]].map(([sel, key]) => [$(sel), key]);
function rememberScroll() { for (const [el, key] of panes()) if (el.offsetParent) scrolls.set(key, el.scrollTop); }
function restoreScroll() { for (const [el, key] of panes()) if (el.offsetParent) el.scrollTop = scrolls.get(key) || 0; }

async function load() {
  const mine = ++turn;
  const id = project.id;
  const [t, o, p] = await Promise.all([db.projectTree(id), db.overview(), db.get('projects', id)]);
  // Un retour sans titre ni note est présenté par la description de sa première image.
  for (const n of t.nodes.values()) for (const f of n.feedbacks) {
    if (!db.feedbackTitle(f) && f.imageIds.length) f.hint = firstLine((await db.get('images', f.imageIds[0]))?.caption);
  }
  if (mine !== turn || project?.id !== id) return;
  tree = t; projects = o; project = p || project;
  if (scope && !tree.nodes.has(scope)) scope = null;
}

// Relit les données et met à jour les branches et la liste ; le retour ouvert ne bouge pas.
async function refresh() {
  if (!root?.isConnected) return;
  if (isDragging()) { setTimeout(refresh, 300); return; }
  await load();
  if (!root?.isConnected) return;
  renderTree(); renderHead(); renderRows();
}

// ---------- Volet 1 : projets et branches ----------
const count = (n) => (n.todo ? n.todo : n.total ? '✓' : '');

function renderTree() {
  const pane = $('.tree-pane');
  const folded = new Set(read(FOLD_KEY, []));
  const rows = (n) => {
    const closed = folded.has(n.id);
    return `<div class="nd" data-drop="${n.id}" style="--d:${Math.min(n.depth, 6)};--deep:${Math.max(n.depth - 6, 0)}"${n.id === scope ? ' data-on' : ''}>
      ${n.children.length ? `<button class="nd-fold" data-act="fold" data-id="${n.id}" aria-expanded="${!closed}" aria-label="${closed ? 'Déplier' : 'Replier'} ${esc(n.label)}">${ICON.fold}</button>` : '<span class="nd-fold"></span>'}
      <a href="#/b/${n.id}"${n.id === scope ? ' aria-current="page"' : ''} title="${esc(n.label)}"><span>${esc(n.label)}</span><small>${count(n)}</small></a>
      <button class="nd-add" data-act="add-sub" data-id="${n.id}" aria-label="Créer une sous-branche dans ${esc(n.label)}" title="Créer une sous-branche">${ICON.plus}</button>
    </div>${closed ? '' : n.children.map(rows).join('')}`;
  };
  const branches = `${tree.roots.map(rows).join('')}
    <button class="new-branch" data-act="add-branch">${ICON.plus} Nouvelle branche</button>`;
  pane.innerHTML = `
    <header class="bar only-phone"><a class="icon-btn" href="#/" aria-label="Mes projets">${ICON.back}</a>
      <div class="bar-title"><h1>${esc(project.name)}</h1><span>Branches</span></div>
      <button class="icon-btn" data-act="project-menu" aria-label="Options du projet">${ICON.more}</button></header>
    <a class="to-home only-pc" href="#/">${ICON.back} Accueil et sauvegarde</a>
    ${projects.map((c) => {
      const on = c.project.id === project.id;
      return `<a class="proj${on ? '' : ' only-pc'}" href="#/p/${c.project.id}/tous"${on && !scope ? ' aria-current="page"' : ''}>
        <span class="only-pc">${esc(c.project.name)}</span>${on ? '<span class="only-phone">Tous les retours</span>' : ''}<small>${count(c)}</small></a>
        ${on ? `<div class="nds">${branches}</div>` : ''}`;
    }).join('')}`;
}

async function addBranch(parent) {
  const auto = parent ? db.nextNumber(parent) : `Feedback v${Math.max(0, ...tree.roots.map((r) => r.rec.version)) + 1}`;
  const name = await sheet({
    title: parent ? 'Nouvelle sous-branche' : 'Nouvelle branche',
    body: `${parent ? `<p class="muted">Dans « ${esc(pathText(parent))} ».</p>` : ''}
      <input class="input" name="name" maxlength="60" placeholder="${esc(auto)}" autocomplete="off" aria-label="Nom">
      <p class="muted small">Laisse vide pour l'appeler « ${esc(auto)} ».</p>`,
    actions: [{ label: 'Annuler', value: null }, { label: 'Créer', kind: 'primary', value: (f) => f.name.value.trim() }],
  });
  if (name === null) return;
  const made = parent ? await db.createSubBranch(parent, name) : await db.createBranch(project.id, name);
  if (parent) write(FOLD_KEY, read(FOLD_KEY, []).filter((id) => id !== parent.id));
  location.hash = `#/b/${made.id}`;
}

async function nodeMenu(n) {
  const subs = db.subtree(n).length - 1;
  const choice = await sheet({
    title: n.label,
    actions: [
      { label: 'Supprimer', value: 'delete', kind: 'danger' },
      { label: 'Fermer', value: null },
      ...(n.kind === 'session' ? [{ label: 'Déplacer dans une autre branche', value: 'move' }] : []),
      { label: 'Créer une sous-branche', value: 'sub' },
      { label: 'Renommer', value: 'rename' },
    ],
  });
  if (choice === 'rename') {
    const name = await askRename('Renommer la branche', n.rec.name, n.auto);
    if (name !== null) { await db.renameNode(n, name); toast('Branche renommée'); await refresh(); detail?.refreshPlace(); }
  } else if (choice === 'sub') await addBranch(n);
  else if (choice === 'move') {
    const inside = new Set(db.subtree(n));
    const to = await pick(`Ranger « ${n.label} » dans…`, [...tree.nodes.values()].filter((x) => !inside.has(x))
      .map((x) => ({ label: x.label, value: x, depth: x.depth, off: x === n.parent ? 'déjà ici' : '' })));
    if (!to) return;
    await db.moveNode(n, to);
    toast(`Rangée dans ${to.label}`);
    await refresh();
    detail?.refreshPlace();
  } else if (choice === 'delete') {
    const what = [subs ? plural(subs, 'sous-branche') : '', n.total ? plural(n.total, 'retour') : ''].filter(Boolean).join(' et ');
    if (!await confirmDelete(`« ${n.label} »${what ? ` avec ${what}` : ''}`)) return;
    await db.deleteNode(n);
    toast('Branche supprimée');
    location.hash = n.parent ? `#/b/${n.parent.id}` : `#/p/${project.id}/tous`;
  }
}

async function projectMenu() {
  const screens = project.screens || [];
  const choice = await sheet({
    title: project.name,
    body: project.repo ? `<p class="muted">Dépôt GitHub : ${esc(project.repo)}</p>` : '',
    actions: [
      { label: 'Supprimer le projet', value: 'delete', kind: 'danger' },
      { label: 'Fermer', value: null },
      { label: project.repo ? 'Changer le dépôt GitHub' : 'Indiquer le dépôt GitHub (pour Claude Code)', value: 'repo' },
      ...(screens.length ? [{ label: 'Gérer les écrans', value: 'screens' }] : []),
      { label: 'Renommer', value: 'rename' },
    ],
  });
  if (choice === 'rename') {
    const name = await askName('Renommer le projet', project.name);
    if (name) { await db.patch('projects', project.id, { name }); await refresh(); }
  } else if (choice === 'repo') {
    const repo = await sheet({
      title: 'Dépôt GitHub du projet',
      body: `<p class="muted">Il est écrit dans le texte envoyé à Claude Code. Laisse vide pour l'enlever.</p>
        <input class="input" name="repo" maxlength="120" placeholder="ex. paullerouge34-code/dopabreak" value="${esc(project.repo || '')}" autocomplete="off" autocapitalize="off" spellcheck="false">`,
      actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', kind: 'primary', value: (f) => f.repo.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '') }],
    });
    if (repo !== null) { await db.patch('projects', project.id, { repo: repo || null }); toast(repo ? 'Dépôt enregistré' : 'Dépôt enlevé'); await refresh(); }
  } else if (choice === 'screens') {
    const name = await pick('Supprimer un écran de la liste', screens.map((s) => ({ label: s, value: s })));
    if (!name || !await confirmDelete(`l'écran « ${name} »`)) return;
    await db.patch('projects', project.id, (p) => ({ screens: (p.screens || []).filter((s) => s !== name) }));
    for (const n of tree.nodes.values()) for (const f of n.feedbacks) if (f.screen === name) await db.patch('feedbacks', f.id, { screen: null });
    toast(`Écran « ${name} » supprimé`);
    await refresh();
    detail?.refreshScreens();
  } else if (choice === 'delete' && await confirmDelete(`le projet « ${project.name} » et tous ses retours`)) {
    await db.deleteProject(project.id);
    location.hash = '#/';
  }
}

// ---------- Volet 2 : la liste des retours ----------
function renderHead() {
  const n = node();
  const all = inScope().flatMap((x) => x.feedbacks);
  const todo = all.filter((f) => f.status !== 'done').length;
  const counts = { all: all.length, todo, done: all.length - todo };
  const kids = n ? n.children : tree.roots;
  $('.list-head').innerHTML = `
    <div class="list-top">
      <a class="icon-btn only-phone" href="#/p/${project.id}" aria-label="Toutes les branches">${ICON.back}</a>
      <div class="list-title">
        ${n ? `<p class="crumb"><a href="#/p/${project.id}/tous">${esc(project.name)}</a>${db.pathOf(n.parent).map((x) => ` › <a href="#/b/${x.id}">${esc(x.label)}</a>`).join('')}</p>` : ''}
        <h1>${esc(n ? n.label : project.name)}</h1>
        <p class="crumb">${n ? `${n.rec.name ? `${n.number} · ` : ''}${fmtDate(n.rec.createdAt)}` : 'Tous les retours'}</p>
      </div>
      <button class="icon-btn" data-act="${n ? 'node-menu' : 'project-menu'}" aria-label="${n ? 'Options de la branche' : 'Options du projet'}">${ICON.more}</button>
    </div>
    ${n ? `<div class="kids">${kids.map((k) => `<a class="kid only-phone" data-drop="${k.id}" href="#/b/${k.id}">${ICON.branch}<span>${esc(k.label)}</span> <small>${count(k)}</small></a>`).join('')}
      <button class="kid add" data-act="add-sub" data-id="${n.id}">${ICON.plus} Sous-branche</button></div>` : ''}
    <div class="list-acts">
      <button class="btn primary" data-act="new">${ICON.plus} Nouveau retour</button>
      <button class="btn" data-act="send-list" aria-label="Envoyer à Claude les ${todo} retours à faire" title="Envoyer à Claude">${ICON.send} ${todo}</button>
    </div>
    ${all.length ? `<input class="input" type="search" id="q" value="${esc(query)}" placeholder="Chercher un retour" aria-label="Chercher un retour" autocomplete="off">
    <div class="filters" role="group" aria-label="Filtre">${FILTERS.map(([k, l]) => `<button class="filter" data-act="filter" data-f="${k}" aria-pressed="${filter === k}">${l} <b>${counts[k]}</b></button>`).join('')}</div>` : ''}`;
}

const matches = (f) => (filter === 'all' || (filter === 'done') === (f.status === 'done'))
  && `${f.title || ''} ${f.note || ''} ${f.screen || ''}`.toLowerCase().includes(query.trim().toLowerCase());
const shown = () => inScope().map((n) => ({ n, list: n.feedbacks.filter(matches) })).filter((g) => g.list.length);

function renderRows(animate = false) {
  const groups = shown();
  const total = inScope().reduce((k, n) => k + n.feedbacks.length, 0);
  const base = node() ? node().depth + 1 : 0;
  const row = (f) => `<div class="fb-card${f.status === 'done' ? ' done' : ''}" data-id="${f.id}">
      <a class="fb-link" href="#/f/${f.id}"><span class="thumb">${f.imageIds.length ? `<img alt="" data-img="${f.imageIds[0]}" draggable="false">${f.imageIds.length > 1 ? `<b>${f.imageIds.length}</b>` : ''}` : 'Texte'}</span>
      <span class="fb-c"><span class="fb-t">${esc(db.feedbackTitle(f) || f.hint) || '<i class="muted">Sans titre</i>'}</span><small>${[f.screen ? esc(f.screen) : '', fmtDate(f.createdAt)].filter(Boolean).join(' · ')}</small></span></a>
      <button class="fb-check" data-act="toggle" aria-label="${f.status === 'done' ? 'Remettre à faire' : 'Marquer corrigé'}" aria-pressed="${f.status === 'done'}">${ICON.check}</button>
    </div>`;
  const html = groups.map(({ n, list }) => `${n.id !== scope ? `<h2 class="group-h"><a href="#/b/${n.id}">${esc(db.pathOf(n).slice(base).map((x) => x.label).join(' › '))}</a> <b>${list.length}</b></h2>` : ''}
    <div class="stack" data-node="${n.id}">${list.map(row).join('')}</div>`).join('')
    || `<div class="empty"><p class="empty-title">${total ? 'Aucun retour ici' : 'Rien pour l\'instant'}</p><p class="muted">${total ? 'Change de filtre ou de recherche.' : 'Appuie sur « Nouveau retour ».<span class="pc-only"> Ou colle une capture avec Ctrl+V.</span>'}</p></div>`;
  const rows = $('.rows');
  if (html !== listHtml || animate) {
    listHtml = html;
    rows.innerHTML = html;
    showThumbs(rows);
    if (animate) rows.querySelectorAll('.fb-card').forEach((el, i) => { if (i < 12) { el.style.setProperty('--i', i); el.classList.add('enter'); el.addEventListener('animationend', () => el.classList.remove('enter'), { once: true }); } });
  }
  markOpen();
}

function markOpen() {
  root.querySelectorAll('.fb-card').forEach((c) => {
    const on = c.dataset.id === detail?.id;
    c.classList.toggle('open', on);
    if (on) c.firstElementChild.setAttribute('aria-current', 'true'); else c.firstElementChild.removeAttribute('aria-current');
  });
}

// Les vignettes ne sont lues que lorsqu'elles arrivent à l'écran.
let watcher = null;
async function loadThumb(el) {
  const id = el.dataset.img;
  if (!thumbs.has(id)) {
    const img = await db.get('images', id);
    if (!img || thumbs.has(id)) { if (thumbs.has(id)) el.src = thumbs.get(id); return; }
    thumbs.set(id, URL.createObjectURL(img.rendered || img.original));
  }
  el.src = thumbs.get(id);
}
function showThumbs(rows) {
  watcher?.disconnect();
  watcher = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { watcher.unobserve(e.target); loadThumb(e.target); } }), { root: rows, rootMargin: '400px' });
  rows.querySelectorAll('img[data-img]').forEach((el) => { if (thumbs.has(el.dataset.img)) el.src = thumbs.get(el.dataset.img); else watcher.observe(el); });
}
function dropThumb(id) {
  if (thumbs.has(id)) URL.revokeObjectURL(thumbs.get(id));
  thumbs.delete(id);
  root?.querySelectorAll(`.rows img[data-img="${id}"]`).forEach(loadThumb);
}

function unfold(el) {
  const folded = read(FOLD_KEY, []);
  if (!folded.includes(el.dataset.drop) || !$('.tree-pane').offsetParent) return;
  write(FOLD_KEY, folded.filter((x) => x !== el.dataset.drop));
  renderTree();
}

const dockRow = (n, here) => `<div class="dock-row${here ? ' here' : ''}" data-drop="${n.id}" style="--d:${Math.min(n.depth, 8)}">${esc(n.label)}</div>`;
function buildDock(label, html) {
  const el = document.createElement('div');
  el.className = 'dock';
  el.innerHTML = `<span class="dock-tab">${label}</span><div class="dock-list">${html}</div>`;
  return el;
}

// Les cartes « image + texte » du retour ouvert : on les remet dans l'ordre, ou on les sort vers
// un nouveau retour, un autre retour ou une autre branche.
function makeCardsMovable() {
  const pane = $('.detail-pane');
  enableReorder(pane, {
    itemSel: '.shot-block',
    stackSel: '.shots',
    targetSel: '[data-drop], .fb-card, [data-fb]',
    grip: '.grip',
    canStart: (e) => !e.target.closest('textarea, input, label, .shot-tools, .join'),
    scrollers: () => [pane, $('.rows'), $('.tree-pane')],
    // Pendant le geste, toutes les cartes deviennent petites : on voit où on va.
    onLift: (card, ph, y) => {
      root.classList.add('moving-card');
      const width = Math.min(340, card.parentElement.offsetWidth);
      card.style.width = `${width}px`;
      ph.style.height = `${card.offsetHeight}px`;
      pane.scrollTop += ph.getBoundingClientRect().top - y + 24;
      return { width, offsetX: 28, offsetY: 24 };
    },
    onEnd: (card) => { root?.classList.remove('moving-card'); requestAnimationFrame(() => card.scrollIntoView({ block: 'nearest' })); },
    onHover: (el) => { if (el.dataset.drop) unfold(el); },
    onPlace: (key, _, keys) => detail?.orderBlocks(keys),
    onMove: (key, el) => {
      const { drop, fb, id } = el.dataset;
      if (drop) moveCard(key, { nodeId: drop === 'new' ? nodeOf(detail.id)?.id : drop });
      else if ((fb || id) !== detail.id) moveCard(key, { feedbackId: fb || id });
    },
    onHold: cardMenu,
    makeDock: () => {
      if ($('.tree-pane').offsetParent) return null;
      const from = nodeOf(detail.id);
      const others = from.feedbacks.filter((f) => f.id !== detail.id);
      return buildDock(`${ICON.plus} Nouveau retour`, `<div class="dock-row new" data-drop="new">${ICON.plus} Nouveau retour</div>
        ${others.length ? `<p class="dock-h">Ajouter à un retour</p>${others.map((f) => `<div class="dock-row" data-fb="${f.id}" style="--d:0">${esc(db.feedbackTitle(f) || f.hint || 'Sans titre')}</div>`).join('')}` : ''}
        ${tree.nodes.size > 1 ? `<p class="dock-h">Nouveau retour dans…</p>${[...tree.nodes.values()].filter((n) => n !== from).map((n) => dockRow(n)).join('')}` : ''}`);
    },
  });
}

async function cardMenu(key) {
  const from = nodeOf(detail.id);
  const others = inScope().flatMap((n) => n.feedbacks).filter((f) => f.id !== detail.id);
  const choice = await sheet({
    title: 'Déplacer cette carte',
    body: '<p class="muted">Tu peux aussi la maintenir et la glisser.</p>',
    actions: [
      { label: 'Fermer', value: null },
      ...(others.length ? [{ label: 'Ajouter à un autre retour', value: 'other' }] : []),
      { label: 'Nouveau retour dans une autre branche', value: 'branch' },
      { label: 'Mettre dans un nouveau retour', value: 'new', kind: 'primary' },
    ],
  });
  if (choice === 'new') await moveCard(key, { nodeId: from.id });
  else if (choice === 'branch') {
    const to = await pick('Nouveau retour dans…', [...tree.nodes.values()].map((n) => ({ label: n.label, value: n.id, depth: n.depth })));
    if (to) await moveCard(key, { nodeId: to });
  } else if (choice === 'other') {
    const to = await pick('Ajouter à…', others.map((f) => ({ label: db.feedbackTitle(f) || f.hint || 'Sans titre', value: f.id })));
    if (to) await moveCard(key, { feedbackId: to });
  }
}

// Sort une carte du retour ouvert. to : { nodeId } crée un retour dans cette branche, { feedbackId } l'ajoute à un retour.
// On reste sur le retour ouvert, pour pouvoir sortir plusieurs cartes à la suite.
async function moveCard(key, { nodeId, feedbackId }) {
  const me = detail;
  const fromId = me.id;
  const block = (await me.blocks()).find((b) => b.key === key);
  const before = await db.get('feedbacks', fromId);
  if (!block || !before) return;
  const ids = block.images.map((i) => i.id);
  const made = feedbackId ? null : await db.createFeedback(nodeId);
  if (made && nodeId === before.sessionId) {
    // Dans la même branche, le nouveau retour se place juste après celui d'où vient la carte.
    const list = tree.nodes.get(nodeId).feedbacks.map((f) => f.id);
    await db.reorderFeedbacks(list.toSpliced(list.indexOf(fromId) + 1, 0, made.id));
  }
  const toId = made ? made.id : feedbackId;
  await db.moveImages(fromId, toId, ids);
  if (made && filter === 'done') { setFilter('all'); }
  await me.layout();
  await refresh();
  root?.querySelector(`.fb-card[data-id="${toId}"]`)?.scrollIntoView({ block: 'nearest' });
  const to = tree?.nodes.get(nodeId);
  toast(made ? `Nouveau retour créé${to && nodeId !== before.sessionId ? ` dans ${to.label}` : ''}` : 'Carte ajoutée au retour', {
    label: 'Annuler',
    run: async () => {
      if (detail?.id === toId) await detail.flush();
      if (!await db.get('feedbacks', fromId)) await db.put('feedbacks', { ...before, imageIds: [] });
      await db.moveImages(toId, fromId, ids, before.imageIds);
      const left = made && await db.get('feedbacks', toId);
      if (left && isEmpty(left) && detail?.id !== toId) await db.deleteFeedback(toId);
      await detail?.layout();
      await refresh();
    },
  });
}

function makeSortable() {
  enableReorder($('.rows'), {
    itemSel: '.fb-card',
    stackSel: '.stack',
    scrollers: () => [$('.tree-pane'), $('.rows')],
    onPlace: placeFeedback,
    onMove: (id, el) => { if (el.dataset.drop !== nodeOf(id)?.id) placeFeedback(id, el.dataset.drop); },
    onDelete: removeFeedback,
    onHold: feedbackMenu,
    // Rester un instant sur une branche repliée l'ouvre, pour viser une de ses sous-branches.
    onHover: unfold,
    // Sur téléphone, les branches ne sont pas à l'écran : un panneau s'ouvre depuis le bord droit.
    makeDock: (id) => {
      if ($('.tree-pane').offsetParent) return null;
      const from = nodeOf(id);
      return buildDock(`${ICON.branch} Branches`, [...tree.nodes.values()].map((n) => dockRow(n, n === from)).join(''));
    },
  });
}

// Range un retour dans une branche. ids : l'ordre voulu des retours visibles de cette branche ;
// sans ids, il va à la fin.
async function placeFeedback(id, nodeId, ids = null) {
  const before = await db.get('feedbacks', id);
  const to = tree.nodes.get(nodeId);
  if (!before || !to) return refresh();
  const moved = before.sessionId !== nodeId;
  if (moved) await db.patch('feedbacks', id, { sessionId: nodeId, order: Date.now() });
  if (ids) {
    // Les retours cachés par le filtre ou la recherche gardent leur place.
    const full = to.feedbacks.map((f) => f.id).filter((x) => x !== id);
    const at = ids.indexOf(id);
    const spot = at > 0 ? full.indexOf(ids[at - 1]) + 1 : ids[at + 1] ? full.indexOf(ids[at + 1]) : full.length;
    full.splice(spot, 0, id);
    await db.reorderFeedbacks(full);
  }
  await refresh();
  if (detail?.id === id) detail.refreshPlace();
  if (!moved) return;
  toast(`Rangé dans ${to.label}`, {
    label: 'Annuler',
    run: async () => {
      await db.patch('feedbacks', id, { sessionId: before.sessionId, order: before.order });
      await refresh();
      if (detail?.id === id) detail.refreshPlace();
    },
  });
}

// ---------- Actions sur un retour ----------
async function toggle(id) {
  const f = await db.patch('feedbacks', id, (x) => ({ status: x.status === 'done' ? 'todo' : 'done' }));
  if (!f) return;
  if (detail?.id === id) detail.setStatus(f.status);
  const card = root.querySelector(`.fb-card[data-id="${id}"]`);
  card?.classList.toggle('done', f.status === 'done');
  card?.classList.add('just-done');
  toast(f.status === 'done' ? 'Corrigé ✓' : 'Remis à faire', { label: 'Annuler', run: () => toggle(id) });
  setTimeout(refresh, 450);
}

async function removeFeedback(id) {
  if (detail?.id === id) await detail.flush();
  const saved = await db.get('feedbacks', id);
  if (!saved) return;
  const images = await db.by('images', 'feedbackId', id);
  await db.deleteFeedback(id);
  const wasOpen = detail?.id === id;
  if (wasOpen) { detail = null; location.hash = scopeHash(); } else await refresh();
  toast('Retour supprimé', {
    label: 'Annuler',
    run: async () => {
      for (const im of images) await db.put('images', im);
      await db.put('feedbacks', saved);
      if (wasOpen) location.hash = `#/f/${id}`; else await refresh();
    },
  });
}

async function moveFeedback(id) {
  const from = nodeOf(id);
  const to = await pick('Ranger ce retour dans…', [...tree.nodes.values()].map((n) => ({ label: n.label, value: n, depth: n.depth, off: n === from ? 'déjà ici' : '' })));
  if (!to) return;
  // La branche affichée suit le retour ouvert s'il en est sorti.
  if (detail?.id === id && node() && !db.subtree(node()).includes(to)) scope = to.id;
  await placeFeedback(id, to.id);
}

async function feedbackMenu(id) {
  const f = await db.get('feedbacks', id);
  if (!f) return;
  const choice = await sheet({
    title: db.feedbackTitle(f) || 'Retour',
    actions: [{ label: 'Supprimer ce retour', value: 'delete', kind: 'danger' }, { label: 'Fermer', value: null }, { label: 'Ranger dans une autre branche', value: 'move' }],
  });
  if (choice === 'delete') await removeFeedback(id);
  else if (choice === 'move') await moveFeedback(id);
}

// Crée un retour dans la branche affichée ; depuis tout le projet, dans la dernière branche.
async function newFeedback(files = []) {
  const where = scope || tree.roots.at(-1)?.id || (await db.createBranch(project.id)).id;
  const f = await db.createFeedback(where);
  if (files.length) await attach(f.id, files);
  if (filter === 'done') setFilter('all');
  query = '';
  location.hash = `#/f/${f.id}?new`;
}

// block : la description à laquelle ces images s'ajoutent ; sans elle, chaque image a la sienne.
async function attach(feedbackId, files, block = null) {
  const images = [];
  for (const file of files) images.push(await db.put('images', { id: db.uid(), feedbackId, original: file, shapes: [], rendered: null, ...(block ? { groupId: block.key } : {}) }));
  await db.patch('feedbacks', feedbackId, (f) => {
    const at = block ? f.imageIds.indexOf(block.images.at(-1).id) + 1 : 0;
    return { imageIds: f.imageIds.toSpliced(at || f.imageIds.length, 0, ...images.map((i) => i.id)) };
  });
  return images;
}

// Coller : dans la description où l'on vient de cliquer, sinon à la suite du retour ouvert, sinon un nouveau retour dans la branche affichée.
let pasting = false;
export async function pasteImages(files) {
  if (!root?.isConnected) return false;
  if (pasting) return true;
  pasting = true;
  try {
    if (detail) {
      const block = detail.active;
      await detail.addImages(files, block);
      toast(`${files.length > 1 ? `${files.length} captures collées` : 'Capture collée'}${block ? ' dans cette description' : ''}`);
    }
    else await newFeedback(files);
  } finally { pasting = false; }
  return true;
}

function setFilter(value) { filter = value; write(VIEW_KEY, { filter }); }

async function sendList() {
  const n = node();
  const groups = inScope();
  const base = n ? n.depth + 1 : 0;
  const items = groups.flatMap((g) => g.feedbacks.filter((f) => f.status !== 'done')
    .map((feedback) => ({ feedback, label: db.pathOf(g).slice(base).map((x) => x.label).join(' › ') || null })));
  if (!items.length) return toast('Rien à envoyer : aucun retour à faire ici');
  return sendSheet({ project, scope: n ? pathText(n) : 'tous les feedbacks à faire', items });
}

// ---------- Volet 3 : le retour ouvert ----------
function showDrop() {
  detail = null;
  markOpen();
  const n = node() || tree.roots.at(-1);
  $('.detail-pane').innerHTML = `<div class="drop big">
    <p class="empty-title"><kbd>Ctrl</kbd> + <kbd>V</kbd></p>
    <p>Colle une capture pour créer un retour${n ? ` dans « ${esc(n.label)} »` : ''}.</p>
    <label class="btn">${ICON.plus} Choisir des photos<input type="file" data-pick-new accept="image/*" multiple hidden></label></div>`;
}

const shotHtml = (img, url) => `<figure class="shot" data-shot="${img.id}">
  <button class="shot-img" data-act="annotate" data-id="${img.id}" aria-label="Ouvrir et annoter la capture"><img src="${url}" alt=""></button>
  <span class="shot-tools"><button class="split" data-act="split" data-id="${img.id}" aria-label="Séparer cette image" title="Lui donner sa propre description">${ICON.split}</button><button data-act="annotate" data-id="${img.id}" aria-label="Annoter" title="Annoter">${ICON.pen}</button><button data-act="del-img" data-id="${img.id}" aria-label="Supprimer la capture" title="Supprimer la capture">${ICON.x}</button></span></figure>`;

// Une description et toutes ses images.
const blockHtml = (key) => `<section class="shot-block" data-block="${key}" data-id="${key}">
  <button class="grip" data-act="card-menu" data-key="${key}" title="Glisse la carte, ou clique pour choisir">${ICON.grip} Déplacer</button>
  <div class="shot-row"><label class="add-shot">${ICON.plus}<span>Image</span><span class="pc-only tip">Ctrl+V colle ici</span><input type="file" data-pick-block="${key}" accept="image/*" multiple hidden></label></div>
  <button class="join" data-act="join" data-key="${key}">Réunir avec les images du dessus</button></section>`;
const capHtml = '<textarea class="input shot-cap" rows="1" placeholder="Décris ce qu\'on voit" aria-label="Description de ces images"></textarea>';
const build = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

async function openDetail(id, isNew) {
  const f = await db.get('feedbacks', id);
  const readImages = async () => {
    const cur = await db.get('feedbacks', id);
    return (await Promise.all((cur?.imageIds || []).map((i) => db.get('images', i)))).filter(Boolean);
  };
  const firstImages = await readImages(); // lues avant d'afficher : le retour arrive complet, sans clignoter
  const pane = $('.detail-pane');
  const urls = new Map();
  const url = (img) => { if (urls.has(img.id)) URL.revokeObjectURL(urls.get(img.id)); urls.set(img.id, URL.createObjectURL(img.rendered || img.original)); return urls.get(img.id); };
  const old = [OLD_TYPE[f.type], f.priority ? `priorité ${OLD_PRIO[f.priority]}` : ''].filter(Boolean).join(', ');
  pane.innerHTML = `<div class="detail">
    <div class="detail-acts">
      <a class="icon-btn only-phone" href="${scopeHash()}" aria-label="Retour à la liste">${ICON.back}</a>
      <button class="btn ok" data-act="toggle" data-id="${id}"></button>
      <button class="btn" data-act="send-one">${ICON.send} Envoyer</button>
      <button class="icon-btn" data-act="fb-menu" aria-label="Options du retour">${ICON.more}</button>
    </div>
    <textarea class="fb-title" id="fb-title" rows="1" aria-label="Titre du retour">${esc(f.title || '')}</textarea>
    <textarea class="input fb-note" id="fb-note" rows="3" placeholder="Explique le problème ou l'idée. Une ligne par point." aria-label="Notes">${esc(f.note || '')}</textarea>
    <div class="shots"></div>
    <div class="drop"><span class="pc-only"><kbd>Ctrl</kbd> + <kbd>V</kbd> <b>Colle une capture</b> avec sa propre description</span>
      <label class="btn">${ICON.plus} Ajouter des photos<input type="file" id="pick" accept="image/*" multiple hidden></label></div>
    <section class="field"><span class="label">Branche</span><button class="place" data-act="move-one"></button></section>
    <section class="field"><span class="label">Écran concerné</span><div class="screens" role="group" aria-label="Écran concerné"></div></section>
    ${old ? `<p class="muted small">Ancien classement : ${esc(old)}.</p>` : ''}
    <p class="muted small">Tout s'enregistre tout seul.</p>
  </div>`;
  pane.scrollTop = 0;
  const title = pane.querySelector('#fb-title');
  const note = pane.querySelector('#fb-note');
  const shots = pane.querySelector('.shots');
  pane.querySelectorAll('textarea').forEach(grow);

  // Chaque champ modifié attend un court instant, puis est enregistré.
  const waiting = new Map(); // clé → { timer, run }
  const later = (key, run) => { clearTimeout(waiting.get(key)?.timer); waiting.set(key, { run, timer: setTimeout(() => { waiting.delete(key); run(); }, 300) }); };
  const saveText = async () => {
    await db.patch('feedbacks', id, { title: title.value.replace(/\s*\n\s*/g, ' ').trim() || null, note: note.value.split('\n').map((l) => l.trim()).filter(Boolean).join('\n') });
    if (detail === me) { hint(); await load(); renderRows(); }
  };
  const hint = () => { title.placeholder = firstLine(note.value) || 'Titre du retour'; };
  const blocksNow = async () => { await me.flush(); return db.imageBlocks(await readImages()); };

  // Redessine les descriptions en réutilisant les images et les champs déjà affichés :
  // rien ne clignote, la page et le curseur restent à leur place.
  const layout = async (known = null) => {
    const blocks = db.imageBlocks(known || await readImages());
    if (!shots.isConnected) return;
    const focus = document.activeElement;
    const caret = focus?.matches?.('.shot-cap') ? [focus.selectionStart, focus.selectionEnd] : null;
    const y = pane.scrollTop;
    const figures = new Map([...shots.querySelectorAll('.shot')].map((el) => [el.dataset.shot, el]));
    const fields = new Map([...shots.querySelectorAll('.shot-cap')].map((el) => [el.dataset.img, el]));
    shots.replaceChildren(...blocks.map(({ key, images }) => {
      const block = build(blockHtml(key));
      const row = block.querySelector('.shot-row');
      for (const img of images) row.insertBefore(figures.get(img.id) || build(shotHtml(img, url(img))), row.lastElementChild);
      const first = images[0];
      const field = fields.get(first.id) || build(capHtml);
      field.dataset.img = first.id;
      if (!waiting.has(first.id) && field.value.trim() !== (first.caption || '')) field.value = first.caption || '';
      row.after(field);
      return block;
    }));
    shots.querySelectorAll('.shot-cap').forEach(grow);
    if (caret && focus.isConnected) { focus.focus({ preventScroll: true }); focus.setSelectionRange(...caret); }
    pane.scrollTop = y;
    activate(me.active);
  };
  // La description où l'on vient de cliquer reçoit les captures collées.
  const activate = (key) => {
    me.active = shots.querySelector(`[data-block="${key}"]`) ? key : null;
    shots.querySelectorAll('.shot-block').forEach((el) => el.classList.toggle('on', el.dataset.block === key));
  };
  // Remet des images comme elles étaient (Annuler).
  const putBack = async (list) => {
    for (const img of list) await db.patch('images', img.id, { groupId: img.groupId || null, caption: img.caption || '' });
    await layout();
  };
  const saveCap = async (ta) => {
    await db.patch('images', ta.dataset.img, { caption: ta.value.trim() });
    if (detail === me && !title.value.trim() && !note.value.trim()) { await load(); renderRows(); }
  };

  const me = {
    id,
    active: null,
    layout,
    blocks: blocksNow,
    activate,
    typed: (ta) => (ta.dataset.img ? later(ta.dataset.img, () => saveCap(ta)) : later('text', saveText)),
    async flush() {
      const runs = [...waiting.values()];
      waiting.clear();
      for (const { timer, run } of runs) { clearTimeout(timer); await run(); }
    },
    setStatus(status) {
      const b = pane.querySelector('.btn.ok');
      b.setAttribute('aria-pressed', status === 'done');
      b.innerHTML = `${ICON.check} ${status === 'done' ? 'Corrigé' : 'Marquer corrigé'}`;
    },
    async addImages(files, key = null) {
      const block = key ? (await blocksNow()).find((x) => x.key === key) : null;
      const added = await attach(id, files, block);
      await layout();
      const last = shots.querySelector(`[data-shot="${added.at(-1).id}"]`);
      last?.querySelector('img').decode().catch(() => {}).then(() => last.scrollIntoView({ block: 'nearest' }));
      await refresh();
      return added;
    },
    async orderBlocks(keys) {
      const blocks = await blocksNow();
      const order = keys.flatMap((k) => blocks.find((b) => b.key === k)?.images.map((i) => i.id) || []);
      await db.patch('feedbacks', id, (x) => ({ imageIds: [...order, ...x.imageIds.filter((i) => !order.includes(i))] }));
      await layout();
      await refresh();
    },
    async join(key) {
      const blocks = await blocksNow();
      const at = blocks.findIndex((x) => x.key === key);
      if (at < 1) return;
      const [up, down] = [blocks[at - 1], blocks[at]];
      const caption = [up, down].map((x) => (x.images[0].caption || '').trim()).filter(Boolean).join('\n');
      for (const img of down.images) await db.patch('images', img.id, { groupId: up.key, caption: '' });
      await db.patch('images', up.images[0].id, { caption });
      await layout();
      toast('Images réunies', { label: 'Annuler', run: () => putBack([...up.images, ...down.images]) });
    },
    async split(imgId) {
      const block = (await blocksNow()).find((x) => x.images.some((i) => i.id === imgId));
      if (!block || block.images.length < 2) return;
      // La description reste avec le groupe ; l'image séparée passe juste en dessous.
      const [first, second] = block.images;
      if (first.id === imgId) await db.patch('images', second.id, { caption: first.caption || '' });
      await db.patch('images', imgId, { groupId: db.uid(), caption: '' });
      const last = block.images.at(-1).id;
      if (last !== imgId) await db.patch('feedbacks', id, (x) => { const ids = x.imageIds.filter((i) => i !== imgId); return { imageIds: ids.toSpliced(ids.indexOf(last) + 1, 0, imgId) }; });
      await layout();
      await refresh();
      toast('Image séparée');
    },
    async annotate(imgId) {
      const img = await db.get('images', imgId);
      if (!img) return;
      const res = await openAnnotator(img.original, img.shapes || [], img.crop || null);
      if (!res) return;
      const fresh = await db.patch('images', imgId, { shapes: res.shapes, crop: res.crop, rendered: res.rendered });
      const el = shots.querySelector(`[data-shot="${imgId}"] img`);
      if (fresh && el) el.src = url(fresh);
      dropThumb(imgId);
    },
    async removeImage(imgId) {
      const block = (await blocksNow()).find((x) => x.images.some((i) => i.id === imgId));
      const before = await db.get('feedbacks', id);
      if (!block || !before) return;
      const img = block.images.find((i) => i.id === imgId);
      const at = before.imageIds.indexOf(imgId);
      // La description passe à l'image suivante du groupe.
      const heir = block.images[0].id === imgId && block.images[1] ? block.images[1].id : null;
      if (heir) await db.patch('images', heir, { caption: img.caption || '', groupId: block.key });
      await db.patch('feedbacks', id, (x) => ({ imageIds: x.imageIds.filter((i) => i !== imgId) }));
      await db.del('images', imgId);
      await layout();
      await refresh();
      toast('Photo supprimée', {
        label: 'Annuler',
        run: async () => {
          if (detail === me) await me.flush();
          const now = heir ? await db.get('images', heir) : null;
          await db.put('images', now ? { ...img, caption: now.caption } : img);
          if (now) await db.patch('images', heir, { caption: '' });
          const back = await db.patch('feedbacks', id, (x) => ({ imageIds: x.imageIds.toSpliced(at, 0, imgId) }));
          if (!back) await db.put('feedbacks', before); // le retour, devenu vide, avait été supprimé en sortant
          await layout();
          await refresh();
        },
      });
    },
    refreshPlace() {
      pane.querySelector('.detail-acts a').href = scopeHash();
      pane.querySelector('.place').innerHTML = `${ICON.branch}<span>${esc(pathText(nodeOf(id)))}</span><b>Changer</b>`;
    },
    async refreshScreens() {
      const cur = await db.get('feedbacks', id);
      // Un écran retiré de la liste du projet reste visible sur le retour qui l'utilise.
      const names = [...new Set([...(project.screens || []), ...(cur?.screen ? [cur.screen] : [])])];
      pane.querySelector('.screens').innerHTML = `${names.map((s) => `<button class="screen-chip" data-act="screen" data-s="${esc(s)}" aria-pressed="${cur?.screen === s}">${esc(s)}</button>`).join('')}
        <button class="screen-chip add-screen" data-act="add-screen">${ICON.plus} Écran</button>`;
    },
    async setScreen(name) {
      await db.patch('feedbacks', id, (x) => ({ screen: x.screen === name ? null : name }));
      await refresh();
      await me.refreshScreens();
    },
    async addScreen() {
      const name = await sheet({
        title: 'Nouvel écran',
        body: `<p class="muted">Un écran de ${esc(project.name)}, par exemple Accueil, Minuteur ou Réglages. Il sera proposé pour tous les retours du projet.</p>
          <input class="input" name="name" maxlength="40" placeholder="ex. Minuteur" autocomplete="off">`,
        actions: [{ label: 'Annuler', value: null }, { label: 'Ajouter', kind: 'primary', value: (fm) => fm.name.value.trim() || null }],
      });
      if (!name) return;
      const known = (project.screens || []).find((x) => x.toLowerCase() === name.toLowerCase());
      if (!known) await db.patch('projects', project.id, (p) => ({ screens: [...(p.screens || []), name] }));
      await db.patch('feedbacks', id, { screen: known || name });
      await refresh();
      await me.refreshScreens();
    },
    async send() {
      await me.flush();
      const fresh = await db.get('feedbacks', id);
      if (isEmpty(fresh)) return toast('Ajoute une note ou une capture avant d\'envoyer');
      return sendSheet({ project, scope: pathText(nodeOf(id)), items: [{ feedback: fresh, label: null }] });
    },
  };
  detail = me;
  await layout(firstImages);
  pane.querySelector('.detail').addEventListener('pointerdown', (e) => activate(e.target.closest('.shot-block')?.dataset.block || null));
  pane.querySelector('.detail').addEventListener('focusin', (e) => { const b = e.target.closest('.shot-block'); if (b) activate(b.dataset.block); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); note.focus(); } });
  hint();
  me.setStatus(f.status);
  me.refreshPlace();
  await me.refreshScreens();
  markOpen();
  root.querySelector('.fb-card.open')?.scrollIntoView({ block: 'nearest' });
  if (isNew) title.focus({ preventScroll: true });
}

// Pour les navigateurs qui ne font pas grandir les champs tout seuls.
const GROWS = CSS.supports('field-sizing', 'content');
function grow(ta) { if (GROWS) return; ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; }

// ---------- Événements ----------
const ACTIONS = {
  fold: (t) => { const s = new Set(read(FOLD_KEY, [])); if (!s.delete(t.dataset.id)) s.add(t.dataset.id); write(FOLD_KEY, [...s]); renderTree(); },
  'add-sub': (t) => addBranch(tree.nodes.get(t.dataset.id)),
  'add-branch': () => addBranch(null),
  'node-menu': () => nodeMenu(node()),
  'project-menu': projectMenu,
  new: () => newFeedback(),
  'send-list': async () => { await flushDetail(); await load(); await sendList(); },
  filter: (t) => { setFilter(t.dataset.f); renderHead(); renderRows(); },
  toggle: async (t) => { await flushDetail(); await toggle(t.dataset.id || t.closest('.fb-card').dataset.id); },
  'send-one': () => detail.send(),
  'fb-menu': async () => { await flushDetail(); await feedbackMenu(detail.id); },
  'move-one': async () => { await flushDetail(); await moveFeedback(detail.id); },
  annotate: (t) => detail.annotate(t.dataset.id),
  'card-menu': (t) => cardMenu(t.dataset.key),
  join: (t) => detail.join(t.dataset.key),
  split: (t) => detail.split(t.dataset.id),
  'del-img': (t) => detail.removeImage(t.dataset.id),
  screen: (t) => detail.setScreen(t.dataset.s),
  'add-screen': () => detail.addScreen(),
};
function onClick(e) {
  const t = e.target.closest('[data-act]');
  if (t) ACTIONS[t.dataset.act]?.(t);
}
function onInput(e) {
  if (e.target.id === 'q') { query = e.target.value; renderRows(); } else if (e.target.matches('.detail textarea')) { grow(e.target); detail?.typed(e.target); }
}
async function onChange(e) {
  if (e.target.type !== 'file' || !e.target.files.length) return;
  const files = [...e.target.files];
  e.target.value = '';
  const block = e.target.dataset.pickBlock;
  if (e.target.id !== 'pick' && !block) { await newFeedback(files); return; }
  const added = await detail.addImages(files, block);
  if (added.length === 1) detail.annotate(added[0].id);
}

// Flèches haut et bas : passer d'un retour à l'autre.
document.addEventListener('keydown', (e) => {
  if (!root?.isConnected || !['ArrowUp', 'ArrowDown'].includes(e.key) || e.target.closest('input, textarea') || document.querySelector('.sheet, .annot')) return;
  const ids = shown().flatMap((g) => g.list.map((f) => f.id));
  const next = ids[ids.indexOf(detail?.id) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  location.replace(`#/f/${next}`);
});
