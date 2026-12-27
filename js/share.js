// Construit le message pour Claude et l'envoie via le menu de partage Android.
import * as db from './db.js';
import { COLOR_PRIO } from './annotate.js';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

// items : [{ feedback, label }] (label = "Feedback v1 › v1.02" ou null), dans l'ordre de la liste
// target : 'chat' (nouvelle discussion Claude) ou 'code' (session Claude Code sur le dépôt de l'app)
// stamp : ajouté au nom des captures, pour ne pas les confondre avec celles d'un ancien envoi dans la galerie.
// known : Claude connaît déjà le projet et la méthode → texte court, sans la présentation.
export async function buildMessage({ project, scope, items, target = 'chat', known = false, stamp = '' }) {
  const files = [];
  let colorCode = false;
  const n = items.length;
  const what = n > 1 ? `ces ${n} feedbacks` : 'ce feedback';
  const lines = [];
  const where = `${project.name}${scope ? `, ${scope}` : ''}`;
  if (known) {
    lines.push(target === 'code'
      ? `Nouveaux feedbacks à corriger (${where}). Même méthode que d'habitude.`
      : `Autres retours sur ${project.name}${scope ? ` (${scope})` : ''} :`);
  } else if (target === 'code') {
    lines.push(`Projet : ${project.name}${scope ? ` (${scope})` : ''}`);
    if (project.repo) lines.push(`Dépôt GitHub : ${project.repo}`);
    lines.push(`Tu travailles dans le code de cette app. Corrige ${what}.`);
    lines.push('Pour chaque feedback :');
    lines.push('- trouve le code concerné et corrige-le ;');
    lines.push('- vérifie que le reste de l\'app marche toujours ;');
    lines.push('- si le point n\'est pas clair, pose-moi la question avant de modifier.');
  } else {
    lines.push(`Je teste mon app « ${project.name} »${scope ? ` (${scope})` : ''} et j'ai noté ${n > 1 ? `${n} retours` : 'un retour'}.`);
    lines.push(`Aide-moi à corriger ${what}. Pour chacun, explique la cause probable et la correction à faire.`);
  }
  const headerEnd = lines.length;
  for (const [i, { feedback: f, label }] of items.entries()) {
    const num = i + 1;
    const tags = [f.screen ? `écran ${f.screen}` : null, label ? `branche ${label}` : null].filter(Boolean);
    // Avec un nom, toute la note devient des points ; sinon le premier point sert de titre.
    const noteLines = (f.note || '').trim().split('\n').filter((l) => l.trim());
    const title = (f.title || '').trim();
    const head = title || noteLines[0];
    const rest = title ? noteLines : noteLines.slice(1);
    lines.push('');
    lines.push(`${num}. ${tags.length ? `[${tags.join(' · ')}] ` : ''}${head || '(pas de note, voir les captures)'}`);
    for (const r of rest) lines.push(`   - ${r.trim()}`);
    // Une ligne par description, avec toutes ses images.
    const images = (await Promise.all(f.imageIds.map((x) => db.get('images', x)))).filter(Boolean);
    const shots = [];
    let k = 0;
    for (const block of db.imageBlocks(images)) {
      const names = block.images.map((img) => {
        if ((img.shapes || []).some((x) => COLOR_PRIO[x.color])) colorCode = true;
        const blob = img.rendered || img.original;
        const type = EXT[blob.type] ? blob.type : 'image/jpeg';
        k += 1;
        const name = `fb${num}-img${k}${stamp ? `-${stamp}` : ''}.${EXT[type]}`;
        files.push(new File([blob], name, { type }));
        return name;
      });
      shots.push({ names: names.join(', '), caption: (block.images[0].caption || '').trim().replace(/\s*\n\s*/g, '\n     ') });
    }
    if (shots.some((x) => x.caption)) {
      lines.push('   Captures :');
      for (const x of shots) lines.push(`   - ${x.names}${x.caption ? ` : ${x.caption}` : ''}`);
    } else if (shots.length) lines.push(`   Captures : ${shots.map((x) => x.names).join(', ')}`);
  }
  const extra = [];
  if (files.length && !known) extra.push('Les captures sont jointes, nommées dans l\'ordre des numéros (fb1-img1…).');
  if (colorCode) extra.push('Sur les captures, la couleur des annotations indique l\'importance : rouge = haute, orange = moyenne, vert = basse.');
  lines.splice(headerEnd, 0, ...extra);
  if (target === 'code' && known) {
    lines.push('');
    lines.push('À la fin, donne-moi les numéros corrigés.');
  } else if (target === 'code') {
    lines.push('');
    lines.push('À la fin : fais un commit par feedback (avec son numéro dans le message), puis donne-moi la liste des numéros corrigés pour que je les passe en « Corrigé » dans Fastback.');
  }
  return { text: lines.join('\n'), files };
}

// Chrome refuse un partage de plus de 10 fichiers (ou trop lourd) : on découpe en parties.
const MAX_FILES = 10;
const MAX_BYTES = 40 * 1024 * 1024;
export function splitFiles(files) {
  const parts = [];
  let size = 0;
  for (const f of files) {
    const last = parts[parts.length - 1];
    if (!last || last.length >= MAX_FILES || size + f.size > MAX_BYTES) { parts.push([f]); size = f.size; }
    else { last.push(f); size += f.size; }
  }
  return parts;
}

// Partage une partie des images. Avec des images, beaucoup d'apps (dont Claude) ignorent
// le texte partagé : avec copyText, on le copie aussi, pour pouvoir le coller dans le message.
// Renvoie { status: 'shared' | 'cancelled' | 'failed', copied }
export async function shareImages({ text, files, copyText }) {
  const copying = copyText
    ? navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false)
    : Promise.resolve(false);
  let status = 'failed';
  try {
    const data = [{ text, files }, { files }].find((d) => navigator.canShare?.(d));
    if (data) {
      await navigator.share(data);
      status = 'shared';
    }
  } catch (e) {
    if (e.name === 'AbortError') status = 'cancelled';
  }
  return { status, copied: await copying };
}

// Partage du texte seul. Renvoie 'shared' | 'copied' | 'cancelled' | 'failed'
export async function shareText(text) {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
