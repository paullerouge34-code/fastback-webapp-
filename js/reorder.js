// Déplacer un élément (un retour de la liste, ou une carte image + texte) : on le soulève, on le glisse, on le lâche.
// - Dans sa liste : il change d'ordre, ou de groupe s'il passe sous un autre titre.
// - Sur une cible (une branche, un retour…) : onMove décide quoi faire.
// - Sur la corbeille, s'il y en a une : il est supprimé.
// Au doigt, il faut maintenir un instant. À la souris, il suffit de tirer.
// Un appui long sans bouger appelle onHold (menu rapide).
const LONG_PRESS = 420;
const MOVE_CANCEL = 10;
const MOUSE_START = 6;

let active = false;
export const isDragging = () => active;

// list : la zone qui contient les groupes (`stackSel`) et leurs éléments (`itemSel`, avec data-id)
// targetSel : ce sur quoi on peut lâcher, en plus de la liste. grip : poignée qui part sans attendre, même au doigt
// canStart(e) : faux pour laisser vivre un champ ou un bouton. onDelete : absent = pas de corbeille
// onLift(card, ph, y) : peut renvoyer { width, offsetX, offsetY } pour un élément qui change de taille
// scrollers() : les zones qui défilent quand on approche de leur bord
// makeDock(id) : panneau des branches, pour les écrans où elles ne sont pas visibles (ou null)
export function enableReorder(list, { itemSel, stackSel, targetSel = '[data-drop]', grip = null, canStart, onPlace, onMove, onDelete, onHold, onHover, onLift, onEnd, scrollers, makeDock }) {
  let press = null; // { x, y, card, mouse, timer }
  let drag = null;
  let suppressClick = false;

  const cardsOf = (stack) => [...stack.querySelectorAll(':scope > [data-id]')];
  const idsOf = (stack) => cardsOf(stack).map((c) => c.dataset.id);

  list.addEventListener('contextmenu', (e) => { if ((active || (press && !press.mouse)) && e.target.closest(itemSel)) e.preventDefault(); });
  list.addEventListener('click', (e) => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
  }, true);
  // Sur ordinateur, le navigateur ferait glisser le lien ou l'image à la place du retour.
  list.addEventListener('dragstart', (e) => e.preventDefault());

  const onTouchMove = (e) => { if (drag) e.preventDefault(); };

  list.addEventListener('pointerdown', (e) => {
    const card = e.target.closest(itemSel);
    if (!card || e.button > 0 || drag || (canStart && !canStart(e))) return;
    press = { x: e.clientX, y: e.clientY, card, mouse: e.pointerType === 'mouse' || !!(grip && e.target.closest(grip)), timer: setTimeout(begin, LONG_PRESS) };
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
    document.addEventListener('keydown', onKey);
    document.addEventListener('touchmove', onTouchMove, { passive: false });
  });

  function begin() {
    const { card, x, y } = press;
    clearTimeout(press.timer);
    press.timer = null;
    if (!card.isConnected) return cleanup();
    if (!press.mouse) navigator.vibrate?.(12);
    active = true;
    suppressClick = true;
    const r = card.getBoundingClientRect();
    const stack = card.parentElement;
    const startIds = idsOf(stack).join();
    const ph = document.createElement('div');
    ph.className = 'drag-placeholder';
    ph.style.height = `${r.height}px`;
    card.before(ph);
    card.classList.add('lifted');
    Object.assign(card.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, transformOrigin: `${x - r.left}px ${y - r.top}px` });
    const size = onLift?.(card, ph, y);
    if (size) { card.style.width = `${size.width}px`; card.style.transformOrigin = `${size.offsetX}px ${size.offsetY}px`; ph.style.height = `${card.offsetHeight}px`; }
    const trash = document.createElement('div');
    trash.className = 'drag-trash';
    trash.hidden = !onDelete;
    trash.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg><span>Lâche ici pour supprimer</span>';
    document.body.appendChild(trash);
    const dock = makeDock?.(card.dataset.id) || null;
    if (dock) { dock.style.bottom = `${trash.offsetHeight}px`; document.body.appendChild(dock); }
    drag = { card, ph, stack, startIds, trash, dock, target: null, hover: null, offsetX: size?.offsetX ?? x - r.left, offsetY: size?.offsetY ?? y - r.top, startX: x, startY: y, x, y, moved: false };
    drag.raf = requestAnimationFrame(autoScroll);
  }

  const floor = () => (onDelete ? drag.trash.getBoundingClientRect().top : innerHeight);
  const overTrash = (y) => !!onDelete && y > floor();

  function setTarget(el) {
    if (el === drag.target) return;
    drag.target?.classList.remove('drop-on');
    drag.target = el;
    el?.classList.add('drop-on');
    drag.card.classList.toggle('over-branch', !!el);
    clearTimeout(drag.hover);
    if (el) drag.hover = setTimeout(() => onHover?.(el), 700);
  }

  function place() {
    const { card, dock, ph, x, y } = drag;
    card.style.left = `${x - drag.offsetX}px`;
    card.style.top = `${y - drag.offsetY}px`;
    const trashing = overTrash(y);
    drag.trash.classList.toggle('over', trashing);
    card.classList.toggle('to-delete', trashing);
    // Panneau des branches : il s'ouvre quand on touche le bord droit, et se replie quand on revient.
    if (dock) {
      const open = dock.classList.contains('open');
      const left = dock.getBoundingClientRect().left;
      const armed = Math.hypot(x - drag.startX, y - drag.startY) > 24;
      if (!open && armed && x > left - 4 && !trashing) dock.classList.add('open');
      else if (open && x < innerWidth - dock.offsetWidth - 14) dock.classList.remove('open');
    }
    const under = trashing ? null : document.elementFromPoint(x, y);
    setTarget(under?.closest(targetSel) || null);
    if (trashing || drag.target || !under || !list.contains(under)) return;
    // Le titre d'une sous-branche compte avec les retours qui le suivent.
    const stacks = [...list.querySelectorAll(stackSel)];
    const topOf = (s) => (s.previousElementSibling?.matches('.group-h') ? s.previousElementSibling : s).getBoundingClientRect().top;
    const stack = stacks.filter((s) => topOf(s) <= y).at(-1) || stacks[0];
    const next = cardsOf(stack).find((c) => { if (c === card) return false; const b = c.getBoundingClientRect(); return y < b.top + b.height / 2; });
    if (next) { if (ph.nextElementSibling !== next) next.before(ph); } else if (stack.lastElementChild !== ph) stack.append(ph);
  }

  function autoScroll() {
    if (!drag) return;
    const { x, y } = drag;
    const zone = [drag.dock?.classList.contains('open') ? drag.dock : null, ...scrollers()].find((s) => {
      const b = s?.getBoundingClientRect();
      return b && b.width && x >= b.left && x <= b.right;
    });
    if (zone && drag.moved) {
      const b = zone.getBoundingClientRect();
      const bottom = Math.min(b.bottom, floor());
      if (y < b.top + 40) zone.scrollBy(0, -8);
      else if (y > bottom - 50 && y < bottom) zone.scrollBy(0, 8);
      place();
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function onPointerMove(e) {
    const far = press ? Math.hypot(e.clientX - press.x, e.clientY - press.y) : 0;
    if (!drag && press?.timer && press.mouse && far > MOUSE_START) begin();
    if (drag) {
      e.preventDefault();
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (far > 3) drag.moved = true;
      if (drag.moved) place();
    } else if (press?.timer && !press.mouse && far > MOVE_CANCEL) cleanup();
  }

  function onUp(e) {
    if (!drag) return cleanup();
    if (drag.moved) { drag.x = e.clientX; drag.y = e.clientY; place(); }
    const { card, moved, stack, startIds, target } = drag;
    const id = card.dataset.id;
    const deleting = moved && overTrash(e.clientY);
    if (deleting || target) drag.ph.remove();
    restore(stack, startIds, deleting || !!target);
    cleanup();
    if (deleting) { card.remove(); onDelete(id); return; }
    if (target) { onMove(id, target); return; }
    const now = card.parentElement;
    if (now !== stack || idsOf(now).join() !== startIds) onPlace(id, now.dataset.node, idsOf(now));
    else if (!moved) onHold?.(id);
  }

  function onCancel() {
    if (drag) { drag.ph.remove(); restore(drag.stack, drag.startIds, true); }
    cleanup();
  }
  function onKey(e) { if (e.key === 'Escape' && drag) { e.preventDefault(); onCancel(); } }

  // back : remet le retour à sa place de départ ; sinon il prend celle de l'espace vide.
  function restore(stack, startIds, back) {
    const { card, ph, trash, dock } = drag;
    cancelAnimationFrame(drag.raf);
    clearTimeout(drag.hover);
    setTarget(null);
    clearTimeout(drag.hover);
    if (back) {
      const order = startIds.split(',');
      const after = order.slice(order.indexOf(card.dataset.id) + 1);
      stack.insertBefore(card, cardsOf(stack).find((c) => after.includes(c.dataset.id)) || null);
    } else ph.replaceWith(card);
    card.classList.remove('lifted', 'to-delete', 'over-branch');
    card.style.position = card.style.left = card.style.top = card.style.width = card.style.transformOrigin = '';
    trash.remove();
    dock?.remove();
    onEnd?.(card);
  }

  function cleanup() {
    if (press?.timer) clearTimeout(press.timer);
    press = null;
    drag = null;
    active = false;
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('touchmove', onTouchMove);
    // Laisse passer le clic « fantôme » éventuel après un glisser, puis réactive les clics.
    setTimeout(() => { suppressClick = false; }, 350);
  }
}
