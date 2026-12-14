/**
 * Перестановка проектов в боковой панели: мышью сразу, пальцем после долгого нажатия.
 * Проект встаёт до или после того, на который его бросили, рядом с ним по вложенности.
 * Перетаскивание задач на проекты (dnd.ts) идёт своими событиями и не мешает.
 */
import { haptic } from '../platform.ts';

/** Сколько держать палец на проекте, чтобы взять его. */
const HOLD_MS = 450;
/** Насколько сдвинуть мышь или палец, чтобы это считалось движением, а не щелчком. */
const SLOP = 6;

export type ProjectDrop = (id: string, target: { id: string; where: 'before' | 'after' }) => void;

/** Последний конец перетаскивания: щелчок сразу после него не открывает проект. */
let lastDragEnd = 0;

export function justDragged(): boolean {
  return Date.now() - lastDragEnd < 400;
}

export function startProjectPress(e: React.PointerEvent<HTMLElement>, id: string, drop: ProjectDrop): void {
  if (e.button !== 0 || !e.isPrimary) return;
  // Иначе браузер на первом сдвиге мыши начинает своё перетаскивание текста ссылки и отменяет наше
  // (pointercancel). Палец так не трогаем: отмена по умолчанию у касания выключила бы прокрутку.
  if (e.pointerType === 'mouse') e.preventDefault();
  const source = e.currentTarget;
  const x0 = e.clientX;
  const y0 = e.clientY;
  const touch = e.pointerType !== 'mouse';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const quit = () => {
    clearTimeout(timer);
    document.removeEventListener('pointermove', watch);
    document.removeEventListener('pointerup', quit);
    document.removeEventListener('pointercancel', quit);
  };
  // До начала перетаскивания: мышь начинает его сдвигом, палец — долгим нажатием без сдвига (иначе это прокрутка).
  const watch = (m: PointerEvent) => {
    if (Math.abs(m.clientX - x0) < SLOP && Math.abs(m.clientY - y0) < SLOP) return;
    quit();
    if (!touch) begin(m.clientX, m.clientY);
  };
  const begin = (x: number, y: number) => {
    quit();
    drag(source, id, x, y, drop);
  };
  document.addEventListener('pointermove', watch);
  document.addEventListener('pointerup', quit);
  document.addEventListener('pointercancel', quit);
  if (touch) {
    timer = setTimeout(() => {
      haptic('medium');
      begin(x0, y0);
    }, HOLD_MS);
  }
}

function drag(source: HTMLElement, id: string, x: number, y: number, drop: ProjectDrop): void {
  const rect = source.getBoundingClientRect();
  const ghost = source.cloneNode(true) as HTMLElement;
  ghost.classList.add('drag-ghost', 'nav-ghost');
  Object.assign(ghost.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, margin: '0', zIndex: '50', pointerEvents: 'none' });
  document.body.appendChild(ghost);
  source.classList.add('drag-source');
  document.body.classList.add('dragging-project');
  const scroller = source.closest('.sidebar');
  const dy = y - rect.top;
  let marked: Element | null = null;
  let target: { id: string; where: 'before' | 'after' } | null = null;
  let moved = false;

  const unmark = () => {
    marked?.classList.remove('drop-before', 'drop-after');
    marked = null;
  };
  const locate = (cx: number, cy: number) => {
    unmark();
    target = null;
    const row = document.elementFromPoint(cx, cy)?.closest<HTMLElement>('.nav-item[data-project]');
    if (!row || row === source || row.dataset.shared) return;
    const r = row.getBoundingClientRect();
    const where = cy < r.top + r.height / 2 ? 'before' : 'after';
    target = { id: row.dataset.project!, where };
    marked = row;
    row.classList.add(`drop-${where}`);
  };
  const move = (e: PointerEvent) => {
    if (Math.abs(e.clientY - y) > SLOP) moved = true;
    ghost.style.top = `${e.clientY - dy}px`;
    if (scroller) {
      const s = scroller.getBoundingClientRect();
      if (e.clientY < s.top + 40) scroller.scrollTop -= 10;
      else if (e.clientY > s.bottom - 40) scroller.scrollTop += 10;
    }
    locate(e.clientX, e.clientY);
  };
  const noScroll = (e: TouchEvent) => e.preventDefault();
  const finish = (ok: boolean) => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', cancel);
    document.removeEventListener('touchmove', noScroll);
    document.removeEventListener('keydown', esc);
    unmark();
    ghost.remove();
    source.classList.remove('drag-source');
    document.body.classList.remove('dragging-project');
    lastDragEnd = Date.now();
    const t = target as typeof target;
    if (ok && moved && t) drop(id, t);
  };
  // Место считается и в момент отпускания: быстрый рывок может прийти без промежуточных движений.
  const up = (e: PointerEvent) => {
    if (Math.abs(e.clientY - y) > SLOP) moved = true;
    locate(e.clientX, e.clientY);
    finish(true);
  };
  const cancel = () => finish(false);
  const esc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish(false);
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('touchmove', noScroll, { passive: false });
  document.addEventListener('keydown', esc);
}
