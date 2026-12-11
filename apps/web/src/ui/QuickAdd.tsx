import { cancelVoice, listenVoice, platform, recordVoice, showMainWindow, showSoftKeyboard, stopVoice, voiceSupport, type VoiceSupport } from '../platform.ts';
import { appendSpeech, chooseSystemVoice, systemVoiceChosen, voiceError, voiceMode } from '../voice.ts';
import { sizeMb, speechToQuickAdd } from '../recognize.ts';
import { isQuickWindow } from '../viewWindow.ts';
import { openModelSettings } from './Recognition.tsx';
import { IconMic } from './icons.tsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { busyIntervals, parsePlan, timeToMinute, parseTask, planTaskList, splitTaskList, type DateSpec, type Interval, type PlanParseOptions, type ListLine, type ParseContext, type ParsedTask, type Priority, type Token, type Workspace } from '#core';
import { controller } from '../controller.ts';
import { useDoc } from '../hooks.ts';
import { TZ, dueLabel, durationLabel, dateLabel, timeLabel } from '../format.ts';
import { dayOf } from './planActions.ts';
import { placePieces } from '../plan.ts';
import { showToast } from './toast.tsx';
import { tn, tr } from '../i18n.ts';

export interface QuickAddDefaults {
  readonly projectId?: string;
  readonly sectionId?: string | null;
  readonly parentId?: string | null;
  readonly due?: DateSpec;
  /** Приоритет по умолчанию: колонка доски «Сегодня». */
  readonly priority?: Priority;
}

/** Голосовой ввод: идёт запись или предложение скачать модель. */
interface Listening {
  readonly phase: 'listening';
  /** Микрофон открыт. */
  readonly ready: boolean;
  readonly partial: string;
  readonly level: number;
}
type Rec = Listening | { readonly phase: 'offer' } | null;

interface Ignored {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const KIND_LABEL: Record<Token['kind'], string> = {
  date: tr('Срок'),
  time: tr('Время'),
  recurrence: tr('Повтор'),
  deadline: tr('Дедлайн'),
  duration: tr('Длительность'),
  reminder: tr('Напоминание'),
  priority: tr('Приоритет'),
  project: tr('Проект'),
  section: tr('Раздел'),
  label: tr('Метка'),
};

/** Создать задачу из разобранной фразы; недостающие проект, раздел и метки создаются. */
export function createFromParsed(doc: Workspace, parsed: ParsedTask, defaults: QuickAddDefaults): string {
  let projectId = parsed.projectId ?? undefined;
  if (!projectId && parsed.newProject) projectId = doc.createProject({ name: parsed.newProject });
  projectId ??= defaults.projectId;
  let sectionId: string | null | undefined = parsed.sectionId ?? undefined;
  if (!sectionId && parsed.newSection && projectId) sectionId = doc.createSection(projectId, parsed.newSection);
  if (sectionId === undefined && projectId === defaults.projectId) sectionId = defaults.sectionId ?? null;
  const labels = [...parsed.labelIds];
  for (const name of parsed.newLabels) labels.push(doc.createLabel(name));
  return doc.createTask({
    title: parsed.title,
    ...(projectId ? { projectId } : {}),
    sectionId: sectionId ?? null,
    parentId: defaults.parentId ?? null,
    priority: (parsed.priority ?? defaults.priority ?? 4) as Priority,
    labels,
    due: parsed.due ?? defaults.due ?? null,
    deadline: parsed.deadline,
    duration: parsed.duration,
    recurrence: parsed.recurrence,
    ...(parsed.reminders ? { reminders: parsed.reminders } : {}),
  });
}

/** Что знает разборщик фразы: проекты, разделы, метки и выключено ли распознавание. */
export function parseContext(doc: Workspace): ParseContext {
  return {
    now: Date.now(),
    tz: TZ,
    projects: [
      ...doc.projects().map((p) => ({ id: p.project.id, name: p.project.name })),
      { id: doc.inboxId, name: tr('Входящие') },
      { id: doc.inboxId, name: 'Inbox' },
    ],
    sections: doc.projects().flatMap((p) => doc.sections(p.project.id).map((s) => ({ id: s.id, name: s.name, projectId: p.project.id }))),
    labels: doc.labels().map((l) => ({ id: l.id, name: l.name })),
    // Распознавание выключено в настройках: текст сохраняется как есть, подсветки нет.
    plain: !doc.getInputSettings().parse,
  };
}

/**
 * Настройки укладки цепочки: длительность по умолчанию и занятое время в днях, куда попадают дела
 * (дела без своего времени обходят уже стоящие блоки и события). parse — разбор без учёта занятого.
 */
function planOptions<T>(doc: Workspace, parse: (opts: PlanParseOptions) => T, datesOf: (r: T) => Array<string | undefined>): T {
  const base = { defaultDuration: doc.getPlanSettings().duration };
  const first = parse(base);
  const dates = [...new Set(datesOf(first).filter((d): d is string => !!d))];
  if (!dates.length) return first;
  const busy: Record<string, Interval[]> = {};
  for (const d of dates) busy[d] = busyIntervals(dayOf(doc, d));
  return parse({ ...base, busy });
}

/** Подпись дела цепочки: время (или дата), если оно есть. */
function pieceWhen(p: ParsedTask): string {
  if (!p.due) return '';
  return p.due.time ? timeLabel(p.due.time) : dateLabel(p.due.date);
}

export function QuickAdd({
  defaults = {},
  onClose,
  onAdded,
  placeholder,
  compact = false,
  initialText = '',
  initialEdit = false,
  autoVoice = false,
  closeRef,
  onTextChange,
}: {
  defaults?: QuickAddDefaults;
  onClose?: () => void;
  /** Задача или список добавлены (всплывающая строка после этого прячется). */
  onAdded?: () => void;
  placeholder?: string;
  compact?: boolean;
  initialText?: string;
  /** Сначала показать initialText целиком для правки (текст, распознанный с картинки). */
  initialEdit?: boolean;
  /** Сразу открыть голосовой ввод (кнопка микрофона на виджете). */
  autoVoice?: boolean;
  /** Сюда кладётся закрытие с вопросом: им пользуются тап мимо окна, «Назад» и Esc снаружи. */
  closeRef?: { current: (() => void) | null };
  /** Набранный текст: всплывающая строка Windows прячется без вопроса и возвращает его при следующем показе. */
  onTextChange?: (text: string) => void;
}) {
  const doc = useDoc();
  // Вставленный или присланный через «Поделиться» список: по задаче на строку.
  const [batch, setBatch] = useState<ListLine[] | null>(() => splitTaskList(initialText));
  const [text, setText] = useState(() => (splitTaskList(initialText) ? '' : initialText));
  // Правка текста целиком, по задаче на строку; null — обычный ввод или список.
  const [draft, setDraft] = useState<string | null>(() => (initialEdit && initialText.trim() ? initialText : null));
  const [ignored, setIgnored] = useState<Ignored[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLDivElement>(null);

  // Набранное не пропадает от промаха мимо «Добавить»: закрытие с текстом сначала спрашивает.
  const [confirmDrop, setConfirmDrop] = useState(false);
  const dirty = text.trim() !== '' || batch !== null || !!draft?.trim();
  function requestClose() {
    if (!onClose) return;
    if (confirmDrop) {
      setConfirmDrop(false);
      input.current?.focus();
    } else if (dirty) setConfirmDrop(true);
    else onClose();
  }
  useLayoutEffect(() => {
    if (!closeRef) return;
    closeRef.current = requestClose;
    return () => {
      closeRef.current = null;
    };
  });
  useEffect(() => {
    onTextChange?.(text);
    if (!dirty) setConfirmDrop(false);
  }, [text, dirty]);

  // Фокус в поле при открытии и после правки текста целиком.
  useEffect(() => {
    if (draft === null) {
      input.current?.focus();
      // На Android клавиатура сама не появляется, когда поле открыто с виджета, а не касанием.
      if (!autoVoice) void showSoftKeyboard();
    }
  }, [draft === null]);

  // Голосовой ввод: фраза попадает в поле и разбирается так же, как набранная. По умолчанию звук
  // распознаёт модель на устройстве; второе нажатие на микрофон или пауза в речи заканчивают запись.
  const [voice, setVoice] = useState<VoiceSupport | null>(null);
  const [rec, setRec] = useState<Rec>(null);
  const recording = useRef(false);
  useEffect(() => {
    void voiceSupport()
      .then(setVoice)
      .catch(() => undefined);
    // Поле закрыли во время записи: микрофон выключается, текст не нужен.
    return () => {
      if (recording.current) void cancelVoice().catch(() => undefined);
    };
  }, []);

  const recordOffline = async () => {
    recording.current = true;
    setRec({ phase: 'listening', ready: false, partial: '', level: 0 });
    const update = (fn: (r: Listening) => Listening) => setRec((r) => (r?.phase === 'listening' ? fn(r) : r));
    try {
      const said = await recordVoice((e) => update((r) => (e.kind === 'listening' ? { ...r, ready: true } : e.kind === 'partial' ? { ...r, partial: e.text } : { ...r, level: e.level })));
      if (said.trim()) setText((prev) => appendSpeech(prev, said));
      else showToast(tr('Не удалось разобрать слова. Попробуйте ещё раз.'));
    } catch (e) {
      const msg = voiceError(typeof e === 'object' && e && 'code' in e ? String(e.code) : undefined, platform());
      if (msg) showToast(msg);
    } finally {
      recording.current = false;
      setRec(null);
      input.current?.focus();
    }
  };

  const recordSystem = async () => {
    setRec(null);
    const said = await listenVoice().catch(() => null);
    if (said) setText((prev) => appendSpeech(prev, said));
    input.current?.focus();
  };

  const dictate = async () => {
    if (recording.current) {
      void stopVoice().catch(() => undefined);
      return;
    }
    // Модель могли скачать, пока поле было открыто: состояние читается при каждом нажатии.
    const s = await voiceSupport().catch(() => null);
    setVoice(s);
    const mode = voiceMode(s, systemVoiceChosen());
    if (mode === 'offline') await recordOffline();
    else if (mode === 'system') await recordSystem();
    else if (mode === 'need_model') setRec({ phase: 'offer' });
  };
  useEffect(() => {
    if (autoVoice) void dictate();
  }, [autoVoice]);

  const openModels = () => {
    setRec(null);
    // Всплывающая строка на Windows: настройки открываются в главном окне.
    if (isQuickWindow(location.search)) {
      void showMainWindow('#/settings');
      return;
    }
    onClose?.();
    openModelSettings();
  };

  const ctx = useMemo(() => parseContext(doc), [doc, controller.getDocVersion()]);

  // Пропуски, текст которых изменился, больше не действуют.
  const activeIgnored = ignored.filter((i) => text.slice(i.start, i.end) === i.text);
  const parsed = useMemo(
    () => parseTask(text, { ...ctx, ignore: activeIgnored.map((i) => [i.start, i.end] as const) }),
    [text, ctx, activeIgnored.map((i) => `${i.start}:${i.end}`).join(',')],
  );

  // Цепочка через «потом», «затем», «then», «→»: дела встают встык, время видно до сохранения.
  const chain = useMemo(() => {
    if (!text.trim() || ctx.plain) return null;
    const pieces = planOptions(
      doc,
      (opts) => parsePlan(text, ctx, opts),
      (r) => (r ?? []).map((p) => p.parsed.due?.date),
    );
    // Время по умолчанию (виджет в режиме «План», нажатая дыра): дела без своего срока встают встык с него.
    const due = defaults.due;
    if (!pieces || !due?.time) return pieces;
    const placed = placePieces(
      pieces.map((p) => p.parsed),
      dayOf(doc, due.date),
      timeToMinute(due.time),
    );
    return pieces.map((p, i) => ({ ...p, parsed: placed[i]! }));
  }, [text, ctx, defaults.due?.date, defaults.due?.time]);

  function ignore(t: Token) {
    setIgnored([...activeIgnored, { start: t.start, end: t.end, text: t.text }]);
    input.current?.focus();
  }

  function submit() {
    if (chain) {
      const items = chain.filter((p) => p.parsed.title);
      if (!items.length) return;
      doc.group(() => items.forEach((p) => createFromParsed(doc, p.parsed, defaults)));
      setText('');
      setIgnored([]);
      showToast(tr('Добавлено: {n}', { n: tn(items.length, 'задача', 'задачи', 'задач') }), { label: tr('Отменить'), run: () => doc.undo() });
      onAdded?.();
      return;
    }
    if (!parsed.title) return;
    createFromParsed(doc, parsed, defaults);
    setText('');
    setIgnored([]);
    if (compact) showToast(tr('Задача добавлена'));
    onAdded?.();
  }

  // Список с временем у первой строки: строки без времени встают встык за ней.
  const batchParsed = useMemo(
    () => (batch ? planOptions(doc, (opts) => planTaskList(batch, ctx, opts), (r) => r.map((p) => p.due?.date)) : []),
    [batch, ctx],
  );

  function addBatch(lines: readonly ListLine[]) {
    let parent: string | null = null;
    let added = 0;
    const all = lines === batch ? batchParsed : planTaskList(lines, ctx, { defaultDuration: doc.getPlanSettings().duration });
    for (const [i, line] of lines.entries()) {
      const p = all[i]!;
      if (!p.title) continue;
      const top = parent ? doc.task(parent) : undefined;
      if (line.depth === 1 && top) {
        createFromParsed(doc, p, { ...defaults, projectId: top.projectId, sectionId: top.sectionId, parentId: top.id });
      } else {
        parent = createFromParsed(doc, p, defaults);
      }
      added++;
    }
    setBatch(null);
    showToast(tr('Добавлено: {n}', { n: tn(added, 'задача', 'задачи', 'задач') }));
    if (onAdded) onAdded();
    else onClose?.();
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const lines = splitTaskList(e.clipboardData.getData('text/plain'));
    if (!lines) return;
    e.preventDefault();
    // Уже набранная фраза становится первой задачей списка.
    setBatch(text.trim() ? [{ text: text.trim(), depth: 0 }, ...lines] : lines);
    setText('');
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    // Esc во время записи отменяет только её.
    if (e.key === 'Escape' && rec) {
      e.preventDefault();
      e.stopPropagation();
      if (recording.current) void cancelVoice().catch(() => undefined);
      else setRec(null);
      return;
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      requestClose();
    }
  }

  // Зеркало с подсветкой под прозрачным полем ввода.
  const segments: Array<{ text: string; kind?: Token['kind'] }> = [];
  let pos = 0;
  const shownTokens = chain ? chain.flatMap((p) => p.parsed.tokens.map((t) => ({ ...t, start: t.start + p.start, end: t.end + p.start }))) : parsed.tokens;
  for (const t of shownTokens) {
    if (t.start > pos) segments.push({ text: text.slice(pos, t.start) });
    segments.push({ text: t.text, kind: t.kind });
    pos = t.end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos) });

  const chips: Array<{ key: string; label: string; token?: Token }> = [];
  const tokenOf = (kind: Token['kind']) => parsed.tokens.find((t) => t.kind === kind);
  const dueToken = tokenOf('date') ?? tokenOf('time');
  if (parsed.due) chips.push({ key: 'due', label: dueLabel(parsed.due), ...(dueToken ? { token: dueToken } : {}) });
  else if (defaults.due) chips.push({ key: 'due', label: dueLabel(defaults.due) });
  if (parsed.recurrence) chips.push({ key: 'rec', label: `↻ ${parsed.recurrence.text}`, token: tokenOf('recurrence')! });
  if (parsed.deadline) chips.push({ key: 'deadline', label: tr('Дедлайн {n}', { n: dateLabel(parsed.deadline) }), token: tokenOf('deadline')! });
  if (parsed.duration) chips.push({ key: 'duration', label: durationLabel(parsed.duration), token: tokenOf('duration')! });
  if (parsed.reminders) {
    const label =
      parsed.reminders.length === 0
        ? tr('Без напоминания')
        : parsed.reminders.map((m) => (m === 0 ? tr('в срок') : tr('за {n}', { n: m % 1440 === 0 ? tr('{n} дн', { n: m / 1440 }) : m % 60 === 0 ? tr('{n} ч', { n: m / 60 }) : tr('{offset} мин', { offset: m }) }))).join(', ');
    chips.push({ key: 'reminder', label: `${tr('Напомнить')}: ${label}`, token: tokenOf('reminder')! });
  }
  if (parsed.priority) chips.push({ key: 'priority', label: tr('Приоритет {priority}', { priority: parsed.priority }), token: tokenOf('priority')! });
  if (parsed.projectId || parsed.newProject) {
    const name = parsed.newProject ? tr('{newProject} (новый)', { newProject: parsed.newProject }) : doc.project(parsed.projectId!)?.isInbox ? tr('Входящие') : doc.project(parsed.projectId!)?.name;
    chips.push({ key: 'project', label: `# ${name}`, token: tokenOf('project')! });
  }
  for (const t of parsed.tokens.filter((x) => x.kind === 'label')) chips.push({ key: `l${t.start}`, label: t.text, token: t });

  function applyDraft(value: string) {
    const lines = splitTaskList(value);
    setBatch(lines);
    setText(lines ? '' : value.replace(/\s+/g, ' ').trim());
    setDraft(null);
  }

  const dropBar = (
    <div className="qa-bar qa-confirm" role="alertdialog" aria-label={tr('Задача не добавлена')}>
      <span>{tr('Задача не добавлена. Удалить текст?')}</span>
      <div className="qa-actions">
        <button type="button" className="danger" onClick={onClose}>
          {tr('Удалить')}
        </button>
        <button type="button" className="primary" onClick={requestClose}>
          {tr('Вернуться')}
        </button>
      </div>
    </div>
  );

  if (draft !== null) {
    return (
      <div className={compact ? 'quick-add compact' : 'quick-add'}>
        <p className="qa-batch-title">{tr('Проверьте текст: каждая строка станет задачей')}</p>
        <textarea
          className="qa-draft"
          value={draft}
          rows={Math.min(10, Math.max(3, draft.split('\n').length))}
          aria-label={tr('Текст задач')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter переносит строку; Ctrl+Enter — готово, Esc — закрыть.
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && draft.trim()) {
              e.preventDefault();
              applyDraft(draft);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              if (onClose) requestClose();
              else setDraft(null);
            }
          }}
          autoFocus
          spellCheck
        />
        {confirmDrop ? dropBar : <div className="qa-bar">
          <span />
          <div className="qa-actions">
            <button type="button" onClick={() => (onClose ? requestClose() : setDraft(null))}>
              {tr('Отмена')}
            </button>
            <button type="button" className="primary" disabled={!draft.trim()} onClick={() => applyDraft(draft)}>
              {tr('Готово')}
            </button>
          </div>
        </div>}
      </div>
    );
  }

  if (batch) {
    return (
      <div className={compact ? 'quick-add compact' : 'quick-add'}>
        <p className="qa-batch-title">{tr('Вставлен список: {n}', { n: tn(batch.length, 'задача', 'задачи', 'задач') })}</p>
        <ul className="qa-batch">
          {batch.map((line, i) => {
            const p = batchParsed[i] ?? parseTask(line.text, ctx);
            return (
              <li key={i} className={line.depth ? 'sub' : undefined}>
                <span>{p.title || line.text}</span>
                {p.due && <span className="qa-batch-due">{dueLabel(p.due)}</span>}
              </li>
            );
          })}
        </ul>
        {confirmDrop ? dropBar : <div className="qa-bar">
          <span />
          <div className="qa-actions">
            <button type="button" onClick={() => setDraft(batch.map((l) => (l.depth ? '  ' : '') + l.text).join('\n'))}>
              {tr('Изменить')}
            </button>
            <button
              type="button"
              onClick={() => {
                setText(batch.map((l) => l.text).join(' '));
                setBatch(null);
                input.current?.focus();
              }}
            >
              {tr('Одной задачей')}
            </button>
            <button type="button" onClick={() => (onClose ? requestClose() : setBatch(null))}>
              {tr('Отмена')}
            </button>
            <button type="button" className="primary" onClick={() => addBatch(batch)}>
              {tr('Добавить все')}
            </button>
          </div>
        </div>}
      </div>
    );
  }

  return (
    <div className={compact ? 'quick-add compact' : 'quick-add'}>
      <div className="qa-field">
        <div className="qa-mirror" ref={mirror} aria-hidden="true">
          {segments.map((s, i) =>
            s.kind ? (
              <mark key={i} className={`tok tok-${s.kind}`}>
                {s.text}
              </mark>
            ) : (
              <span key={i}>{s.text}</span>
            ),
          )}
        </div>
        <input
          ref={input}
          className="qa-input"
          value={text}
          placeholder={placeholder ?? (ctx.plain ? tr('Новая задача') : tr('Например: позвонить маме завтра в 19 №Дом !1'))}
          aria-label={tr('Новая задача')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollLeft = e.currentTarget.scrollLeft;
          }}
          spellCheck
        />
      </div>
      {rec?.phase === 'listening' && (
        <div className="qa-voice" role="status" aria-live="polite">
          <span className="qa-voice-dot" style={{ transform: `scale(${(1 + rec.level * 0.9).toFixed(2)})` }} aria-hidden="true" />
          <span className={rec.partial ? undefined : 'muted'}>
            {rec.partial ? speechToQuickAdd(rec.partial) : rec.ready ? tr('Говорите. Запись закончится на паузе.') : tr('Включаю микрофон…')}
          </span>
        </div>
      )}
      {rec?.phase === 'offer' && (
        <div className="qa-voice-offer" role="alert">
          <p>
            {tr('Чтобы говорить задачи голосом, скачайте модель речи ({size}). Это нужно один раз: звук распознаётся на этом устройстве и никуда не отправляется.', {
              size: sizeMb(voice?.modelSize ?? 0),
            })}
          </p>
          {voice?.system && <p className="muted">{tr('Системное распознавание Android работает без скачивания, но может отправлять звук в облако Google или производителя телефона.')}</p>}
          <div className="qa-actions">
            <button type="button" onClick={() => setRec(null)}>
              {tr('Отмена')}
            </button>
            {voice?.system && (
              <button
                type="button"
                onClick={() => {
                  chooseSystemVoice();
                  void recordSystem();
                }}
              >
                {tr('Системное распознавание')}
              </button>
            )}
            <button type="button" className="primary" onClick={openModels}>
              {tr('Скачать модель')}
            </button>
          </div>
        </div>
      )}
      {chain && (
        <ol className="qa-chain" aria-label={tr('План')}>
          {chain.map((p, i) => (
            <li key={`${i}:${p.text}`}>
              <span className="qa-chain-time">{pieceWhen(p.parsed)}</span>
              <span className="qa-chain-title">{p.parsed.title || p.text}</span>
              {p.parsed.duration && <span className="qa-chain-dur">{durationLabel(p.parsed.duration)}</span>}
            </li>
          ))}
        </ol>
      )}
      {confirmDrop ? dropBar : (chips.length > 0 || !compact || chain) && (
        <div className="qa-bar">
          <div className="chips">
            {!chain && chips.map((c) => (
              <span key={c.key} className="chip">
                {c.label}
                {c.token && (
                  <button className="chip-x" title={tr('Оставить «{text}» в тексте ({n})', { text: c.token.text, n: KIND_LABEL[c.token.kind] })} onClick={() => ignore(c.token!)}>
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          <div className="qa-actions">
            {voiceMode(voice, false) && (
              <button
                type="button"
                className={rec?.phase === 'listening' ? 'icon qa-mic recording' : 'icon qa-mic'}
                onClick={() => void dictate()}
                aria-label={rec?.phase === 'listening' ? tr('Закончить запись') : tr('Сказать задачу голосом')}
                aria-pressed={rec?.phase === 'listening'}
                title={rec?.phase === 'listening' ? tr('Закончить запись') : tr('Голосом')}
              >
                <IconMic />
              </button>
            )}
            {onClose && (
              <button type="button" onClick={requestClose}>
                {tr('Отмена')}
              </button>
            )}
            <button type="button" className="primary" disabled={chain ? !chain.some((p) => p.parsed.title) : !parsed.title} onClick={submit}>
              {tr('Добавить')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
