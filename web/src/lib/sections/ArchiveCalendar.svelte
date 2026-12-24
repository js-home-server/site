<script>
	import { onMount, tick } from 'svelte';
	import ActionLink from '$lib/components/ActionLink.svelte';
	import { stamp } from '$lib/format.js';
	import { fetchWithTimeout } from '$lib/http.js';

	/* The JSON is treated as hostile: every string is rendered as text, and anything
	   the wrong shape throws inside a try and becomes a "Couldn't load" message. */
	const DATA = '/data/completeness/';
	const STALE_MS = 36 * 3600 * 1000;

	const NAME = { trade: 'Trades', bar: 'Candles', mark: 'Mark price and funding', oi: 'Open interest', liq: 'Liquidations', optrade: 'Option trades', opt: 'Option surface', optoi: 'Option open interest', optchain: 'Option chain' };
	const VENUE = { um: 'Binance USD-M', cm: 'Binance COIN-M', spot: 'Binance spot', bybit: 'Bybit linear', bybitinv: 'Bybit inverse', bybitspot: 'Bybit spot', okx: 'OKX swaps', okxinv: 'OKX inverse', okxspot: 'OKX spot', deribit: 'Deribit', deribitspot: 'Deribit spot', hl: 'Hyperliquid', coinbase: 'Coinbase', upbit: 'Upbit', opt: 'Binance options', deribitopt: 'Deribit options' };
	const UNIT = { trade: 'symbol-minutes', bar: 'symbol-minutes', mark: 'symbol-minutes', oi: 'symbol-minutes', opt: 'snapshots', optoi: 'snapshots', optchain: 'minutes' };
	const CHECK = { ids: 'Trade ids', candles: 'Exchange candles', 'outages only': 'Full outages only', 'time watched': 'Time connected', 'not scored': 'Not scored', 'every minute': 'One row a minute', 'every 5 minutes': 'One row per 5 min' };
	const LEVELS = [[99.9, '99.9 or more'], [98, '98 to 99.9'], [90, '90 to 98'], [-Infinity, 'Under 90']];

	/* hasOwn, so a venue called "constructor" is only ever its own name. */
	const label = (names, key) => (Object.hasOwn(names, key) ? names[key] : String(key));
	const unitOf = (stream) => (Object.hasOwn(UNIT, stream) ? UNIT[stream] : '');
	const level = (s) => LEVELS.findIndex(([floor]) => s >= floor);
	const num = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: n < 10 ? 2 : 0 });
	const big = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'k' : String(n));
	const pct = (s) => (s == null ? '–' : s === 100 ? '100%' : s.toFixed(2) + '%');
	const utc = (d) => new Date(d + 'T00:00:00Z');
	const say = (d, options) => utc(d).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
	const span = (times) => times.map(([a, b]) => `${a}–${b}`).join(', ');
	const noHistory = (s, v) => ['oi', 'opt', 'optoi', 'optchain', 'liq'].includes(s) || (s === 'mark' && ['hl', 'deribit'].includes(v));

	let index = $state.raw(null);
	let failed = $state(false);
	let by = $state('');
	let picked = $state('');
	let shown = $state.raw(null); // { at, view }: the day on screen; view is null if its file failed
	let tip = $state.raw(null);
	let dayEl = $state();
	let titleEl = $state();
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

	/* Everything the index feeds the page, worked out here so a bad file fails here. */
	function summarise(x) {
		const scoreOk = (s) => s === null || Number.isFinite(s);
		for (const d of x.days) {
			if (Number.isNaN(+utc(d.day)) || !Number.isFinite(d.score) || !Object.values(d.streams).every(scoreOk)) throw new Error('bad index');
		}
		const days = x.days;
		const none = days.filter((d) => !d.recorded);
		const tail = days.slice(-30);
		const average = Math.floor((tail.reduce((sum, d) => sum + d.score, 0) / tail.length) * 100) / 100;
		const dayMonth = { day: 'numeric', month: 'long' };
		return {
			days,
			title: days.length ? `${days.filter((d) => d.score >= 99.9).length} of ${days.length} days are at least 99.9% complete` : 'Archive completeness',
			intro: days.length
				? `The last 30 days average ${average}%. ${none.length ? `${none.length} days have nothing recorded, ${say(none[0].day, dayMonth)} to ${say(none.at(-1).day, dayMonth)}. ` : ''}The archive runs from ${say(x.first, dayMonth)} to ${say(x.last, { ...dayMonth, year: 'numeric' })}. Choose a day for its detail.`
				: 'No days have been scored yet.',
			streams: Object.keys(NAME).filter((k) => days.some((d) => Object.hasOwn(d.streams, k))),
			stopped: x.stopped.map((s) => `${s.symbol} on ${label(VENUE, s.venue)} (${say(s.last, { day: 'numeric', month: 'short' })})`),
			updated: stamp(x.built),
			/* An unreadable date counts as out of date. */
			stale: !(Date.now() - new Date(x.built ?? NaN) <= STALE_MS)
		};
	}

	/* One entry per month: the blanks before the 1st, then a cell per date. */
	let calendar = $derived.by(() => {
		if (!index) return [];
		const known = new Map(index.days.map((d) => [d.day, d]));
		return [...new Set(index.days.map((d) => d.day.slice(0, 7)))].map((m) => ({
			id: m,
			lead: (utc(m + '-01').getUTCDay() + 6) % 7,
			cells: Array.from({ length: new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate() }, (_, i) => {
				const id = `${m}-${String(i + 1).padStart(2, '0')}`;
				const d = known.get(id);
				if (!d) return { id, n: i + 1 };
				const s = by ? d.streams[by] : d.score;
				return {
					id,
					n: i + 1,
					day: d,
					tone: !d.recorded ? 'none' : s == null ? 'na' : 'l' + level(s),
					text: !d.recorded ? 'None' : s == null ? '–' : s === 100 ? '100' : s.toFixed(s < 99 ? 1 : 2),
					says: `${say(id, { day: 'numeric', month: 'long' })}, ${!d.recorded ? 'nothing recorded' : s == null ? 'not collected' : s + ' percent'}`
				};
			})
		}));
	});

	function describeGap(stream, v, g) {
		const n = g.symbols.length;
		const things = stream === 'opt' || stream === 'optoi' ? 'expiries' : 'symbols';
		return {
			stream: label(NAME, stream),
			venue: label(VENUE, v.venue),
			who: n === 1 && g.symbols[0] === 'all' ? 'Whole feed' : n === v.series && n > 1 ? `All ${n} ${things}` : n > 3 ? `${n} ${things}` : g.symbols.join(', '),
			symbols: n > 3 ? g.symbols.join(', ') : null,
			times: g.times.length ? span(g.times) + (g.more ? ` and ${num(g.more)} more gaps` : '') : 'Time not known',
			lost: num(g.lost),
			unit: v.unit === 'trades' ? 'trades' : v.unit === 'minutes watched' ? 'minutes unwatched' : unitOf(stream),
			history: noHistory(stream, v.venue) ? 'Cannot be refetched' : 'Exchange keeps a history'
		};
	}

	/* The day in 96 quarter-hours, each null or what is missing from it. */
	function strip(venues) {
		const missing = new Array(96).fill(0);
		let owed = 0;
		for (const v of venues) {
			if (v.score == null) continue;
			owed += v.owed;
			for (const [i, share] of v.bins || []) missing[i] += share * v.owed;
		}
		return missing.map((x, i) => {
			const p = owed ? x / owed : 0;
			if (!p) return null;
			const at = `${String(i >> 2).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`;
			return { tone: p >= 0.1 ? 'l3' : 'l2', text: `${at} UTC: ${p < 0.0001 ? 'under 0.01' : (p * 100).toFixed(2)}% missing` };
		});
	}

	/* A day's JSON as the finished text the template prints. */
	function describe(x) {
		if (!x.recorded) return { recorded: false };

		const gaps = x.streams
			.flatMap((s) => s.venues.flatMap((v) => (v.gaps || []).map((g) => ({ share: g.lost / Math.max(v.owed, 1), row: describeGap(s.stream, v, g) }))))
			.sort((a, b) => b.share - a.share)
			.map((g) => g.row);
		const rest = x.streams.flatMap((s) =>
			s.venues.filter((v) => v.rest).map((v) => `${label(NAME, s.stream)}, ${label(VENUE, v.venue)}: ${num(v.rest.symbols)} smaller gaps, ${num(v.rest.lost)} ${unitOf(s.stream)}`)
		);

		/* Each note is its bold opening and what follows it. */
		const notes = [];
		if (x.dark?.length) notes.push(['Nothing at all was being recorded', ` at ${span(x.dark)}.`]);
		for (const f of x.nofunding || []) {
			notes.push([`${label(VENUE, f.venue)} has ${num(f.n)} mark price rows without funding`, ` at ${span(f.times.slice(0, 8))}. The price is there; the minute's funding rate can't be recovered. The score doesn't count this.`]);
		}
		const offline = new Map();
		for (const s of x.streams) {
			for (const v of s.venues) {
				if (!v.offline) continue;
				const venue = label(VENUE, v.venue), times = span(v.offline), key = JSON.stringify([venue, times]);
				if (!offline.has(key)) offline.set(key, { venue, times, streams: [] });
				offline.get(key).streams.push(label(NAME, s.stream).toLowerCase());
			}
		}
		for (const o of offline.values()) notes.push([`${o.venue}: the exchange sent no ${o.streams.join(' or ')}`, ` at ${o.times}. Not counted as missing.`]);
		for (const v of x.streams.flatMap((s) => s.venues)) {
			if (!v.thin) continue;
			const symbols = [...new Set(v.thin.symbols)];
			notes.push([`${num(v.thin.n)} ${label(VENUE, v.venue)} surfaces were too thin to compute`, ` (${symbols.slice(0, 6).join(', ')}${symbols.length > 6 ? ' and others' : ''}). Not counted as missing.`]);
		}

		return {
			recorded: true,
			score: pct(x.score),
			tone: 't' + level(x.score),
			facts: [
				['Trades', big(x.streams.find((s) => s.stream === 'trade')?.rows || 0)],
				['Value traded', '$' + big(x.usd || 0)],
				['Size on disk', (x.bytes / 1e6).toFixed(0) + ' MB'],
				['Recorded by', x.machines === 2 ? 'Both machines' : 'One machine'],
				['Rows refetched live', big(x.refetched || 0)]
			],
			gaps,
			rest,
			notes,
			streams: x.streams.map((s) => ({
				name: label(NAME, s.stream),
				rows: big(s.rows),
				score: pct(s.score),
				strip: strip(s.venues),
				venues: s.venues.map((v) => [label(VENUE, v.venue), num(v.rows), v.series ?? '–', v.whole ?? '–', pct(v.score), label(CHECK, v.check)])
			}))
		};
	}

	const position = (d) => index?.days.findIndex((x) => x.day === d) ?? -1;

	async function open(d, jump) {
		picked = d;
		const view = await loadDay(d).catch(() => null);
		if (picked !== d) return; // another day was chosen while this one loaded
		shown = { at: position(d), view };
		if (!jump) return;
		await tick();
		dayEl?.scrollIntoView(); // smooth or not is app.css's call, by reduced-motion
		titleEl?.focus({ preventScroll: true });
	}

	function go(d) {
		if (location.hash.slice(1) === d) open(d, true);
		else location.hash = d;
	}

	function onHash() {
		const d = location.hash.slice(1);
		if (position(d) >= 0) open(d, true);
	}

	onMount(async () => {
		try {
			index = summarise(await get('index.json'));
		} catch {
			failed = true;
			return;
		}
		if (position(location.hash.slice(1)) >= 0) onHash();
		else if (index.days.length) open(index.days.at(-1).day, false);
	});

	function hover(event) {
		const el = event.target.closest?.('.cal button[data-day], .strip i[data-t]');
		if (!el) return (tip = null);
		const d = index.days[position(el.dataset.day)];
		tip = d
			? {
					el,
					title: say(d.day, { weekday: 'long', day: 'numeric', month: 'long' }),
					text: d.recorded ? '' : 'Nothing recorded',
					rows: d.recorded ? Object.entries(d.streams).map(([k, s]) => [label(NAME, k), pct(s)]) : []
				}
			: { el, text: el.dataset.t, rows: [] };
	}

	/* Above whatever it describes if there is room, else below, and never off the side. */
	$effect(() => {
		if (!tip || !tipEl) return;
		const r = tip.el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
		tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
		tipEl.style.top = (r.top - h - 8 > 0 ? r.top - h - 8 : r.bottom + 8) + 'px';
	});
</script>

<svelte:window onhashchange={onHash} onscroll={() => (tip = null)} />
<svelte:document
	onmouseover={hover}
	onfocusin={(event) => event.target.matches(':focus-visible') && hover(event)}
	onfocusout={() => (tip = null)}
/>

{#snippet gapRow(g)}
	<div class="gap">
		<div><strong>{g.stream}</strong><em>{g.venue}</em></div>
		<div>
			{#if g.symbols}
				<details><summary>{g.who}</summary><div class="symbols">{g.symbols}</div></details>
			{:else}{g.who}{/if}
			<em>{g.times}</em>
		</div>
		<div class="lost"><b>{g.lost}</b> {g.unit}<em>{g.history}</em></div>
	</div>
{/snippet}

<section class="page calendar-page">
	<div class="surface-box">
		<ActionLink direction="back" href="/projects/archive/">Market data archive</ActionLink>
		<h1>{index?.title ?? 'Archive completeness'}</h1>
		<p class="prose" role={failed ? 'alert' : undefined}>
			{failed ? "Couldn't load the calendar. Please try again later." : (index?.intro ?? 'Loading the calendar.')}
		</p>
		{#if index}
			<p class="updated" class:stale={index.stale} data-testid="updated">
				Last updated {index.updated}{index.stale ? ', out of date' : ''}
			</p>
		{/if}

		{#if !failed}
			<div class="bar">
				<label>
					Colour the calendar by
					<select bind:value={by} data-testid="stream-select">
						<option value="">Overall score</option>
						{#each index?.streams ?? [] as k (k)}<option value={k}>{NAME[k]}</option>{/each}
					</select>
				</label>
				<div class="key">
					{#each LEVELS as [, text], i (text)}<span><i class="l{i}"></i>{text}</span>{/each}
					<span><i class="none"></i>Nothing recorded</span>
				</div>
			</div>
		{/if}

		<div class="cal">
			{#each calendar as month (month.id)}
				<div>
					<h2>{say(month.id + '-01', { month: 'long', year: 'numeric' })}</h2>
					<div class="month">
						{#each ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as name (name)}<b>{name}</b>{/each}
						{#each { length: month.lead }}<div></div>{/each}
						{#each month.cells as cell (cell.id)}
							{#if cell.day}
								<button
									type="button"
									class="cell {cell.tone}"
									data-day={cell.id}
									aria-pressed={cell.id === picked}
									aria-label={cell.says}
									onclick={() => go(cell.id)}><span>{cell.n}</span><small>{cell.text}</small></button
								>
							{:else}
								<div class="cell"><span>{cell.n}</span></div>
							{/if}
						{/each}
					</div>
				</div>
			{/each}
		</div>

		<section class="day" data-testid="day-detail" aria-live="polite" hidden={!shown} bind:this={dayEl}>
			{#if shown}
				{@const { at, view } = shown}
				{@const previous = index.days[at - 1]?.day}
				{@const next = index.days[at + 1]?.day}
				<div class="top">
					<div>
						<h2 tabindex="-1" bind:this={titleEl}>
							{say(index.days[at].day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
						</h2>
						<nav aria-label="Days">
							<button type="button" disabled={!previous} onclick={() => go(previous)}>Previous day</button>
							<button type="button" disabled={!next} onclick={() => go(next)}>Next day</button>
						</nav>
					</div>
					{#if view}<div class="score {view.tone}">{view.recorded ? view.score : 'No data'}</div>{/if}
				</div>

				{#if !view}
					<p class="prose">Couldn't load this day. Please try again later.</p>
				{:else if !view.recorded}
					<p class="prose">
						The archive holds no file for this day, for any stream. Trades and candles may still be
						available from the exchanges' own archives. Open interest, option snapshots and most
						liquidations are gone.
					</p>
				{:else}
					<dl>
						{#each view.facts as [name, value] (name)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}
					</dl>

					<h3>What's missing</h3>
					{#each view.gaps.slice(0, 12) as g}{@render gapRow(g)}{:else}
						<div class="note">Nothing was found missing.</div>
					{/each}
					{#if view.gaps.length && (view.gaps.length > 12 || view.rest.length)}
						<details class="note">
							<summary>Show {num(Math.max(view.gaps.length - 12, 0))} more{view.rest.length ? ' and the smallest gaps' : ''}</summary>
							{#each view.gaps.slice(12) as g}{@render gapRow(g)}{/each}
							{#each view.rest as line}<div class="note">{line}</div>{/each}
						</details>
					{/if}

					{#if view.notes.length}
						<h3>Also worth knowing</h3>
						{#each view.notes as [opening, more]}<div class="note"><strong>{opening}</strong>{more}</div>{/each}
					{/if}

					<h3>What was recorded</h3>
					<div class="columns">
						<span>Stream</span>
						<div class="axis"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00 UTC</span></div>
						<span class="r">Rows</span><span class="r">Complete</span>
					</div>
					{#each view.streams as s}
						<details class="stream">
							<summary>
								<strong>{s.name}</strong>
								<div class="strip" role="img" aria-label="Missing data by time of day">
									{#each s.strip as bin}<i class={bin?.tone} data-t={bin?.text}></i>{/each}
								</div>
								<span class="r">{s.rows}</span><span class="r"><b>{s.score}</b></span>
							</summary>
							<div class="scroll">
								<table>
									<thead>
										<tr>
											{#each ['Exchange', 'Rows', 'Series', 'Fully complete', 'Complete', 'Checked by'] as heading (heading)}<th scope="col">{heading}</th>{/each}
										</tr>
									</thead>
									<tbody>
										{#each s.venues as venue}<tr>{#each venue as value}<td>{value}</td>{/each}</tr>{/each}
									</tbody>
								</table>
							</div>
						</details>
					{/each}
				{/if}
			{/if}
		</section>

		<h2 class="how-title">How the score works</h2>
		<div class="how">
			<p><strong>The day's score is the plain average of its stream scores</strong>, one for each kind of data being collected that day. Every stream counts equally. Scores are rounded down, so 100 means nothing was found missing. In the 24-hour strips, amber marks a gap and red marks 10% or more missing in that 15 minutes.</p>
			<p><strong>What should be there</strong> is judged from the archive itself. A symbol owes data for every interval between the first and last time it was ever seen. A symbol added in October doesn't count against August.</p>
			<p><strong>Trades</strong> are checked by trade ids where the exchange numbers them (from 22 September), otherwise against the exchange's own candle volume. Spot trades before that date (Bybit spot until 18 October) can only show full outages, so small losses there are invisible.</p>
			<p><strong>Liquidations</strong> can't be counted, because the exchanges publish no ids or history. Their score is the share of the day at least one machine was connected, for Binance and Bybit only.</p>
			<p><strong>Left out of the score:</strong> times the exchange itself sent nothing, minutes Bybit skips because a price didn't change, and option expiries with too few strikes to compute a surface. Each day lists the first and last of these.</p>
			{#if index}
				<p><strong>One blind spot:</strong> a symbol that stopped for good is treated as delisted, not missing. {index.stopped.length} did{index.stopped.length ? ': ' : ''}{index.stopped.join(', ')}.</p>
			{/if}
		</div>
	</div>
</section>

{#if tip}
	<div class="tip" role="tooltip" bind:this={tipEl}>
		{#if tip.title}<b>{tip.title}</b>{/if}{tip.text}
		{#each tip.rows as [name, value]}<div><span>{name}</span><span>{value}</span></div>{/each}
	</div>
{/if}

<style>
	/* --full is the one colour here the site has no variable for. */
	.calendar-page {
		--full: #3f7d58;

		/* Or a wide table inside sets the width of the whole page. */
		grid-template-columns: minmax(0, 1fr);
		padding-top: clamp(1.5rem, 4vh, 3rem);
		overflow-wrap: anywhere;
	}

	/* The score's four steps, as a fill (l) and as text (t). */

	.l0 { background: var(--full); color: var(--color-foreground); }
	.l1 { background: var(--mint); }
	.l2 { background: var(--amber); }
	.l3 { background: var(--coral); }
	.none {
		background: repeating-linear-gradient(135deg, var(--color-border) 0 2px, var(--surface) 2px 7px);
		color: var(--color-foreground);
	}
	.na { box-shadow: inset 0 0 0 1px var(--color-border); color: var(--text-dim); }
	.t0 { color: var(--full); }
	.t1 { color: var(--mint); }
	.t2 { color: var(--amber); }
	.t3 { color: var(--coral); }

	/* Same as StudyPage's title. */
	h1 {
		margin: 0.9rem 0 1rem;
		font-size: var(--fs-h2);
		font-weight: 700;
		letter-spacing: -0.01em;
		line-height: 1.1;
		text-wrap: balance;
	}

	h2,
	h3 {
		margin: 0;
		font-size: var(--fs-subhead);
		font-weight: 700;
		letter-spacing: -0.01em;
		line-height: 1.2;
	}

	h3 {
		margin: 2.25rem 0 0.75rem;
		font-size: var(--fs-base);
	}

	.updated {
		margin: 0.75rem 0 0;
		color: var(--text-faint);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	.updated.stale {
		color: var(--amber);
	}

	/* --- picker and key --------------------------------------------------- */

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: space-between;
		gap: 0.9rem 1.75rem;
		margin: 1.75rem 0 1.5rem;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	label {
		display: grid;
		gap: 0.4rem;
	}

	select {
		min-height: 2.75rem;
		padding: 0 0.75rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-control);
		background: var(--color-background);
		color: var(--color-foreground);
		font-size: var(--fs-base);
	}

	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
	}

	.key span {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}

	.key i {
		width: 0.85rem;
		height: 0.85rem;
		border-radius: 2px;
	}

	/* --- calendar --------------------------------------------------------- */

	.cal {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 20.5rem), 1fr));
		gap: 2rem 1.5rem;
	}

	.month {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 2px;
		margin-top: 0.6rem;
	}

	.month b {
		padding-bottom: 0.25rem;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		font-weight: 400;
		text-align: center;
	}

	.cell {
		display: grid;
		align-content: space-between;
		min-height: 3.25rem;
		padding: 0.4rem 0.1rem 0.3rem;
		border-radius: 2px;
		line-height: 1.15;
		text-align: center;
		overflow-wrap: normal;
	}

	div.cell {
		color: var(--text-faint);
	}

	.l1,
	.l2,
	.l3 {
		color: var(--color-background);
	}

	.cell small {
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		font-weight: 500;
		letter-spacing: -0.06em;
	}

	button {
		cursor: pointer;
	}

	button.cell span {
		font-weight: 700;
	}

	button.cell:hover {
		box-shadow: 0 0 0 1px var(--color-background), 0 0 0 3px var(--color-ring);
	}

	button.cell[aria-pressed='true'] {
		position: relative;
		z-index: 1;
		box-shadow: 0 0 0 2px var(--color-background), 0 0 0 4px var(--color-foreground);
	}

	button.cell:focus-visible {
		position: relative;
		z-index: 1;
		outline-offset: 4px;
	}

	/* --- the chosen day --------------------------------------------------- */

	.day {
		margin-top: 2.75rem;
		padding: var(--pad);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
		background: var(--surface);
		scroll-margin-top: calc(var(--header-height, 0px) + 0.5rem);
	}

	.day h2 {
		font-size: var(--fs-h2);
		line-height: 1.1;
	}

	/* Focused by script when a day opens, so a reader lands on it; not a control. */
	.day h2:focus {
		outline: none;
	}

	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: space-between;
		gap: 1rem 1.5rem;
		padding-bottom: 1.25rem;
		margin-bottom: 1.25rem;
		border-bottom: 1px solid var(--color-border);
	}

	.score {
		font-size: var(--fs-h1);
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1;
	}

	nav {
		display: flex;
		gap: 0.5rem;
		margin-top: 1rem;
	}

	nav button {
		min-height: 2.75rem;
		padding: 0 0.9rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-control);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	nav button:hover {
		border-color: var(--mint);
		color: var(--mint);
	}

	nav button:disabled {
		opacity: 0.35;
		pointer-events: none;
	}

	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
		gap: 1rem 1.25rem;
		margin: 0;
	}

	dt {
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	dd {
		margin: 0.1rem 0 0;
		font-size: var(--fs-subhead);
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.gap {
		display: grid;
		grid-template-columns: minmax(0, 15em) minmax(0, 1fr) auto;
		gap: 0.1rem 1.25rem;
		padding: 0.75rem 0;
		border-top: 1px solid var(--color-border);
		color: var(--color-foreground);
	}

	.gap em {
		display: block;
		color: var(--text-dim);
		font-size: var(--fs-sm);
		font-style: normal;
		line-height: 1.6;
	}

	.gap > :nth-child(2) em,
	.symbols {
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		line-height: 1.6;
	}

	.lost {
		text-align: right;
	}

	.lost b {
		color: var(--coral);
		font-family: var(--font-mono);
	}

	summary {
		min-height: 2rem;
		cursor: pointer;
	}

	.note {
		padding: 0.65rem 0;
		border-top: 1px solid var(--color-border);
		color: var(--text-dim);
	}

	.note strong,
	.note summary {
		color: var(--color-foreground);
	}

	/* --- streams and their 24 hours --------------------------------------- */

	.stream {
		border-top: 1px solid var(--color-border);
	}

	.stream > summary,
	.columns {
		display: grid;
		grid-template-columns: minmax(0, 14rem) minmax(0, 1fr) 5rem 5rem;
		gap: 0.25rem 1.25rem;
		align-items: center;
	}

	.stream > summary {
		padding: 0.75rem 0;
		list-style: none;
	}

	.stream > summary::-webkit-details-marker {
		display: none;
	}

	.stream > summary strong::before {
		display: inline-block;
		width: 1.2em;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-weight: 400;
		content: '+';
	}

	.stream[open] > summary strong::before {
		content: '\2212';
	}

	.stream > summary:hover strong {
		color: var(--mint);
	}

	.r {
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		text-align: right;
	}

	.columns {
		padding-bottom: 0.5rem;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	.axis {
		display: flex;
		justify-content: space-between;
		overflow-wrap: normal;
	}

	.strip {
		display: grid;
		grid-template-columns: repeat(96, minmax(0, 1fr));
		gap: 1px;
		height: 1.5rem;
	}

	.strip i:not(.l2, .l3) {
		background: var(--color-border);
	}

	.scroll {
		overflow-x: auto;
	}

	table {
		width: 100%;
		margin-bottom: 1rem;
		border-collapse: collapse;
		font-size: var(--fs-sm);
		white-space: nowrap;
	}

	th,
	td {
		padding: 0.45rem 0.9rem 0.45rem 0;
		border-top: 1px solid var(--color-border);
		text-align: left;
	}

	th {
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-weight: 400;
	}

	th:nth-child(n + 2):nth-child(-n + 5),
	td:nth-child(n + 2):nth-child(-n + 5) {
		font-family: var(--font-mono);
		text-align: right;
	}

	/* --- how it works ----------------------------------------------------- */

	.how-title {
		margin: 2.5rem 0 0.75rem;
	}

	.how {
		columns: 2 24rem;
		column-gap: 3rem;
		color: var(--text-dim);
		line-height: 1.65;
	}

	.how p {
		max-width: 62ch;
		margin: 0 0 0.9rem;
		break-inside: avoid;
	}

	.how strong {
		color: var(--color-foreground);
	}

	.tip {
		position: fixed;
		z-index: 9;
		width: 16.25rem;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--color-ring);
		border-radius: var(--radius-panel);
		background: var(--surface);
		font-size: var(--fs-sm);
		line-height: 1.6;
		overflow-wrap: anywhere;
		pointer-events: none;
	}

	.tip b {
		display: block;
		margin-bottom: 0.25rem;
	}

	.tip div {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		color: var(--text-dim);
	}

	.tip div span:last-child {
		flex: none;
		color: var(--color-foreground);
		font-family: var(--font-mono);
	}

	@media (max-width: 48rem) {
		.day h2 {
			font-size: var(--fs-subhead);
		}

		.gap {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.gap > :nth-child(2) {
			grid-row: 2;
			grid-column: 1 / -1;
		}

		.lost b {
			display: block;
		}

		.stream > summary,
		.columns {
			grid-template-columns: minmax(0, 1fr) auto auto;
		}

		.strip,
		.axis {
			grid-row: 2;
			grid-column: 1 / -1;
		}
	}
</style>
