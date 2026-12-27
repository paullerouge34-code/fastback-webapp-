// Stockage local (IndexedDB). Les données restent sur le téléphone.
const DB_NAME = 'fastback';
const DB_VERSION = 1;
const STORES = {
  projects: [],
  branches: ['projectId'],
  sessions: ['branchId'],
  feedbacks: ['sessionId'],
  images: ['feedbackId'],
};

let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, indexes] of Object.entries(STORES)) {
        if (db.objectStoreNames.contains(name)) continue;
        const store = db.createObjectStore(name, { keyPath: 'id' });
        for (const idx of indexes) store.createIndex(idx, idx);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(store, mode = 'readonly') {
  const db = await open();
  return db.transaction(store, mode).objectStore(store);
}

export function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
}

export async function get(store, id) {
  return wrap((await tx(store)).get(id));
}

export async function put(store, value) {
  await wrap((await tx(store, 'readwrite')).put(value));
  return value;
}

// Change quelques champs en relisant la fiche dans la même transaction : deux écrans
// ouverts en même temps ne s'écrasent pas, et une fiche supprimée n'est pas recréée.
// Renvoie la fiche à jour, ou null si elle n'existe plus.
export async function patch(store, id, change) {
  const s = await tx(store, 'readwrite');
  return new Promise((resolve, reject) => {
    const read = s.get(id);
    read.onerror = () => reject(read.error);
    read.onsuccess = () => {
      if (!read.result) return resolve(null);
      const value = { ...read.result, ...(typeof change === 'function' ? change(read.result) : change) };
      const write = s.put(value);
      write.onsuccess = () => resolve(value);
      write.onerror = () => reject(write.error);
    };
  });
}

export async function del(store, id) {
  return wrap((await tx(store, 'readwrite')).delete(id));
}

export async function all(store) {
  return wrap((await tx(store)).getAll());
}

export async function by(store, index, value) {
  return wrap((await tx(store)).index(index).getAll(value));
}

// --- Requêtes métier ---
//
// L'arbre d'un projet : des branches (« Feedback v1 », dans `branches`), puis des sous-branches
// à l'infini (dans `sessions`). Une sous-branche garde `branchId`, sa branche du haut, et `parentId`,
// la sous-branche qui la contient. Sans `parentId`, elle est juste sous la branche : c'est le cas de
// toutes les sessions créées avant la version 3.0, qui n'ont donc pas eu besoin d'être converties.
// `feedback.sessionId` est l'identifiant de la branche ou sous-branche qui le contient.

export async function listProjects() {
  return (await all('projects')).sort((a, b) => b.createdAt - a.createdAt);
}

export async function createProject(name) {
  const project = await put('projects', { id: uid(), name, createdAt: Date.now() });
  await createBranch(project.id);
  return project;
}

export async function listBranches(projectId) {
  return (await by('branches', 'projectId', projectId)).sort((a, b) => a.version - b.version);
}

const nextOf = (list, key) => Math.max(0, ...list.map((x) => x[key] || 0)) + 1;

export async function createBranch(projectId, name = null) {
  const version = nextOf(await listBranches(projectId), 'version');
  return put('branches', { id: uid(), projectId, version, ...(name ? { name } : {}), createdAt: Date.now() });
}

// Ordre choisi par l'utilisateur (appui long + glisser), sinon ordre de création.
export const feedbackOrder = (f) => f.order ?? f.createdAt;

// Nom affiché : le nom choisi par Paul, sinon le numéro automatique.
const labelOf = (rec, auto) => (rec.name || '').trim() || auto;

// Arbre complet d'un projet. Renvoie { roots, nodes } ; `nodes` (Map) est dans l'ordre d'affichage.
// Un nœud : { id, kind, rec, parent, children, depth, number, auto, label, feedbacks, todo, total }.
export async function projectTree(projectId) {
  const [branches, sessions, feedbacks] = await Promise.all([listBranches(projectId), all('sessions'), all('feedbacks')]);
  const owned = new Set(branches.map((b) => b.id));
  const mine = sessions.filter((s) => owned.has(s.branchId)).sort((a, b) => a.number - b.number || a.createdAt - b.createdAt);
  const ids = new Set(mine.map((s) => s.id));
  const kids = new Map();
  for (const s of mine) {
    const key = s.parentId && ids.has(s.parentId) ? s.parentId : s.branchId;
    kids.set(key, [...(kids.get(key) || []), s]);
  }
  const nodes = new Map();
  const add = (kind, rec, parent) => {
    const number = kind === 'branch' ? `v${rec.version}` : `${parent.number}.${kind === 'session' && !parent.parent ? String(rec.number).padStart(2, '0') : rec.number}`;
    const auto = kind === 'branch' ? `Feedback ${number}` : number;
    const node = { id: rec.id, kind, rec, parent, children: [], depth: parent ? parent.depth + 1 : 0, number, auto, label: labelOf(rec, auto), feedbacks: [], todo: 0, total: 0 };
    nodes.set(node.id, node);
    parent?.children.push(node);
    for (const s of kids.get(rec.id) || []) if (!nodes.has(s.id)) add('session', s, node);
    return node;
  };
  const roots = branches.map((b) => add('branch', b, null));
  // Sécurité : une sous-branche mal reliée se range sous sa branche au lieu de disparaître.
  for (const s of mine) if (!nodes.has(s.id)) add('session', s, nodes.get(s.branchId));
  for (const f of feedbacks) nodes.get(f.sessionId)?.feedbacks.push(f);
  for (const n of [...nodes.values()].reverse()) {
    n.feedbacks.sort((a, b) => feedbackOrder(a) - feedbackOrder(b));
    n.total += n.feedbacks.length;
    n.todo += n.feedbacks.filter((f) => f.status !== 'done').length;
    if (n.parent) { n.parent.total += n.total; n.parent.todo += n.todo; }
  }
  return { roots, nodes };
}

// Le nœud et tout ce qu'il contient, dans l'ordre d'affichage.
export const subtree = (node) => [node, ...node.children.flatMap(subtree)];

// De la branche du haut jusqu'au nœud.
export const pathOf = (node) => (node ? [...pathOf(node.parent), node] : []);

// Nombre de branches et de feedbacks de chaque projet, pour l'accueil et la liste des projets.
export async function overview() {
  const [projects, branches, sessions, feedbacks] = await Promise.all([listProjects(), all('branches'), all('sessions'), all('feedbacks')]);
  const owner = new Map(branches.map((b) => [b.id, b.projectId]));
  for (const s of sessions) owner.set(s.id, owner.get(s.branchId));
  const count = new Map(projects.map((p) => [p.id, { project: p, branches: 0, total: 0, todo: 0 }]));
  for (const projectId of owner.values()) { const c = count.get(projectId); if (c) c.branches += 1; }
  for (const f of feedbacks) {
    const c = count.get(owner.get(f.sessionId));
    if (c) { c.total += 1; if (f.status !== 'done') c.todo += 1; }
  }
  return [...count.values()];
}

export async function projectOfNode(nodeId) {
  const session = await get('sessions', nodeId);
  const branch = await get('branches', session ? session.branchId : nodeId);
  return branch ? get('projects', branch.projectId) : null;
}

const childNumber = (parent) => nextOf(parent.children.map((c) => c.rec), 'number');
export const nextNumber = (parent) => `${parent.number}.${parent.parent ? childNumber(parent) : String(childNumber(parent)).padStart(2, '0')}`;
const place = (parent) => (parent.kind === 'branch' ? { branchId: parent.id, parentId: null } : { branchId: parent.rec.branchId, parentId: parent.id });

export async function createSubBranch(parent, name = null) {
  return put('sessions', { id: uid(), ...place(parent), number: childNumber(parent), ...(name ? { name } : {}), createdAt: Date.now() });
}

export const renameNode = (node, name) => patch(node.kind === 'branch' ? 'branches' : 'sessions', node.id, { name: name || null });

// Range une sous-branche, avec tout ce qu'elle contient, dans une autre branche du projet.
export async function moveNode(node, target) {
  const spot = place(target);
  await patch('sessions', node.id, { ...spot, number: childNumber(target) });
  for (const n of subtree(node).slice(1)) await patch('sessions', n.id, { branchId: spot.branchId });
}

export async function deleteNode(node) {
  for (const n of subtree(node).reverse()) {
    for (const f of n.feedbacks) await deleteFeedback(f.id);
    await del(n.kind === 'branch' ? 'branches' : 'sessions', n.id);
  }
}

export async function deleteProject(id) {
  for (const root of (await projectTree(id)).roots) await deleteNode(root);
  await del('projects', id);
}

export async function reorderFeedbacks(ids) {
  for (const [i, id] of ids.entries()) await patch('feedbacks', id, { order: i });
}

export async function createFeedback(nodeId) {
  return put('feedbacks', {
    id: uid(), sessionId: nodeId, note: '', status: 'todo', imageIds: [], createdAt: Date.now(), order: Date.now(),
  });
}

// Fait passer des images d'un retour à un autre, d'un seul bloc : en cas de coupure, rien n'est perdu.
// order : l'ordre voulu dans le retour d'arrivée (les images absentes de cette liste vont à la fin).
export async function moveImages(from, to, ids, order = null) {
  const t = (await open()).transaction(['feedbacks', 'images'], 'readwrite');
  const feedbacks = t.objectStore('feedbacks');
  const images = t.objectStore('images');
  const change = (store, id, fn) => { const q = store.get(id); q.onsuccess = () => { if (q.result) store.put({ ...q.result, ...fn(q.result) }); }; };
  const rank = (id) => { const i = order ? order.indexOf(id) : -1; return i < 0 ? Infinity : i; };
  change(feedbacks, from, (f) => ({ imageIds: f.imageIds.filter((i) => !ids.includes(i)) }));
  change(feedbacks, to, (f) => {
    const all = [...f.imageIds.filter((i) => !ids.includes(i)), ...ids];
    return { imageIds: order ? all.map((id, i) => [id, i]).sort((a, b) => (rank(a[0]) - rank(b[0])) || a[1] - b[1]).map((x) => x[0]) : all };
  });
  for (const id of ids) change(images, id, () => ({ feedbackId: to }));
  return new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error); });
}

export async function deleteFeedback(id) {
  for (const img of await by('images', 'feedbackId', id)) await del('images', img.id);
  await del('feedbacks', id);
}

// Titre d'un feedback : son nom s'il en a un, sinon la première ligne de la note.
export function feedbackTitle(f) {
  return (f.title || '').trim() || (f.note || '').trim().split('\n')[0];
}

// Les images d'un feedback, réunies par description. Des images qui partagent la même description ont
// le même `groupId` (l'identifiant de la première) ; sans `groupId`, une image est seule avec la sienne.
// La description est dans `caption` de la première image du groupe.
export function imageBlocks(images) {
  const blocks = new Map();
  for (const img of images) {
    const key = img.groupId || img.id;
    if (!blocks.has(key)) blocks.set(key, { key, images: [] });
    blocks.get(key).images.push(img);
  }
  return [...blocks.values()];
}
