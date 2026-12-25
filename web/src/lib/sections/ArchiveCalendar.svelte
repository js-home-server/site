<script>
	import { onMount, tick } from 'svelte';
	import ActionLink from '$lib/components/ActionLink.svelte';
	import { stamp } from '$lib/format.js';
	import { fetchWithTimeout } from '$lib/http.js';

	/* The JSON is treated as hostile: every string is rendered as text, and anything
	   the wrong shape throws inside a try and becomes a "Couldn't load" message. */
	const DATA = '/data/completeness/';
	const STALE_MS = 36 * 3600 * 1000;
	const DAY_MS = 86_400_000;
	const WEEKS = 53;
	/* Recording stopped for six days in August 2026. A 180-day average only says how the
	   archive runs now once it starts after that; until then the calendar shows the gap. */
	const SETTLED = '2026-08-24';

	const STREAMS = { trade: 'Trades', bar: 'Candles', mark: 'Mark and funding', oi: 'Open interest', liq: 'Liquidations', optrade: 'Option trades', opt: 'Option surface', optoi: 'Option OI', optchain: 'Option chain' };
	const EXCHANGES = ['Binance', 'Bybit', 'OKX', 'Deribit', 'Hyperliquid', 'Coinbase', 'Upbit'];
	const VENUE = { um: 'Binance USD-M', cm: 'Binance COIN-M', spot: 'Binance spot', bybit: 'Bybit linear', bybitinv: 'Bybit inverse', bybitspot: 'Bybit spot', okx: 'OKX swaps', okxinv: 'OKX inverse', okxspot: 'OKX spot', deribit: 'Deribit', deribitspot: 'Deribit spot', hl: 'Hyperliquid', coinbase: 'Coinbase', upbit: 'Upbit', opt: 'Binance options', deribitopt: 'Deribit options' };
	const LEVELS = [[99.9, '99.9 or more'], [98, '98 to 99.9'], [90, '90 to 98'], [-Infinity, 'Under 90']];

	/* hasOwn, so a venue called "constructor" is only ever its own name. */
	const label = (names, key) => (Object.hasOwn(names, key) ? names[key] : String(key));
	const level = (s) => LEVELS.findIndex(([floor]) => s >= floor);
	const tone = (d) => (d.recorded ? 'l' + level(d.score) : 'none');
	const big = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'k' : String(n));
	const pct = (s) => (s === 100 ? '100%' : s.toFixed(2) + '%');
	const utc = (d) => new Date(d + 'T00:00:00Z');
	const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
	const say = (d, options) => utc(d).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
	const says = (d) => `${say(d.day, { day: 'numeric', month: 'long' })}, ${d.recorded ? pct(d.score) : 'nothing recorded'}`;

	let index = $state.raw(null);
	let failed = $state(false);
	let picked = $state('');
	let page = $state(0); // how many calendars back from the newest
	let shown = $state.raw(null); // { at, view }: the day on screen; view is null if its file failed
	let tip = $state.raw(null);
	let gridEl = $state();
	let scrollEl = $state();
	let tipEl = $state();

	async function get(name) {
		/* no-cache revalidates, so a fresh index never meets a stale month file. */
		const response = await fetchWithTimeout(DATA + name, { cache: 'no-cache' }, 20_000);
		if (!response.ok) throw new Error(`${name}: ${response.status}`);
		return response.json();
	}

	const months = {};
	async function loadDay(d) {
		const m = d.slice(0, 7);
		try {
			return describe((await (months[m] ??= get(`${m}.json`)))[d]);
		} catch (error) {
			delete months[m]; // so choosing the day again retries
			throw error;
		}
	}

	/* Rounded down, like the scores: 99.996 must not read as 100. */
	function average(days) {
		return pct(Math.floor((days.reduce((sum, d) => sum + d.score, 0) / days.length) * 100 + 1e-6) / 100);
	}

	/* Everything the index feeds the page, worked out here so a bad file fails here. */
	function summarise(x) {
		const days = x.days;
		for (const d of days) if (Number.isNaN(+utc(d.day)) || !Number.isFinite(d.score)) throw new Error('bad index');
		const spans = [7, 30, 180].filter((n) => days.length >= n && (n < 180 || days.at(-n).day >= SETTLED));
		return {
			days,
			at: new Map(days.map((d, i) => [d.day, i])),
			averages: spans.map((n) => [`Last ${n} days`, average(days.slice(-n))]),
			updated: stamp(x.built),
			/* An unreadable date counts as out of date. */
			stale: !(Date.now() - new Date(x.built ?? NaN) <= STALE_MS)
		};
	}

	/* 53 whole weeks, Monday first, the newest ending with the archive's last day. The size
	   never changes; older days are a page back. */
	const start = (days, back) => {
		const last = +utc(days.at(-1).day);
		return last - ((new Date(last).getUTCDay() + 6) % 7) * DAY_MS - (WEEKS * (back + 1) - 1) * 7 * DAY_MS;
	};
	const pageOf = (d) => Math.max(0, Math.ceil((start(index.days, 0) - +utc(d)) / (WEEKS * 7 * DAY_MS)));
	const lastPage = $derived(index?.days.length ? pageOf(index.days[0].day) : 0);

	const calendar = $derived.by(() => {
		if (!index?.days.length) return null;
		const from = start(index.days, page);
		const cells = Array.from({ length: WEEKS * 7 }, (_, n) => {
			const id = iso(from + n * DAY_MS);
			return { id, day: index.days[index.at.get(id)], place: `grid-column:${Math.floor(n / 7) + 2};grid-row:${(n % 7) + 2}` };
		});
		/* A month is named over its first full week, if there is room for the name. */
		const names = cells.filter((c, n) => n % 7 === 0 && +c.id.slice(8) <= 7 && n / 7 < WEEKS - 1);
		return {
			cells,
			names: names.map((c) => ({ id: c.id, text: say(c.id, { month: 'short' }), place: c.place })),
			title: page ? `${say(cells[0].id, { month: 'short', year: 'numeric' })} to ${say(cells.at(-1).id, { month: 'short', year: 'numeric' })}` : 'Last 12 months'
		};
	});

	/* A day's JSON as the finished text the template prints. */
	function describe(x) {
		if (!x.recorded) return { recorded: false };

		const cell = (s, rows) => {
			if (s == null) return rows ? { tone: 'rows', text: `${big(rows)} rows` } : { tone: 'absent', text: '–' };
			return { tone: 'q' + level(s), text: s === 100 ? '100' : s.toFixed(s < 99 ? 1 : 2) };
		};
		const row = (scores = {}, rows = {}) => Object.keys(STREAMS).map((s) => cell(scores[s], rows[s]));
		const more = Object.keys(x.exchanges).filter((e) => !EXCHANGES.includes(e));

		let gap = 'Nothing was found missing.';
		if (x.gap) {
			const { stream, venue, what, from, to, more: others } = x.gap;
			gap = `Largest gap: ${label(STREAMS, stream).toLowerCase().replace(' oi', ' OI')}, ${label(VENUE, venue)}, ${what}`;
			if (from) gap += others ? `, ${big(others + 1)} times, the longest ${from}–${to}` : `, ${from}–${to}`;
		}

		return {
			recorded: true,
			facts: `${big(x.trades)} trades · $${big(x.usd)} traded · ${(x.bytes / 1e6).toFixed(0)} MB · ${x.machines === 2 ? 'both machines' : 'one machine'}`,
			table: [...EXCHANGES, ...more].map((name) => ({ name, cells: row(x.exchanges[name], x.unscored[name]) })),
			all: row(x.streams),
			gap
		};
	}

	async function open(d) {
		picked = d;
		page = pageOf(d);
		tick().then(() => {
			const el = gridEl?.querySelector(`[data-day="${d}"]`);
			if (el && scrollEl) scrollEl.scrollLeft = el.offsetLeft - scrollEl.clientWidth / 2;
		});
		const view = await loadDay(d).catch(() => null);
		if (picked === d) shown = { at: index.at.get(d), view }; // else another was chosen meanwhile
	}

	function go(at) {
		const d = index.days[at]?.day;
		if (!d) return;
		history.replaceState(history.state, '', '#' + d);
		return open(d);
	}

	function onHash() {
		const d = location.hash.slice(1);
		if (index?.at.has(d)) open(d);
	}

	onMount(async () => {
		try {
			index = summarise(await get('index.json'));
		} catch {
			failed = true;
			return;
		}
		if (index.at.has(location.hash.slice(1))) onHash();
		else if (index.days.length) open(index.days.at(-1).day);
	});

	/* The newest day on the page, or the oldest if it is the first page. */
	function turn(back) {
		page = back;
		const seen = calendar.cells.filter((c) => c.day);
		if (seen.length) go(index.at.get(seen.at(-1).id));
	}

	/* One tab stop for the whole calendar; the arrows move by day and by week. */
	async function keys(event) {
		const by = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
		if (!by) return;
		event.preventDefault();
		const at = Math.max(0, Math.min(index.days.length - 1, index.at.get(picked) + by));
		go(at);
		await tick();
		gridEl?.querySelector(`[data-day="${index.days[at].day}"]`)?.focus();
	}

	function hover(event) {
		const el = event.target.closest?.('.grid button');
		tip = el ? { el, text: says(index.days[index.at.get(el.dataset.day)]) } : null;
	}

	/* Above whatever it describes if there is room, else below, and never off the side. */
	$effect(() => {
		if (!tip || !tipEl) return;
		const r = tip.el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
		tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
		tipEl.style.top = (r.top - h - 8 > 0 ? r.top - h - 8 : r.bottom + 8) + 'px';
	});
</script>

<svelte:window onhashchange={onHash} onscrollcapture={() => (tip = null)} />
<svelte:document onmouseover={hover} />

{#snippet arrows(what, previous, next)}
	<div class="arrows">
		<button type="button" aria-label="Previous {what}" disabled={!previous} onclick={previous}>←</button>
		<button type="button" aria-label="Next {what}" disabled={!next} onclick={next}>→</button>
	</div>
{/snippet}

<section class="page calendar-page">
	<div class="surface-box">
		<ActionLink direction="back" href="/projects/archive/">Market data archive</ActionLink>
		<div class="head">
			<h1>Archive completeness</h1>
			{#if index}
				<dl>
					{#each index.averages as [name, value] (name)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}
				</dl>
			{/if}
		</div>

		{#if failed}
			<p class="prose" role="alert">Couldn't load the calendar. Please try again later.</p>
		{:else if !index}
			<p class="prose">Loading the calendar.</p>
		{:else if !calendar}
			<p class="prose">No days have been scored yet.</p>
		{:else}
			<div class="bar">
				<h2>{calendar.title}</h2>
				{#if lastPage}
					{@render arrows('12 months', page < lastPage && (() => turn(page + 1)), page > 0 && (() => turn(page - 1)))}
				{/if}
				<p class="quiet" class:stale={index.stale} data-testid="updated">
					Updated {index.updated}{index.stale ? ', out of date' : ''}
				</p>
			</div>

			<div class="scroll" bind:this={scrollEl}>
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys belong to the buttons inside) -->
				<div class="grid" role="group" aria-label="Days" bind:this={gridEl} onkeydown={keys}>
					{#each ['Mon', 'Wed', 'Fri'] as name, i (name)}<span style="grid-column:1;grid-row:{i * 2 + 2}">{name}</span>{/each}
					{#each calendar.names as m (m.id)}<span style="{m.place};grid-row:1">{m.text}</span>{/each}
					{#each calendar.cells as c (c.id)}
						{#if c.day}
							<button
								type="button"
								class={tone(c.day)}
								style={c.place}
								data-day={c.id}
								tabindex={c.id === picked ? 0 : -1}
								aria-pressed={c.id === picked}
								aria-label={says(c.day)}
								onclick={() => go(index.at.get(c.id))}
							></button>
						{:else}<i style={c.place}></i>{/if}
					{/each}
				</div>
			</div>

			<div class="key">
				{#each LEVELS as [, text], i (text)}<span><i class="l{i}"></i>{text}</span>{/each}
				<span><i class="none"></i>Nothing recorded</span>
			</div>
		{/if}

		{#if shown}
			{@const { at, view } = shown}
			{@const day = index.days[at]}
			<section class="day" data-testid="day-detail">
				<div class="top">
					<div class="title" aria-live="polite">
						<h2>{say(day.day, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
						<strong class="t{level(day.score)}">{day.recorded ? pct(day.score) : 'No data'}</strong>
						{#if view?.recorded}<p class="quiet">{view.facts}</p>{/if}
					</div>
					{@render arrows('day', at > 0 && (() => go(at - 1)), at < index.days.length - 1 && (() => go(at + 1)))}
				</div>

				{#if !view}
					<p class="prose">Couldn't load this day. Please try again later.</p>
				{:else if !view.recorded}
					<p class="prose">
						Nothing was recorded on this day. Trades and candles may still be available from the
						exchanges. Open interest, option snapshots and most liquidations are gone.
					</p>
				{:else}
					<div class="scroll">
						<table>
							<thead>
								<tr><td></td>{#each Object.values(STREAMS) as name (name)}<th scope="col">{name}</th>{/each}</tr>
							</thead>
							<tbody>
								{#each view.table as row (row.name)}
									<tr>
										<th scope="row">{row.name}</th>
										{#each row.cells as c}<td><span class={c.tone}>{c.text}</span></td>{/each}
									</tr>
								{/each}
							</tbody>
							<tfoot>
								<tr><th scope="row">All</th>{#each view.all as c}<td><span class={c.tone}>{c.text}</span></td>{/each}</tr>
							</tfoot>
						</table>
					</div>
					<p class="quiet">{view.gap}</p>
					<p class="quiet faint">Percent complete. A row count means recorded but not scored. A dash means not offered or not recorded.</p>
				{/if}
			</section>
		{/if}

		<details>
			<summary>How the score works</summary>
			<p>A day's score is the plain average of its nine columns, or of those being recorded that day. Scores are rounded down, so 100 means nothing was found missing.</p>
			<p><strong>What should be there</strong> is judged from the archive itself. A symbol owes data for every interval between the first and last time it was ever seen, so one that stopped for good is treated as delisted, not missing.</p>
			<p><strong>Trades</strong> are checked by trade ids where the exchange numbers them (from 22 September 2026), otherwise against the exchange's own candle volume. Spot trades before that date (Bybit spot until 18 October) can only show full outages, so small losses there are invisible.</p>
			<p><strong>Liquidations</strong> are scored by the share of the day a recorder was connected, for Binance and Bybit only, because neither publishes a history to check against. Binance sends at most one per symbol each second. OKX gives out a sample.</p>
			<p><strong>Left out:</strong> times the exchange itself sent nothing, minutes Bybit skips because a price didn't change, and option expiries with too few strikes to compute a surface.</p>
		</details>
	</div>
</section>

{#if tip}<div class="tip" aria-hidden="true" bind:this={tipEl}>{tip.text}</div>{/if}

<style>
	/* --full is the one colour here the site has no variable for. */
	.calendar-page {
		--full: #3f7d58;
		--empty: color-mix(in srgb, var(--color-foreground) 5%, var(--color-background));

		/* Or a wide table inside sets the width of the whole page. */
		grid-template-columns: minmax(0, 1fr);
		padding-top: clamp(1.5rem, 4vh, 3rem);
	}

	/* The score's four steps, as a fill (l), as text (t) and as a table cell (q). */
	.l0 { background: var(--full); }
	.l1 { background: var(--mint); }
	.l2 { background: var(--amber); }
	.l3 { background: var(--coral); }
	.none { background: repeating-linear-gradient(135deg, var(--color-ring) 0 1px, transparent 1px 4px); }
	.t0,
	.t1 { color: var(--mint); }
	.t2 { color: var(--amber); }
	.t3 { color: var(--coral); }

	h1,
	h2 {
		margin: 0;
		font-size: var(--fs-base);
		font-weight: 700;
		line-height: 1.4;
	}

	h2 {
		font-size: var(--fs-subhead);
		letter-spacing: -0.01em;
	}

	.quiet {
		margin: 0;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		line-height: 1.6;
	}

	.quiet.faint {
		color: var(--text-faint);
	}

	.quiet.stale {
		color: var(--amber);
	}

	.scroll {
		overflow-x: auto;
		padding: 4px;
		margin: 0 -4px;
	}

	/* --- averages ----------------------------------------------------------- */

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: space-between;
		gap: 0.8rem 2rem;
		margin: 1.1rem 0 1.6rem;
		padding-bottom: 1.6rem;
		border-bottom: 1px solid var(--color-border);
	}

	dl {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem 2.25rem;
		margin: 0;
	}

	dt {
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	dd {
		margin: 0;
		font-size: var(--fs-subhead);
		font-weight: 700;
		letter-spacing: -0.01em;
		line-height: 1.3;
	}

	/* --- calendar ------------------------------------------------------------ */

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 1.25rem;
		margin-bottom: 1rem;
	}

	.bar .quiet {
		margin-left: auto;
	}

	.arrows {
		display: flex;
		gap: 0.35rem;
	}

	.arrows button {
		width: 2.25rem;
		height: 2.25rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-control);
		font-family: var(--font-mono);
		cursor: pointer;
	}

	.arrows button:hover {
		border-color: var(--mint);
		color: var(--mint);
	}

	.arrows button:disabled {
		opacity: 0.3;
		pointer-events: none;
	}

	.grid {
		position: relative;
		display: grid;
		grid-template-columns: 2.4rem repeat(53, minmax(0, 1fr));
		grid-template-rows: 1.4rem;
		gap: 3px;
		min-width: 58rem;
	}

	.grid > :is(i, button) {
		aspect-ratio: 1;
		border-radius: 3px;
	}

	.grid > i {
		background: var(--empty);
	}

	.grid span {
		align-self: center;
		width: 0;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		line-height: 1;
		white-space: nowrap;
	}

	.grid button {
		cursor: pointer;
	}

	.grid button:hover {
		filter: brightness(1.25);
	}

	.grid button[aria-pressed='true'] {
		box-shadow: 0 0 0 2px var(--color-background), 0 0 0 3.5px var(--color-foreground);
	}

	.grid button:focus-visible {
		outline-offset: 4px;
	}

	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 1.2rem;
		margin-top: 1rem;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	.key span {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}

	.key i {
		width: 0.65rem;
		height: 0.65rem;
		border-radius: 2px;
	}

	/* --- the chosen day ------------------------------------------------------- */

	.day {
		margin-top: 1.6rem;
		padding-top: 1.4rem;
		border-top: 1px solid var(--color-border);
	}

	.top {
		display: flex;
		align-items: start;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 0.9rem;
	}

	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.2rem 1.1rem;
	}

	.title strong {
		font-size: var(--fs-subhead);
		line-height: 1.4;
	}

	/* --- exchanges against streams --------------------------------------------- */

	table {
		width: 100%;
		min-width: 54rem;
		margin-bottom: 0.7rem;
		border-collapse: collapse;
		table-layout: fixed;
	}

	th,
	td {
		padding: 0.15rem;
		text-align: center;
	}

	thead td {
		width: 7rem;
	}

	thead th {
		padding-bottom: 0.4rem;
		color: var(--text-faint);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		font-weight: 400;
		line-height: 1.25;
		vertical-align: bottom;
	}

	:is(tbody, tfoot) th {
		padding-left: 0;
		font-size: var(--fs-sm);
		font-weight: 500;
		text-align: left;
	}

	td span {
		--on: var(--full);

		display: block;
		padding: 0.28rem 0;
		border-radius: 0.2rem;
		background: color-mix(in srgb, var(--on) 16%, var(--color-background));
		color: var(--on);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		line-height: 1.4;
	}

	td .q0 { color: var(--text-dim); }
	td .q1 { --on: var(--mint); }
	td .q2 { --on: var(--amber); }
	td .q3 { --on: var(--coral); }

	td .rows {
		background: none;
		box-shadow: inset 0 0 0 1px var(--color-border);
		color: var(--text-dim);
	}

	td .absent {
		background: none;
		color: var(--color-ring);
	}

	tfoot :is(th, td) {
		padding-top: 0.45rem;
	}

	tfoot th {
		color: var(--text-dim);
	}

	tfoot td span {
		background: none;
	}

	/* --- method ----------------------------------------------------------------- */

	details {
		margin-top: 1.75rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--color-border);
	}

	summary {
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		line-height: 2.4;
		cursor: pointer;
	}

	summary:hover {
		color: var(--color-foreground);
	}

	details p {
		max-width: 72ch;
		margin: 0.3rem 0 0.8rem;
		color: var(--text-dim);
		line-height: 1.6;
	}

	details strong {
		color: var(--color-foreground);
	}

	.tip {
		position: fixed;
		z-index: 9;
		padding: 0.35rem 0.6rem;
		border: 1px solid var(--color-ring);
		border-radius: var(--radius-control);
		background: var(--color-background);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		white-space: nowrap;
		pointer-events: none;
	}

	@media (max-width: 48rem) {
		.bar .quiet {
			width: 100%;
			margin-left: 0;
		}
	}
</style>
