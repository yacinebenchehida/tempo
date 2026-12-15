<script lang="ts">
  import { db, ui, clock, projectById, activeProjects, createTask, toggleWorkDay, plannedFor, taskTimeOnDay } from '../lib/store.svelte';
  import { toggle } from '../lib/timer.svelte';
  import type { Task, WorkBlock } from '../lib/types';
  import WeekView from './WeekView.svelte';
  import { tint } from '../lib/palette';
  import { addDays, addMonths, dayKey, fmtDayLong, fmtDur, fmtTime, overlap, startOfMonth, startOfWeek, months, weekHeader, parseDay, DAY } from '../lib/time';
  import { t, tp, cap } from '../lib/i18n.svelte';
  import Icon from './Icon.svelte';
  import Mascot from './Mascot.svelte';

  let offset = $state(0);
  let selected = $state(dayKey(Date.now()));
  let view = $state<'month' | 'week'>('month');

  const month = $derived(addMonths(startOfMonth(clock.now), offset));
  const weekStart = $derived(addDays(startOfWeek(clock.now), offset * 7));
  const title = $derived.by(() => {
    if (view === 'month') return `${cap(months()[month.getMonth()])} ${month.getFullYear()}`;
    const e = addDays(weekStart, 6);
    const same = weekStart.getMonth() === e.getMonth();
    return `${weekStart.getDate()}${same ? '' : ' ' + months()[weekStart.getMonth()]} – ${e.getDate()} ${months()[e.getMonth()]} ${e.getFullYear()}`;
  });
  function setView(v: 'month' | 'week') {
    if (v === view) return;
    view = v;
    // Land on the period that holds the selected day.
    const sel = parseDay(selected);
    offset =
      v === 'week'
        ? Math.round((startOfWeek(sel).getTime() - startOfWeek(clock.now).getTime()) / (7 * DAY))
        : (sel.getFullYear() - new Date(clock.now).getFullYear()) * 12 + sel.getMonth() - new Date(clock.now).getMonth();
  }
  const today = $derived(dayKey(clock.now));
  const projects = $derived(activeProjects());
  const visible = (pid: string) => {
    const p = projectById(pid);
    return !!p && !p.archived && (ui.filter === 'all' || ui.filter === pid);
  };

  // Tasks and subtasks due on a day, as one list.
  type DueItem = { id: string; taskId: string; subId: string | null; projectId: string; title: string; parent: string | null; column: string; priority: number };
  const dueIndex = $derived.by(() => {
    const m = new Map<string, DueItem[]>();
    const add = (k: string, it: DueItem) => (m.get(k) ?? m.set(k, []).get(k)!).push(it);
    for (const tk of db.tasks) {
      if (!visible(tk.projectId)) continue;
      if (tk.due) add(tk.due, { id: tk.id, taskId: tk.id, subId: null, projectId: tk.projectId, title: tk.title, parent: null, column: tk.column, priority: tk.priority });
      for (const sb of tk.subtasks) {
        if (sb.due) add(sb.due, { id: tk.id + ':' + sb.id, taskId: tk.id, subId: sb.id, projectId: tk.projectId, title: sb.title, parent: tk.title, column: sb.done || tk.column === 'done' ? 'done' : tk.column, priority: tk.priority });
      }
    }
    for (const list of m.values()) list.sort((a, b) => Number(a.column === 'done') - Number(b.column === 'done') || a.priority - b.priority);
    return m;
  });

  // Planned work days, per day.
  type WorkItem = { task: Task; block: WorkBlock; color: string; joinL: boolean; joinR: boolean };
  const workIndex = $derived.by(() => {
    const m = new Map<string, WorkItem[]>();
    db.tasks.forEach((task) => {
      if (!visible(task.projectId)) return;
      const color = projectById(task.projectId)?.color ?? '#8A909C';
      const set = new Set((task.workBlocks ?? []).map((b) => b.day));
      for (const block of task.workBlocks ?? []) {
        const d = parseDay(block.day);
        const dow = (d.getDay() + 6) % 7; // 0 = Monday
        const item = {
          task, block, color,
          // Consecutive days in the same week row join into one band.
          joinL: dow > 0 && set.has(dayKey(addDays(d, -1))),
          joinR: dow < 6 && set.has(dayKey(addDays(d, 1)))
        };
        (m.get(block.day) ?? m.set(block.day, []).get(block.day)!).push(item);
      }
    });
    // Same order every day, so a task's band stays on the same line across days.
    const order = new Map(db.tasks.map((tk, i) => [tk.id, i]));
    for (const list of m.values()) list.sort((a, b) => order.get(a.task.id)! - order.get(b.task.id)!);
    return m;
  });

  const days = $derived.by(() => {
    const first = startOfWeek(month);
    const out = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(first, i);
      const key = dayKey(d);
      const from = d.getTime();
      const to = addDays(d, 1).getTime();
      const per = new Map<string, number>();
      for (const e of db.entries) {
        if (!visible(e.projectId)) continue;
        const ms = overlap(e.start, e.end ?? clock.now, from, to);
        if (ms) per.set(e.projectId, (per.get(e.projectId) ?? 0) + ms);
      }
      const total = [...per.values()].reduce((a, b) => a + b, 0);
      const chips = dueIndex.get(key) ?? [];
      const work = workIndex.get(key) ?? [];
      out.push({ d, key, inMonth: d.getMonth() === month.getMonth(), total, per, chips, work });
    }
    // Drop a trailing week that belongs entirely to the next month.
    return out.slice(35).every((x) => !x.inMonth) ? out.slice(0, 35) : out;
  });
  const maxDay = $derived(Math.max(8 * 3600000, ...days.map((d) => d.total)));

  const sel = $derived.by(() => {
    const d = new Date(selected + 'T00:00:00');
    const from = d.getTime();
    const to = from + DAY;
    const due = dueIndex.get(selected) ?? [];
    const log = db.entries
      .filter((e) => visible(e.projectId) && overlap(e.start, e.end ?? clock.now, from, to) > 0)
      .sort((a, b) => a.start - b.start);
    const total = log.reduce((a, e) => a + overlap(e.start, e.end ?? clock.now, from, to), 0);
    const work = (workIndex.get(selected) ?? []).map((w) => {
      const done = taskTimeOnDay(w.task.id, selected, clock.now);
      return { ...w, done, planned: plannedFor(w.task, w.block), missed: selected < today && done === 0 && w.task.column !== 'done' };
    });
    return { d, due, log, total, work };
  });

  // Drag a chip to another day to move its due date.
  let dragTask = $state<string | null>(null);
  let overDay = $state<string | null>(null);
  function dropOn(key: string) {
    const [taskId, subId] = (dragTask ?? '').split(':');
    const tk = db.tasks.find((x) => x.id === taskId);
    if (tk && subId) {
      const sb = tk.subtasks.find((x) => x.id === subId);
      if (sb) sb.due = key;
    } else if (tk) tk.due = key;
    dragTask = null;
    overDay = null;
  }

  // Plan an existing task on the selected day.
  let planning = $state(false);
  let planTask = $state('');
  const plannable = $derived(
    db.tasks
      .filter((tk) => tk.column !== 'done' && visible(tk.projectId) && !(tk.workBlocks ?? []).some((b) => b.day === selected))
      .sort((a, b) => (projectById(a.projectId)?.name ?? '').localeCompare(projectById(b.projectId)?.name ?? '') || a.title.localeCompare(b.title))
  );
  function planIt() {
    const tk = db.tasks.find((x) => x.id === planTask);
    if (tk) toggleWorkDay(tk, selected);
    planning = false;
    planTask = '';
  }

  let adding = $state(false);
  let newTitle = $state('');
  let newProject = $state('');
  function addDue() {
    if (!newTitle.trim() || !newProject) return;
    createTask(newProject, 'todo', newTitle, { due: selected });
    newTitle = '';
    adding = false;
  }
  function focus(el: HTMLElement) {
    el.focus();
  }
</script>

<div class="page">
  <section class="main">
    <header>
      <div>
        <span class="muted small">{t('Plans, due dates and time logged')}</span>
        <h1 class="display">{title}</h1>
      </div>
      <div class="nav">
        <div class="seg">
          <button class:on={view === 'month'} onclick={() => setView('month')}>{t('Month')}</button>
          <button class:on={view === 'week'} onclick={() => setView('week')}>{t('Week')}</button>
        </div>
        <button class="btn square" aria-label={t('Previous')} onclick={() => offset--}><Icon name="left" /></button>
        <button class="btn" onclick={() => { offset = 0; selected = today; }}>{t('Today')}</button>
        <button class="btn square" aria-label={t('Next')} onclick={() => offset++}><Icon name="right" /></button>
      </div>
    </header>

    <div class="filters">
      <button class="chip" class:on={ui.filter === 'all'} onclick={() => (ui.filter = 'all')}><span class="dot" style:background="var(--ink)"></span>{t('All')}</button>
      {#each projects as p (p.id)}
        <button class="chip" class:on={ui.filter === p.id} onclick={() => (ui.filter = ui.filter === p.id ? 'all' : p.id)}><span class="dot" style:background={p.color}></span>{p.name}</button>
      {/each}
    </div>

    {#if view === 'week'}
      <div class="grid-wrap"><WeekView {weekStart} bind:selected {visible} /></div>
      <p class="muted small">{t('Coloured blocks are the times you planned; the thin bars on the left of each day are the time you actually tracked. Untimed plans and due dates sit in the top row.')}</p>
    {:else}
    <div class="grid-wrap">
      <div class="wk">{#each weekHeader() as w}<span>{w}</span>{/each}</div>
      <div class="grid">
        {#each days as day (day.key)}
          <div
            class="day"
            class:out={!day.inMonth}
            class:sel={day.key === selected}
            class:over={overDay === day.key}
            role="button"
            tabindex="0"
            onclick={() => (selected = day.key)}
            onkeydown={(e) => e.key === 'Enter' && (selected = day.key)}
            ondragover={(e) => { if (dragTask) { e.preventDefault(); overDay = day.key; } }}
            ondragleave={() => overDay === day.key && (overDay = null)}
            ondrop={(e) => { e.preventDefault(); dropOn(day.key); }}
            aria-label={t('{day}, {n} due', { day: fmtDayLong(day.d), n: day.chips.length })}
          >
            <div class="day-top">
              <span class="n" class:today={day.key === today}>{day.d.getDate()}</span>
              <span class="logged num">{day.total ? fmtDur(day.total) : ''}</span>
            </div>
            <div class="chips">
              {#each day.work.slice(0, 3) as w (w.task.id)}
                <button
                  class="w"
                  class:jl={w.joinL}
                  class:jr={w.joinR}
                  class:past={day.key < today}
                  style:background={w.color}
                  onclick={(e) => { e.stopPropagation(); ui.openTaskId = w.task.id; }}
                  title="{w.task.title}{w.block.from ? ` · ${w.block.from}–${w.block.to ?? ''}` : ''}"
                >{#if w.block.from && !w.joinL}<span class="wt num">{w.block.from}</span>{/if}<span class="ct">{w.joinL && !w.block.from ? '' : w.task.title}</span></button>
              {/each}
              {#each day.chips.slice(0, Math.max(0, 3 - day.work.length)) as task (task.id)}
                {@const p = projectById(task.projectId)}
                <span
                  class="c"
                  class:done={task.column === 'done'}
                  style:background={tint(p?.color ?? '#8A909C', 0.14)}
                  draggable="true"
                  ondragstart={(e) => { dragTask = task.id; e.dataTransfer?.setData('text/plain', task.id); }}
                  ondragend={() => { dragTask = null; overDay = null; }}
                  ondblclick={(e) => { e.stopPropagation(); ui.openTaskId = task.taskId; }}
                  title={t('{title} · drag to change the due date, double-click to open', { title: task.title })}
                  role="note"
                >
                  <span class="cd" style:background={p?.color}></span><span class="ct">{task.subId ? '› ' : ''}{task.title}</span>
                </span>
              {/each}
              {#if day.chips.length + day.work.length > 3}<span class="more">{t('+{n} more', { n: day.chips.length + day.work.length - 3 })}</span>{/if}
            </div>
            {#if day.total}
              <div class="bar">
                {#each [...day.per.entries()] as [pid, ms]}
                  <span style:width="{(ms / maxDay) * 100}%" style:background={projectById(pid)?.color}></span>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
    <p class="muted small">{t('Solid bands are the days you planned to work on a task. Light chips are tasks due that day: drag one to another day to move it, double-click to open it. The thin bar shows the time you logged, split by project.')}</p>
    {/if}
  </section>

  <aside class="panel">
    <div>
      <span class="muted small">{t(selected === today ? 'Today' : selected < today ? 'Past day' : 'Upcoming')}</span>
      <h2 class="display">{fmtDayLong(sel.d)}</h2>
    </div>

    <div class="block">
      <div class="block-head"><span class="eyebrow">{t('To work on')}</span>
        {#if plannable.length}<button class="btn small ghost" onclick={() => { planning = !planning; planTask = plannable[0]?.id ?? ''; }}><Icon name="plus" size={12} />{t('Plan a task')}</button>{/if}
      </div>
      {#if planning}
        <div class="adder-row">
          <select class="input" bind:value={planTask} aria-label={t('Task')}>
            {#each plannable as tk (tk.id)}<option value={tk.id}>{projectById(tk.projectId)?.name} · {tk.title}</option>{/each}
          </select>
          <button class="btn primary small" onclick={planIt}>{t('Add')}</button>
        </div>
      {/if}
      {#if !sel.work.length && !planning}<span class="muted small">{t('Nothing planned. Open a task and pick its work days, or use “Plan a task”.')}</span>{/if}
      {#each sel.work as w (w.task.id)}
        {@const p = projectById(w.task.projectId)}
        {@const running = db.timer.taskId === w.task.id && db.timer.phase === 'work'}
        <div class="plan" class:missed={w.missed} style:--c={w.color}>
          <button class="plan-main" onclick={() => (ui.openTaskId = w.task.id)}>
            {#if p}<Mascot kind={p.mascot} color={p.color} size={18} />{/if}
            <span class="pt">
              <span class="ptitle" class:done={w.task.column === 'done'}>{w.task.title}</span>
              <span class="psub num">
                {w.block.from ? `${w.block.from}–${w.block.to ?? ''}` : t('Any time')}
                {#if w.planned || w.done}{' · '}{t('done {a} of {b}', { a: fmtDur(w.done), b: w.planned ? fmtDur(w.planned) : '—' })}{/if}
                {#if w.missed}{' · '}<span class="miss">{t('missed')}</span>{/if}
              </span>
            </span>
          </button>
          {#if w.planned}<span class="pbar"><span style:width="{Math.min(100, (w.done / w.planned) * 100)}%"></span></span>{/if}
          {#if w.task.column !== 'done'}
            <button class="pplay" class:on={running} onclick={() => toggle(w.task.id, running ? undefined : null)} aria-label={t(running ? 'Pause timer' : 'Start timer')}><Icon name={running ? 'pause' : 'play'} size={11} /></button>
          {/if}
        </div>
      {/each}
    </div>

    <div class="block">
      <div class="block-head"><span class="eyebrow">{t('Due')}</span>
        {#if projects.length}<button class="btn small ghost" onclick={() => { adding = true; newProject = ui.filter !== 'all' ? ui.filter : projects[0].id; }}><Icon name="plus" size={12} />{t('Task due this day')}</button>{/if}
      </div>
      {#if adding}
        <div class="adder">
          <input class="input" placeholder={t('Task name')} bind:value={newTitle} use:focus onkeydown={(e) => { if (e.key === 'Enter') addDue(); if (e.key === 'Escape') adding = false; }} />
          <div class="adder-row">
            <select class="input" bind:value={newProject}>{#each projects as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select>
            <button class="btn primary small" onclick={addDue}>{t('Add')}</button>
          </div>
        </div>
      {/if}
      {#if !sel.due.length && !adding}<span class="muted small">{t('Nothing due.')}</span>{/if}
      {#each sel.due as task (task.id)}
        {@const p = projectById(task.projectId)}
        <button class="due" style:background={tint(p?.color ?? '#8A909C', 0.12)} onclick={() => (ui.openTaskId = task.taskId)}>
          {#if p}<Mascot kind={p.mascot} color={p.color} size={18} />{/if}
          <span class="dt" class:done={task.column === 'done'}>{task.title}{#if task.parent}<span class="parent">{task.parent}</span>{/if}</span>
          <span class="small muted">{p?.name}</span>
        </button>
      {/each}
    </div>

    <div class="block">
      <div class="block-head"><span class="eyebrow">{t('Time log')}</span><span class="num strong">{sel.total ? fmtDur(sel.total) : ''}</span></div>
      {#if !sel.log.length}<span class="muted small">{t('No time logged.')}</span>{/if}
      {#each sel.log as e (e.id)}
        {@const task = db.tasks.find((x) => x.id === e.taskId)}
        {@const p = projectById(e.projectId)}
        <div class="entry">
          <span class="es" style:background={p?.color}></span>
          <div class="ei">
            <span class="et">{task?.title ?? t('Deleted task')}{#if e.subtaskId && task}<span class="muted">{' › '}{task.subtasks.find((x) => x.id === e.subtaskId)?.title ?? ''}</span>{/if}</span>
            <span class="muted small num">{fmtTime(e.start)} – {e.end ? fmtTime(e.end) : t('now')} · {p?.name}</span>
          </div>
          <span class="num">{fmtDur((e.end ?? clock.now) - e.start)}</span>
          {#if e.end}<button class="icon-btn" aria-label={t('Edit entry')} onclick={() => (ui.entryEditor = { id: e.id, taskId: e.taskId, day: selected })}><Icon name="edit" size={14} /></button>{/if}
        </div>
      {/each}
      <button class="add" onclick={() => (ui.entryEditor = { id: null, taskId: null, day: selected })}>{t('+ Add time manually')}</button>
    </div>
  </aside>
</div>

<style>
  .page { padding: 26px 30px 36px; display: flex; gap: 22px; align-items: flex-start; flex-wrap: wrap; }
  .main { flex: 999 1 620px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
  header { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  h1 { margin: 2px 0 0; font-size: 34px; font-weight: 700; }
  .small { font-size: 12px; }
  .nav { display: flex; gap: 8px; }
  .square { width: 38px; padding: 0; }
  .filters { display: flex; gap: 8px; flex-wrap: wrap; }
  .chip { display: inline-flex; align-items: center; gap: 7px; min-height: 32px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--line-strong); background: transparent; font-size: 13px; font-weight: 500; }
  .chip.on { background: var(--surface); border-color: var(--ink); }
  .dot { width: 8px; height: 8px; border-radius: 4px; }
  .grid-wrap { overflow-x: auto; }
  .wk, .grid { display: grid; grid-template-columns: repeat(7, minmax(92px, 1fr)); gap: 6px; }
  .wk { font-size: 12px; font-weight: 600; color: var(--ink-3); padding: 0 8px 6px; }
  .day { min-width: 0; min-height: 108px; border-radius: 12px; background: var(--surface); padding: 7px; display: flex; flex-direction: column; gap: 4px; text-align: left; cursor: pointer; transition: box-shadow 0.2s, transform 0.25s var(--spring); outline: none; }
  .day:hover { box-shadow: var(--shadow-lift); transform: translateY(-1px); }
  .day.out { background: #eef0f3; }
  .day.out .n { color: var(--ink-3); }
  .day.sel { box-shadow: 0 0 0 2px var(--ink); }
  .day.over { box-shadow: 0 0 0 2px var(--ink), var(--shadow-lift); background: #fafbfc; }
  .day:focus-visible { box-shadow: 0 0 0 2px var(--ink); }
  .day-top { display: flex; justify-content: space-between; align-items: center; }
  .n { width: 24px; height: 24px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600; }
  .n.today { background: var(--ink); color: #fff; }
  .logged { font-size: 11px; color: var(--ink-3); }
  .chips { display: flex; flex-direction: column; gap: 3px; }
  .c { display: flex; align-items: center; gap: 5px; padding: 3px 6px; border-radius: 6px; font-size: 11px; font-weight: 500; line-height: 1.3; cursor: grab; min-width: 0; }
  .cd { width: 6px; height: 6px; border-radius: 3px; flex: none; }
  .ct { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .c.done .ct { text-decoration: line-through; color: var(--ink-3); }
  .w { position: relative; display: flex; align-items: center; gap: 4px; border: 0; padding: 3px 6px; border-radius: 6px; font-size: 11px; font-weight: 600; color: #fff; text-align: left; min-width: 0; min-height: 19px; }
  .w.jl { border-top-left-radius: 0; border-bottom-left-radius: 0; margin-left: -13px; padding-left: 19px; }
  .w.jr { border-top-right-radius: 0; border-bottom-right-radius: 0; margin-right: -13px; }
  .w.past { opacity: 0.55; }
  .wt { font-weight: 500; opacity: 0.85; }
  .more { font-size: 11px; color: var(--ink-3); padding-left: 6px; }
  .bar { margin-top: auto; display: flex; gap: 2px; height: 4px; }
  .bar span { height: 4px; border-radius: 2px; min-width: 3px; }
  .panel { flex: 1 1 300px; max-width: 380px; background: var(--surface); border-radius: 18px; padding: 22px; display: flex; flex-direction: column; gap: 20px; position: sticky; top: 16px; }
  .panel h2 { margin: 2px 0 0; font-size: 22px; }
  .block { display: flex; flex-direction: column; gap: 8px; }
  .block-head { display: flex; justify-content: space-between; align-items: center; min-height: 30px; }
  .strong { font-weight: 600; }
  .due { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 0; text-align: left; }
  .dt { flex: 1; font-size: 13px; font-weight: 600; }
  .parent { display: block; font-size: 11px; font-weight: 500; color: var(--ink-3); }
  .dt.done { text-decoration: line-through; color: var(--ink-3); }
  .entry { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid #eef0f3; }
  .es { width: 4px; height: 30px; border-radius: 2px; flex: none; }
  .ei { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .et { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .plan { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 10px; border-radius: 10px; background: var(--sunken); border-left: 3px solid var(--c); flex-wrap: wrap; }
  .plan.missed { opacity: 0.75; }
  .plan-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: transparent; padding: 0; text-align: left; }
  .pt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .ptitle { font-size: 13px; font-weight: 600; }
  .ptitle.done { text-decoration: line-through; color: var(--ink-3); }
  .psub { font-size: 12px; color: var(--ink-2); }
  .miss { color: #b42318; font-weight: 600; }
  .pbar { order: 3; flex-basis: 100%; height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; }
  .pbar span { display: block; height: 4px; background: var(--c); }
  .pplay { width: 30px; height: 30px; border-radius: 15px; border: 0; background: var(--surface); display: inline-flex; align-items: center; justify-content: center; flex: none; }
  .pplay.on { background: var(--c); color: #fff; }
  .add { margin-top: 4px; border: 1px dashed #c9ced6; background: transparent; border-radius: 10px; min-height: 40px; font-size: 13px; color: var(--ink-2); }
  .add:hover { background: var(--sunken); }
  .adder { display: flex; flex-direction: column; gap: 6px; }
  .adder-row { display: flex; gap: 6px; }
</style>
