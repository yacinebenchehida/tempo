<script lang="ts">
  import type { Task, WorkBlock } from '../lib/types';
  import { clock, toggleWorkDay, plannedFor, blockLength, toast } from '../lib/store.svelte';
  import { addDays, addMonths, dayKey, startOfMonth, startOfWeek, months, weekHeader, fmtDur, fmtDayShort, parseDay } from '../lib/time';
  import { t, tp, cap } from '../lib/i18n.svelte';
  import Icon from './Icon.svelte';

  let { task, color }: { task: Task; color: string } = $props();

  let offset = $state(0);
  let showPast = $state(false);
  const month = $derived(addMonths(startOfMonth(clock.now), offset));
  const today = $derived(dayKey(clock.now));
  const blocks = $derived(task.workBlocks ?? []);
  const chosen = $derived(new Map(blocks.map((b) => [b.day, b])));

  const grid = $derived.by(() => {
    const first = startOfWeek(month);
    const out = [];
    for (let i = 0; i < 42; i++) {
      const d = addDays(first, i);
      out.push({ key: dayKey(d), n: d.getDate(), inMonth: d.getMonth() === month.getMonth() });
    }
    return out.slice(35).every((x) => !x.inMonth) ? out.slice(0, 35) : out;
  });

  const upcoming = $derived(blocks.filter((b) => b.day >= today));
  const past = $derived(blocks.filter((b) => b.day < today));
  const timedTotal = $derived(blocks.reduce((a, b) => a + blockLength(b), 0));

  let savedDay = $state<string | null>(null);
  let savedTimer: ReturnType<typeof setTimeout> | null = null;

  /** Changes save straight away; show it clearly. */
  function setTime(b: WorkBlock, from: string | null, to: string | null, announce = true) {
    b.from = from;
    b.to = to;
    if (!announce) return;
    savedDay = b.day;
    if (savedTimer) clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (savedDay = null), 2200);
    if (from && to) toast(t('Saved: {day}, {a}–{b}', { day: fmtDayShort(parseDay(b.day)), a: from, b: to }));
  }
  function addTime(b: WorkBlock) {
    setTime(b, '14:00', '16:00', false);
  }
</script>

{#snippet row(b: WorkBlock)}
  <li class:past={b.day < today}>
    <span class="day">{fmtDayShort(parseDay(b.day))}{#if b.day === today}<span class="tag">{t('Today')}</span>{/if}</span>
    {#if b.from !== null}
      <span class="times">
        <input class="input t" type="time" value={b.from} onchange={(e) => setTime(b, (e.currentTarget as HTMLInputElement).value || null, b.to)} aria-label={t('From')} />
        <span class="muted">–</span>
        <input class="input t" type="time" value={b.to ?? ''} onchange={(e) => setTime(b, b.from, (e.currentTarget as HTMLInputElement).value || null)} aria-label={t('To')} />
        <button class="icon-btn" aria-label={t('Remove the time')} title={t('Remove the time')} onclick={() => setTime(b, null, null, false)}><Icon name="x" size={12} /></button>
      </span>
    {:else}
      <button class="btn ghost small add-time" onclick={() => addTime(b)}><Icon name="clock" size={12} />{t('Add a time')}</button>
    {/if}
    {#if savedDay === b.day}
      <span class="saved pop"><Icon name="check" size={12} stroke={3} />{t('Saved')}</span>
    {:else}
      <span class="plan num muted">{plannedFor(task, b) ? fmtDur(plannedFor(task, b)) : ''}</span>
    {/if}
    <button class="icon-btn" aria-label={t('Remove this day')} onclick={() => toggleWorkDay(task, b.day)}><Icon name="trash" size={13} /></button>
  </li>
{/snippet}

<div class="picker" style:--c={color}>
  <div class="head">
    <button class="icon-btn" aria-label={t('Previous month')} onclick={() => offset--}><Icon name="left" size={14} /></button>
    <span class="m">{cap(months()[month.getMonth()])} {month.getFullYear()}</span>
    <button class="icon-btn" aria-label={t('Next month')} onclick={() => offset++}><Icon name="right" size={14} /></button>
  </div>
  <div class="wk">{#each weekHeader() as w}<span>{w.slice(0, 2)}</span>{/each}</div>
  <div class="grid">
    {#each grid as d (d.key)}
      {@const b = chosen.get(d.key)}
      <button
        class="d"
        class:out={!d.inMonth}
        class:on={!!b}
        class:today={d.key === today}
        class:due={d.key === task.due}
        class:past={d.key < today}
        onclick={() => toggleWorkDay(task, d.key)}
        aria-pressed={!!b}
        aria-label={fmtDayShort(parseDay(d.key))}
        title={d.key === task.due ? t('Due date') : undefined}
      >{d.n}{#if b?.from}<span class="dot"></span>{/if}</button>
    {/each}
  </div>

  {#if blocks.length}
    <ul class="list">
      {#each upcoming as b (b.day)}{@render row(b)}{/each}
    </ul>
    {#if past.length}
      <button class="btn ghost small" onclick={() => (showPast = !showPast)}>{showPast ? t('Hide past days') : tp(past.length, 'Show {n} past day', 'Show {n} past days')}</button>
      {#if showPast}<ul class="list">{#each past as b (b.day)}{@render row(b)}{/each}</ul>{/if}
    {/if}
    <div class="foot">
      <span>{tp(blocks.length, '{n} work day', '{n} work days')}{#if timedTotal}{' · '}{t('{d} scheduled', { d: fmtDur(timedTotal) })}{/if}</span>
      <button class="btn ghost small" onclick={() => (task.workBlocks = [])}>{t('Clear all')}</button>
    </div>
    <span class="auto muted"><Icon name="check" size={11} stroke={2.6} />{t('Changes are saved automatically. Close the panel when you are done.')}</span>
  {:else}
    <span class="muted hint">{t('Click the days you plan to work on this task. You can then give each one a time, e.g. 14:00–16:00.')}</span>
  {/if}
</div>

<style>
  .picker { border: 1px solid var(--line); border-radius: 14px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
  .head { display: flex; align-items: center; justify-content: space-between; }
  .m { font-weight: 600; font-size: 13px; }
  .wk, .grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; }
  .wk span { text-align: center; font-size: 11px; color: var(--ink-3); font-weight: 600; }
  .d { aspect-ratio: 1.25; border: 0; border-radius: 8px; background: transparent; font-size: 12px; font-weight: 500; color: var(--ink); position: relative; transition: background 0.15s, transform 0.2s var(--spring); }
  .d:hover { background: var(--sunken); }
  .d:active { transform: scale(0.92); }
  .d.out, .d.past:not(.on) { color: var(--ink-4); }
  .d.today { box-shadow: inset 0 0 0 1.5px var(--ink); }
  .d.on { background: var(--c); color: #fff; font-weight: 700; }
  .d.on.past { opacity: 0.55; }
  .d.due::after { content: ''; position: absolute; left: 50%; bottom: 3px; width: 14px; height: 2px; margin-left: -7px; border-radius: 1px; background: #b42318; }
  .d.on.due::after { background: #fff; }
  .dot { position: absolute; top: 4px; right: 5px; width: 4px; height: 4px; border-radius: 2px; background: #fff; }
  .list { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
  .list li { display: flex; align-items: center; gap: 6px; min-height: 38px; border-top: 1px solid #eef0f3; flex-wrap: wrap; padding: 3px 0; }
  .list li.past { opacity: 0.6; }
  .day { width: 84px; flex: none; font-size: 12.5px; font-weight: 600; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
  .tag { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 5px; background: var(--c); color: #fff; }
  .times { display: flex; align-items: center; gap: 3px; }
  .input.t { width: 94px; min-height: 30px; padding: 0 4px; font-size: 12.5px; }
  .add-time { color: var(--ink-3); }
  .plan { margin-left: auto; font-size: 12px; white-space: nowrap; }
  .foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--ink-2); min-height: 28px; }
  .hint { font-size: 12px; line-height: 1.45; }
  .saved { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 700; color: #1b7a43; white-space: nowrap; }
  .auto { display: flex; align-items: center; gap: 5px; font-size: 11.5px; }
</style>
