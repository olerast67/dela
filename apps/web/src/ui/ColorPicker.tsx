/**
 * Выбор цвета проекта: кружки всех цветов и «Разные цвета всем проектам». Панель открывается
 * так же, как «Порядок»: щелчок мимо и Esc её закрывают.
 */
import { useEffect, useRef } from 'react';
import { COLORS, type Workspace } from '#core';
import { showToast } from './toast.tsx';
import { tn, tr } from '../i18n.ts';

/** Названия цветов для экранного диктора и подсказки при наведении. */
export function colorName(c: string): string {
  const names: Record<string, string> = {
    red: tr('красный'),
    coral: tr('коралловый'),
    orange: tr('оранжевый'),
    amber: tr('янтарный'),
    yellow: tr('жёлтый'),
    sand: tr('песочный'),
    brown: tr('коричневый'),
    olive: tr('оливковый'),
    lime: tr('салатовый'),
    green: tr('зелёный'),
    mint: tr('мятный'),
    teal: tr('бирюзовый'),
    cyan: tr('голубой'),
    sky: tr('небесный'),
    blue: tr('синий'),
    indigo: tr('индиго'),
    violet: tr('фиолетовый'),
    purple: tr('пурпурный'),
    plum: tr('сливовый'),
    magenta: tr('маджента'),
    pink: tr('розовый'),
    rose: tr('малиновый'),
    slate: tr('грифельный'),
    gray: tr('серый'),
  };
  return names[c] ?? c;
}

export function ProjectColorPicker({ doc, projectId, color }: { doc: Workspace; projectId: string; color: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  const spread = () => {
    const n = doc.spreadProjectColors();
    if (ref.current) ref.current.open = false;
    if (n) showToast(tr('Перекрашено: {n}', { n: tn(n, 'проект', 'проекта', 'проектов') }), { label: tr('Отменить'), run: () => doc.undo() });
    else showToast(tr('У всех проектов уже разные цвета'));
  };

  return (
    <details
      className="view-opts color-pick"
      ref={ref}
      onToggle={(e) => {
        const el = e.currentTarget;
        if (!el.open) return;
        const r = el.getBoundingClientRect();
        const w = Math.min(268, window.innerWidth - 32);
        const left = Math.max(16, Math.min(r.left, window.innerWidth - 16 - w));
        el.style.setProperty('--panel-left', `${left - r.left}px`);
      }}
    >
      <summary title={tr('Цвет проекта')} aria-label={tr('Цвет проекта: {name}', { name: colorName(color) })}>
        <span className={`dot-color c-${color}`} aria-hidden="true" />
        <span>{tr('Цвет')}</span>
      </summary>
      <div className="view-opts-panel color-pick-panel">
        <div className="color-grid" role="radiogroup" aria-label={tr('Цвет проекта')}>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === color}
              aria-label={colorName(c)}
              title={colorName(c)}
              className={`swatch c-${c}${c === color ? ' on' : ''}`}
              onClick={() => {
                doc.updateProject(projectId, { color: c });
                if (ref.current) ref.current.open = false;
              }}
            />
          ))}
        </div>
        <button type="button" onClick={spread}>
          {tr('Разные цвета всем проектам')}
        </button>
      </div>
    </details>
  );
}
