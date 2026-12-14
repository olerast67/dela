import { useState } from 'react';
import { gameFeature } from '#core';
import { useAppState, useDoc, useGame, href, navigate, type Route } from '../hooks.ts';
import { TZ, todayDate } from '../format.ts';
import { dropZone } from './dnd.ts';
import { justDragged, startProjectPress, type ProjectDrop } from './projectDrag.ts';
import { IconDone, IconGarden, IconHistory, IconStats, IconTemplate, IconFilter, IconUsers, IconInbox, IconCalendar, IconPlus, IconSearch, IconSettings, IconTag, IconToday, IconTrash, IconUpcoming } from './icons.tsx';
import { tr } from '../i18n.ts';

function same(a: Route, b: Route): boolean {
  // Календарь подсвечивается в любом виде и на любой дате.
  if (a.view === 'calendar' || b.view === 'calendar') return a.view === b.view;
  return href(a) === href(b);
}

function SyncBadge() {
  const { status, local } = useAppState();
  if (local) {
    return (
      <span className="sync sync-local" title={tr('Задачи хранятся только в этом браузере')}>
        <span className="dot" /> {tr('Только в этом браузере')}
      </span>
    );
  }
  const text =
    status.state === 'syncing'
      ? tr('Синхронизация…')
      : status.state === 'offline'
        ? tr('Нет сети: изменения сохранены на устройстве')
        : status.state === 'error'
          ? tr('Ошибка синхронизации')
          : status.pending > 0
            ? tr('Есть неотправленные изменения')
            : tr('Всё сохранено');
  return (
    <span className={`sync sync-${status.state}`} title={status.error ?? text}>
      <span className="dot" /> {text}
    </span>
  );
}

export function Sidebar({ route, onNavigate }: { route: Route; onNavigate?: () => void }) {
  const doc = useDoc();
  const garden = gameFeature(useGame(), 'garden');
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState(route.view === 'search' ? route.q : '');
  const today = todayDate();
  const t = doc.today(today, TZ);
  const counts = {
    inbox: doc.projectTasks(doc.inboxId).unsectioned.length,
    today: t.today.length + t.overdue.length,
  };
  const open = doc.openTasks();
  const countIn = (projectId: string) => open.filter((x) => x.projectId === projectId && x.parentId === null).length;

  /** Что значит бросить задачу на пункт меню. */
  const dropFor = (r: Route) => {
    if (r.view === 'inbox') return dropZone((t) => doc.moveTask(t, { projectId: doc.inboxId }));
    if (r.view === 'today')
      return dropZone((t) => {
        const task = doc.task(t);
        if (task) doc.updateTask(t, { due: { ...(task.due ?? {}), date: today } });
      });
    if (r.view === 'label')
      return dropZone((t) => {
        const task = doc.task(t);
        if (task && !task.labels.includes(r.id)) doc.setLabels(t, [...task.labels, r.id]);
      });
    return {};
  };

  /** Проект брошен на другой: встаёт до или после него, на тот же уровень вложенности. */
  const dropProject: ProjectDrop = (id, target) => {
    const t = doc.project(target.id);
    if (!t) return;
    try {
      doc.moveProject(id, { parentId: t.parentId, position: target.where === 'before' ? { before: t.id } : { after: t.id } });
    } catch {
      // Проект бросили внутрь его же подпроекта: порядок не меняется.
    }
  };

  const item = (r: Route, icon: React.ReactNode, label: string, count?: number) => (
    <a
      key={href(r)}
      href={href(r)}
      {...dropFor(r)}
      className={`nav-item${same(r, route) ? ' active' : ''}`}
      onClick={onNavigate}
      aria-current={same(r, route) ? 'page' : undefined}
    >
      {icon}
      <span className="nav-label">{label}</span>
      {count ? <span className="count">{count}</span> : null}
    </a>
  );

  return (
    <nav className="sidebar" aria-label={tr('Разделы')}>
      <div className="brand">
        <img src="/icon.svg" alt="" width="26" height="26" />
        <span>Dela</span>
      </div>
      <form
        className="search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          navigate({ view: 'search', q: query });
          onNavigate?.();
        }}
      >
        <IconSearch width={16} height={16} />
        <input id="search" type="search" placeholder={tr('Поиск')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={tr('Поиск')} />
      </form>
      {item({ view: 'inbox' }, <IconInbox />, tr('Входящие'), counts.inbox)}
      {item({ view: 'today' }, <IconToday />, tr('Сегодня'), counts.today)}
      {item({ view: 'upcoming' }, <IconUpcoming />, tr('Предстоящие'))}
      {item({ view: 'calendar', mode: null, date: null }, <IconCalendar />, tr('Календарь'))}

      <div className="nav-head">
        <span>{tr('Проекты')}</span>
        <button className="icon small" onClick={() => setAdding(true)} aria-label={tr('Новый проект')}>
          <IconPlus width={16} height={16} />
        </button>
      </div>
      {adding && (
        <input
          className="nav-input"
          autoFocus
          placeholder={tr('Название проекта')}
          onBlur={() => setAdding(false)}
          onKeyDown={(e) => {
            const v = e.currentTarget.value.trim();
            if (e.key === 'Enter' && v) {
              const id = doc.createProject({ name: v });
              setAdding(false);
              navigate({ view: 'project', id });
              onNavigate?.();
            } else if (e.key === 'Escape') setAdding(false);
          }}
        />
      )}
      {doc.projects().map((p) => {
        const shared = doc.isShared(p.project.id);
        return (
        <a
          key={p.project.id}
          href={href({ view: 'project', id: p.project.id })}
          className={`nav-item${same({ view: 'project', id: p.project.id }, route) ? ' active' : ''}`}
          style={{ paddingLeft: `${12 + p.depth * 16}px` }}
          data-project={p.project.id}
          data-shared={shared ? '1' : undefined}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={shared ? undefined : (e) => startProjectPress(e, p.project.id, dropProject)}
          onContextMenu={(e) => {
            if (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType !== 'mouse') e.preventDefault();
          }}
          onClick={(e) => {
            if (justDragged()) {
              e.preventDefault();
              return;
            }
            onNavigate?.();
          }}
          {...dropZone((t) => doc.moveTask(t, { projectId: p.project.id }))}
        >
          <span className={`dot-color c-${p.project.color}`} />
          <span className="nav-label">{p.project.name}</span>
          {shared && <IconUsers width={14} height={14} aria-label={tr('общий')} />}
          {countIn(p.project.id) ? <span className="count">{countIn(p.project.id)}</span> : null}
        </a>
        );
      })}

      <div className="nav-head">
        <span>{tr('Фильтры')}</span>
        <a className="icon small" href={href({ view: 'filter', id: 'new' })} aria-label={tr('Новый фильтр')} onClick={onNavigate}>
          <IconPlus width={16} height={16} />
        </a>
      </div>
      {doc.filters().map((f) =>
        item({ view: 'filter', id: f.id }, <IconFilter width={16} height={16} className={`c-${f.color}`} />, f.name),
      )}

      {doc.labels().length > 0 && (
        <>
          <div className="nav-head">
            <span>{tr('Метки')}</span>
          </div>
          {doc.labels().map((l) => item({ view: 'label', id: l.id }, <IconTag width={16} height={16} className={`c-${l.color}`} />, l.name))}
        </>
      )}

      <div className="nav-foot">
        {item({ view: 'completed' }, <IconDone />, tr('Выполненные'))}
        {item({ view: 'activity' }, <IconHistory />, tr('История'))}
        {item({ view: 'stats' }, <IconStats />, tr('Статистика'))}
        {garden && item({ view: 'garden' }, <IconGarden />, tr('Сад'))}
        {item({ view: 'templates' }, <IconTemplate />, tr('Шаблоны'))}
        {item({ view: 'trash' }, <IconTrash />, tr('Корзина'))}
        {item({ view: 'settings' }, <IconSettings />, tr('Настройки'))}
        <SyncBadge />
      </div>
    </nav>
  );
}

// ---------- ширина панели ----------

const WIDTH_KEY = 'dela.sidebarWidth';
const MIN_WIDTH = 200;

function maxWidth(): number {
  // На телефоне панель выезжает поверх списка, на широком экране рядом должно остаться место задачам.
  return window.innerWidth <= 760 ? Math.round(window.innerWidth * 0.92) : Math.max(MIN_WIDTH, Math.min(640, window.innerWidth - 420));
}

function applyWidth(w: number | null): void {
  if (w === null) document.documentElement.style.removeProperty('--sidebar-w');
  else document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
}

/** Ширина, выбранная на этом устройстве: настройка вида, в документ не попадает. */
export function restoreSidebarWidth(): void {
  const w = Number(localStorage.getItem(WIDTH_KEY));
  applyWidth(Number.isFinite(w) && w >= MIN_WIDTH ? w : null);
}

/** Край панели: тянется мышью или пальцем, двойной щелчок возвращает ширину по умолчанию. */
export function SidebarResizer() {
  const sidebar = () => document.querySelector<HTMLElement>('.sidebar');
  return (
    <div
      className="sidebar-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={tr('Ширина панели')}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        el.classList.add('on');
        const start = sidebar()?.getBoundingClientRect().width ?? 280;
        const x0 = e.clientX;
        let width = start;
        const move = (m: PointerEvent) => {
          width = Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, start + m.clientX - x0)));
          applyWidth(width);
        };
        const up = () => {
          el.classList.remove('on');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          if (width !== start) localStorage.setItem(WIDTH_KEY, String(width));
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      }}
      onDoubleClick={() => {
        localStorage.removeItem(WIDTH_KEY);
        applyWidth(null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const cur = sidebar()?.getBoundingClientRect().width ?? 280;
        const w = Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, cur + (e.key === 'ArrowRight' ? 20 : -20))));
        applyWidth(w);
        localStorage.setItem(WIDTH_KEY, String(w));
      }}
    />
  );
}
