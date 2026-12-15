<script lang="ts">
  import { onMount } from 'svelte';
  import { db, ui, clock, projectById, minutesOf } from '../lib/store.svelte';
  import { tint } from '../lib/palette';
  import { addDays, dayKey, weekdaysShort, fmtTime, fmtDur } from '../lib/time';
  import { t } from '../lib/i18n.svelte';
  import type { Task, WorkBlock } from '../lib/types';

  let {
    weekStart,
    selected = $bindable(),
    visible
  }: { weekStart: Date; selected: string; visible: (projectId: string) => boolean } = $props();

  const H = 46; // pixels per hour
  const START = 6; // first hour shown
  const END = 24;
  const today = $derived(dayKey(clock.now));

  type Box = { task: Task; block: WorkBlock; color: string; top: number; height: number; lane: number; lanes: number };

  const cols = $derived.by(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(weekStart, i);
      const key = dayKey(d);
      const from = d.getTime();
      const to = addDays(d, 1).getTime();

      // Planned blocks with a time, laid out side by side when they overlap.
      const timed: Box[] = [];
      const untimed: { task: Task; color: string }[] = [];
      for (const task of db.tasks) {
        if (!visible(task.projectId)) continue;
        const color = projectById(task.projectId)?.color ?? '#8A909C';
        for (const block of task.workBlocks ?? []) {
          if (block.day !== key) continue;
          if (block.from && block.to && minutesOf(block.to) > minutesOf(block.from)) {
            const a = minutesOf(block.from), b = minutesOf(block.to);
            timed.push({ task, block, color, top: ((a - START * 60) / 60) * H, height: Math.max(18, ((b - a) / 60) * H), lane: 0, lanes: 1 });
          } else untimed.push({ task, color });
        }
      }
      timed.sort((x, y) => x.top - y.top);
      const ends: number[] = [];
      for (const bx of timed) {
        let lane = ends.findIndex((e) => e <= bx.top + 0.5);
        if (lane < 0) lane = ends.push(0) - 1;
        ends[lane] = bx.top + bx.height;
        bx.lane = lane;
      }
      for (const bx of timed) bx.lanes = ends.length;

      // What you actually tracked, as thin bars next to the plan.
      const logged = db.entries
        .filter((e) => visible(e.projectId) && e.start < to && (e.end ?? clock.now) > from)
        .map((e) => {
          const s = Math.max(e.start, from);
          const en = Math.min(e.end ?? clock.now, to);
          const ms = (x: number) => (x - from) / 60000;
          return {
            id: e.id,
            color: projectById(e.projectId)?.color ?? '#8A909C',
            top: ((ms(s) - START * 60) / 60) * H,
            height: Math.max(3, ((en - s) / 3600000) * H),
            title: `${db.tasks.find((x) => x.id === e.taskId)?.title ?? ''} · ${fmtTime(s)}–${fmtTime(en)} (${fmtDur(en - s)})`
          };
        })
        .filter((l) => l.top + l.height > 0);

      const due = db.tasks.filter((tk) => tk.due === key && visible(tk.projectId));
      return { d, key, timed, untimed, logged, due };
    });
  });

  const nowTop = $derived.by(() => {
    const n = new Date(clock.now);
    return ((n.getHours() * 60 + n.getMinutes() - START * 60) / 60) * H;
  });

  let scroller: HTMLDivElement;
  onMount(() => {
    scroller.scrollTop = (8 - START) * H;
  });
</script>

<div class="week">
  <div class="heads">
    <span></span>
    {#each cols as c (c.key)}
      <button class="dh" class:sel={c.key === selected} class:today={c.key === today} onclick={() => (selected = c.key)}>
        <span class="wd">{weekdaysShort()[c.d.getDay()]}</span>
        <span class="dn">{c.d.getDate()}</span>
      </button>
    {/each}
  </div>

  <div class="allday">
    <span class="ad-label">{t('Any time')}</span>
    {#each cols as c (c.key)}
      <div class="ad-col" class:sel={c.key === selected}>
        {#each c.untimed as u (u.task.id)}
          <button class="pill" style:background={u.color} onclick={() => (ui.openTaskId = u.task.id)} title={u.task.title}>{u.task.title}</button>
        {/each}
        {#each c.due as tk (tk.id)}
          {@const p = projectById(tk.projectId)}
          <button class="pill due" style:background={tint(p?.color ?? '#8A909C', 0.16)} onclick={() => (ui.openTaskId = tk.id)} title={t('Due') + ' · ' + tk.title}>
            <span class="flag" style:background={p?.color}></span>{tk.title}
          </button>
        {/each}
      </div>
    {/each}
  </div>

  <div class="scroller" bind:this={scroller}>
    <div class="body" style:height="{(END - START) * H}px">
      <div class="hours">
        {#each Array.from({ length: END - START }, (_, i) => START + i) as h}
          <span style:top="{(h - START) * H}px">{String(h).padStart(2, '0')}:00</span>
        {/each}
      </div>
      {#each cols as c (c.key)}
        <div class="col" class:sel={c.key === selected} class:today={c.key === today} role="presentation" onclick={() => (selected = c.key)}>
          {#each Array.from({ length: END - START }, (_, i) => i) as i}<span class="line" style:top="{i * H}px"></span>{/each}
          {#each c.logged as l (l.id)}
            <span class="logged" style:top="{l.top}px" style:height="{l.height}px" style:background={l.color} title={l.title}></span>
          {/each}
          {#each c.timed as bx (bx.task.id)}
            <button
              class="blk"
              style:top="{bx.top}px"
              style:height="{bx.height}px"
              style:left="calc({(bx.lane / bx.lanes) * 100}% + 12px)"
              style:width="calc({100 / bx.lanes}% - 15px)"
              style:--c={bx.color}
              style:background={tint(bx.color, 0.18)}
              onclick={(e) => { e.stopPropagation(); ui.openTaskId = bx.task.id; }}
              title="{bx.task.title} · {bx.block.from}–{bx.block.to}"
            >
              <span class="bt">{bx.task.title}</span>
              {#if bx.height > 30}<span class="bh num">{bx.block.from}–{bx.block.to}</span>{/if}
            </button>
          {/each}
          {#if c.key === today && nowTop > 0}<span class="now" style:top="{nowTop}px"></span>{/if}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .week { background: var(--surface); border-radius: 16px; overflow: hidden; display: flex; flex-direction: column; min-width: 640px; }
  .heads, .allday { display: grid; grid-template-columns: 52px repeat(7, minmax(0, 1fr)); }
  .heads { border-bottom: 1px solid var(--line); }
  .dh { border: 0; background: transparent; padding: 10px 4px 8px; display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .wd { font-size: 11px; font-weight: 600; color: var(--ink-3); text-transform: capitalize; }
  .dn { width: 30px; height: 30px; border-radius: 15px; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 15px; }
  .dh.today .dn { background: var(--ink); color: #fff; }
  .dh.sel .wd { color: var(--ink); }
  .dh.sel:not(.today) .dn { box-shadow: inset 0 0 0 2px var(--ink); }
  .allday { border-bottom: 1px solid var(--line); min-height: 34px; }
  .ad-label { font-size: 10px; color: var(--ink-3); padding: 8px 4px 0 6px; line-height: 1.2; }
  .ad-col { padding: 4px 3px; display: flex; flex-direction: column; gap: 3px; border-left: 1px solid #f0f1f4; min-width: 0; }
  .ad-col.sel, .col.sel { background: #fafbfc; }
  .pill { border: 0; border-radius: 6px; padding: 3px 6px; font-size: 11px; font-weight: 600; color: #fff; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 5px; }
  .pill.due { color: var(--ink); font-weight: 500; }
  .flag { width: 6px; height: 6px; border-radius: 3px; flex: none; }
  .scroller { height: 560px; overflow-y: auto; }
  .body { position: relative; display: grid; grid-template-columns: 52px repeat(7, minmax(0, 1fr)); }
  .hours { position: relative; }
  .hours span { position: absolute; right: 8px; transform: translateY(-50%); font-size: 10px; color: var(--ink-3); }
  .hours span:first-child { transform: none; }
  .col { position: relative; border-left: 1px solid #f0f1f4; }
  .line { position: absolute; left: 0; right: 0; border-top: 1px solid #f0f1f4; }
  .logged { position: absolute; left: 3px; width: 6px; border-radius: 3px; opacity: 0.55; }
  .blk { position: absolute; border: 0; border-left: 3px solid var(--c); border-radius: 6px; padding: 3px 6px; text-align: left; display: flex; flex-direction: column; gap: 1px; overflow: hidden; transition: transform 0.2s var(--spring), box-shadow 0.2s; }
  .blk:hover { transform: scale(1.02); box-shadow: var(--shadow-lift); z-index: 2; }
  .bt { font-size: 11.5px; font-weight: 700; line-height: 1.25; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }
  .bh { font-size: 10.5px; color: var(--ink-2); }
  .now { position: absolute; left: -1px; right: 0; height: 2px; background: #b42318; z-index: 3; }
  .now::before { content: ''; position: absolute; left: -4px; top: -3px; width: 8px; height: 8px; border-radius: 4px; background: #b42318; }
</style>
