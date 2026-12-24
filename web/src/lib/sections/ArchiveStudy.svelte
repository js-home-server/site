<script>
	import ActionLink from '$lib/components/ActionLink.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import StudyHead from '$lib/components/StudyHead.svelte';

	/* The collector half. Every figure is measured off the real thing, via `ssh phobos`. */

	/* The four numbers worth walking away with. */
	const HEADLINE = [
		{ figure: '14.8M', unit: 'rows/day', note: 'kept in the archive, mean of the 30 days to 23 December 2026' },
		{ figure: '701', unit: 'markets', note: 'spot and perp, on 100 base assets and 7 exchanges, with Binance and Deribit options on top' },
		{ figure: '152', unit: 'MB/day', note: 'kept for good, folded from about 14 GB/day of raw capture and written at zstd-19' },
		{ figure: '4.2', unit: 'W', note: 'processor draw at home, package plus DRAM, 7-day average. The cloud bill is £0' }
	];

	/* Socket to research panel, five stages, each isolated so none can stall the rest. */
	const PIPELINE = [
		{
			name: 'Venues',
			icon: 'globe',
			detail: '15 feeds, 7 exchanges',
			figure: 'Binance, Bybit, OKX, Coinbase, Hyperliquid, Deribit and Upbit. Perp, spot and option chains'
		},
		{
			name: 'Capture',
			icon: 'cubes',
			detail: 'websockets, 2 shards',
			figure: 'One event loop per shard over disjoint venues; REST pollers for open interest. Writes JSONL and never blocks on the archive'
		},
		{
			name: 'WAL',
			icon: 'database',
			detail: '~14 GB/day, transient',
			figure: 'One file per stream per UTC hour on NVMe. Nearly 90% of it is the raw trade tape'
		},
		{
			name: 'Compact',
			icon: 'adjustments',
			detail: '→ ~152 MB/day, permanent',
			figure: 'Daily job merges both recorders, folds the tape to a footprint and writes Parquet at zstd-19. Its own container, pinned so it cannot stall a socket'
		},
		{
			name: 'Read back',
			icon: 'chart',
			detail: 'Polars + FastAPI',
			figure: 'Panels straight off Parquet: price, OI, funding, spot and futures CVD, liquidations, options OI, aggregated across any subset of venues'
		}
	];

	/* Rows/day = mean of the 30 days to 2026-12-23, not a target. */
	const STREAMS = [
		{ name: 'footprint', what: 'the trade tape, folded to volume-at-price per minute', rows: '10.1M' },
		{ name: 'optchain', what: 'the Deribit option chain, instrument by instrument', rows: '2.6M' },
		{ name: 'mark', what: 'mark / index price and funding, sampled to the minute', rows: '585k' },
		{ name: 'oi', what: 'open interest, polled every minute', rows: '579k' },
		{ name: 'bar', what: '1-minute klines, as the venue publishes them', rows: '695k' },
		{ name: 'liq', what: 'forced liquidations, per event', rows: '52k' },
		{ name: 'optrade / opt / optoi', what: 'option prints, surface and open interest', rows: '91k' },
		{ name: 'clock / conn / error', what: 'chrony offset, socket lifecycle, every failure', rows: '47k' }
	];

	/* What an engineer would want proof of before trusting any of this. */
	const ENGINEERING = [
		{
			icon: 'shield',
			term: 'Correctness is checked, not assumed',
			points: [
				'290 offline tests, plus stress scripts that kill the compactor mid-write, inject socket and disk failures, and try to make a row disappear.',
				'Every price, size and OI sits on one 1e-8 integer grid, and the footprint sums back to the venue’s own published minute volume (21.24 against 21.27 BTC).'
			]
		},
		{
			icon: 'pulse',
			term: 'It is operated, not just deployed',
			points: [
				'Blue/green rollout: the new colour must produce a row on every feed before the old one is stopped.',
				'In the 30 days to 23 December the two recorders reconnected and backfilled after 3,233 socket drops between them.'
			]
		},
		{
			icon: 'adjustments',
			term: 'It fits the hardware it runs on',
			points: [
				'A second-hand i5-6600T with 4 cores and 8 GB, shared with everything else on the box.',
				'Capture is one event loop, so it is bounded by one core. The ceiling moves by adding a shard, and collectors are pinned to cores 0 and 1 by cpuset.'
			]
		}
	];

	const LIMITS = [
		{ term: 'Two recorders, one merge', text: 'a server at home and a cloud VM record the same feeds independently, and each day is merged from both, so either can fill what the other missed. The merge itself runs only at home.' },
		{ term: 'Alerts are for lost data', text: 'Telegram messages me when a feed or shard goes quiet on both machines, and sends a daily digest of what is missing. Trouble on one machine alone is not always a message, because the other is still recording.' },
		{ term: 'No off-site backup', text: 'raw capture is doubled, but the merged Parquet lives at home, with a working copy on my laptop. It is the irreplaceable half, and the next thing to fix.' },
		{ term: 'Too short to backtest on', text: 'it holds months of history rather than years, so it cannot answer a research question yet. The strategy study runs on Binance’s public history instead.' }
	];

	/* 149,059 real samples over 23 days, taken in the first month (Aug to early Sep 2026). p99 is what matters. */
	const MEASURED = [
		{ metric: 'Ingest rate', p50: '635 rows/s', p95: '1,664', p99: '2,801', note: 'across the 583 streams it carried then' },
		{ metric: 'Wire delay', p50: '142 ms', p95: '166', p99: '237', note: 'venue timestamp to local receipt, clock-corrected' },
		{ metric: 'Writer lag', p50: '1.0 ms', p95: '1.3', p99: '1.9', note: 'the socket path never waits on the disk' },
		{ metric: 'WAL growth', p50: '164 KB/s', p95: '432', p99: '729', note: 'about 14 GB a day of raw capture, and still is' },
		{ metric: 'Collector RSS', p50: '343 MB', p95: '472', p99: '477', note: 'both shards, against a 512 MB limit each. The limit is 1 GB now' }
	];

	/* What an adapter must satisfy before its rows are let in. */
	const CONTRACT = [
		{ term: 'One time axis', text: '`ts_exchange` in UTC milliseconds is canonical, taken from the venue’s own event time rather than the receipt time. `recv_delay_ms` carries the difference, which delta-encodes to about two bytes.' },
		{ term: 'Never floats', text: 'price is an integer count of 1e-8 units on a fixed global scale. Quantity is an integer count of the instrument’s own stepSize, resolved from a registry, so a tick-size change is a registry event rather than an archive migration.' },
		{ term: 'Normalised enums', text: 'aggressor side, liquidation status and stream names are the archive’s vocabulary, not each venue’s. A venue’s spelling of a base asset is resolved from its instrument listing at connect time.' },
		{ term: 'Keys, and where there are none', text: 'each stream declares the natural key two collectors would agree on, so the blue/green overlap deduplicates exactly. `liq` declares none, because it carries no id and two liquidations can legitimately share every field, so both copies are kept. A duplicate is recoverable and a dropped row is not.' }
	];

	/* What it costs, in the two currencies that matter. */
	const COST = [
		{ label: 'Permanent storage', value: '≈ 56 GB/yr', note: '152 MB a day. Unfolded, it would be ~5.3 TB a year' },
		{ label: 'Same year on S3 Standard', value: '$1.28/mo', note: 'against about $122/mo for the raw capture, at $0.023/GB-month. The fold is the cost decision' },
		{ label: 'Processor draw', value: '4.2 W', note: 'package plus DRAM, 7-day average by RAPL, 17.5 W at peak' },
		{ label: 'Cloud bill', value: '£0', note: 'one second-hand desktop and a free-tier VM. The NVMe at home has about 29 days of headroom if compaction ever stopped' }
	];
</script>

<div class="study">
	<section class="box banner">
		<div>
			<p class="thesis">
				Order flow cannot be backfilled. A trade print, a liquidation or an
				open-interest tick exists only if something was listening at the time, and the
				vendors that sell them retain days rather than years. So I built the thing that
				listens.
			</p>
			<p class="prose">
				A multi-venue collector has been running on my own hardware since August 2026,
				with one six-day gap that month. Since 21 October a cloud VM has recorded
				alongside it. It exists to feed a market-neutral strategy study, which has its
				own case study.
			</p>
			<ActionLink direction="site" href="/projects/strategy/">Read the strategy case study</ActionLink>
			<ActionLink direction="site" href="/projects/archive/calendar/">See how complete each day is</ActionLink>
		</div>

		<div class="headline">
			{#each HEADLINE as item (item.unit)}
				<div class="figure">
					<strong>{item.figure}<span class="unit">{item.unit}</span></strong>
					<span class="note">{item.note}</span>
				</div>
			{/each}
		</div>
	</section>

	<!-- PART ONE — the collector. -->
	<section class="box">
		<StudyHead label="archive" title="The pipeline" lede="A socket to a research panel, in five processes. Each stage is separate so that none can stall the one in front of it, because the tape has to be written whatever compaction is doing." />

		<div class="pipeline">
			{#each PIPELINE as stage, s (stage.name)}
				{#if s}<span class="arrow" aria-hidden="true">⟶</span>{/if}
				<div class="stage">
					<span class="mark"><Icon name={stage.icon} /></span>
					<strong>{stage.name}</strong>
					<span class="stage-detail">{stage.detail}</span>
					<span class="note">{stage.figure}</span>
				</div>
			{/each}
		</div>

		<p class="foot-note">
			The raw capture is about 95× the size of what is kept. Folding it to a per-minute
			footprint, with volume-at-price and buys and sells separated, holds the shape OHLCV
			cannot express at all. It costs the individual print sizes and their ordering, which
			is the one deliberate loss in the archive, and Binance publishes the full tape if it
			is ever wanted back.
		</p>

		<div class="costs">
			{#each COST as item (item.label)}
				<div class="cost">
					<span class="scope">{item.label}</span>
					<strong>{item.value}</strong>
					<span class="note">{item.note}</span>
				</div>
			{/each}
		</div>

		<p class="foot-note">
			The S3 line is arithmetic on the published rate rather than a bill I pay, since the
			archive lives on the box. It is the clearest way to say what the fold is worth: a
			day I keep costs about three pence a year to store, and the same day unfolded would
			cost about three pounds.
		</p>
	</section>

	<!-- What arrives. -->
	<section class="box">
		<div class="capture">
			<StudyHead label="archive" title="What it captures" />

			<table class="streams">
				<thead>
					<tr><th scope="col">Stream</th><th scope="col">What it is</th><th scope="col">Rows/day</th></tr>
				</thead>
				<tbody>
					{#each STREAMS as stream (stream.name)}
						<tr>
							<th scope="row">{stream.name}</th>
							<td>{stream.what}</td>
							<td class="rows">{stream.rows}</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<p class="foot-note">
				Collection is deliberately broad and mechanical. 100 base assets, with every
				venue’s own spelling of them resolved from its instrument listing at connect
				time. What to trade is a question you answer by querying the archive afterwards,
				rather than by filtering what gets written.
			</p>
		</div>
	</section>

	<!-- Why the numbers above should be believed. -->
	<section class="box">
		<StudyHead label="archive" title="Running it is the hard part" lede="Collecting for an hour is a script. Collecting for months, unattended, on hardware that is also doing something else, is the engineering." />

		<div class="cards">
			{#each ENGINEERING as card (card.term)}
				<div class="card-item">
					<span class="mark"><Icon name={card.icon} /></span>
					<strong>{card.term}</strong>
					<ul>
						{#each card.points as point (point)}<li>{point}</li>{/each}
					</ul>
				</div>
			{/each}
		</div>
	</section>

	<!-- The claims above, with their measurements. -->
	<section class="box">
		<StudyHead label="archive" title="What it actually does, measured" lede="Every ten seconds a watcher writes a row of throughput, wire delay, writer lag, memory and disk. This is 149,059 of those rows, covering 23 days of its first month, August into September 2026. It carries more markets now. Percentiles rather than averages, because the p99 decides whether a machine copes." />

		<table class="measured">
			<thead>
				<tr>
					<th scope="col"></th><th scope="col">p50</th><th scope="col">p95</th><th scope="col">p99</th><th scope="col"></th>
				</tr>
			</thead>
			<tbody>
				{#each MEASURED as row (row.metric)}
					<tr>
						<th scope="row">{row.metric}</th>
						<td class="num">{row.p50}</td>
						<td class="num">{row.p95}</td>
						<td class="num">{row.p99}</td>
						<td class="reading">{row.note}</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<p class="foot-note">
			The lag row is the one that matters structurally. Capture writes JSONL and never
			blocks on the archive, so the p99 wait between a row arriving and being written is
			1.9 ms and IO pressure sits at zero. CPU says the same thing from the other side: the
			two pinned cores averaged 37% and 38% in the week to 24 December, against 11% and 4%
			for the two the archive cannot touch.
		</p>
	</section>

	<!-- Where rows go, and what an adapter must satisfy. -->
	<section class="box row">
		<div>
			<StudyHead label="archive" title="The write contract" lede="Twelve streams, one Parquet file per stream per UTC day in Hive-style date partitions at zstd-19. Before any of its rows are allowed in, a venue adapter has to satisfy four rules." />
			<p class="foot-note">
				A day of footprint was 6.7M to 19.7M rows and 51 to 167 MB over the 30 days to 23 December. Partition keys live in
				the path rather than as columns, so nothing pays to store the stream and the date
				a second time on every row.
			</p>
		</div>

		<dl class="terms contract">
			{#each CONTRACT as item (item.term)}
				<div><dt>{item.term}</dt><dd>{item.text}</dd></div>
			{/each}
		</dl>
	</section>

	<section class="box row">
		<div>
			<StudyHead label="archive" title="Status and limits" />
			<p class="prose">
				The archive has been live since 2026-08-04. These are the things I would want
				asked about it.
			</p>
		</div>

		<ul class="limits">
			{#each LIMITS as limit (limit.term)}
				<li>
					<span class="mark warn"><Icon name="warning" /></span>
					<span><strong>{limit.term}:</strong> {limit.text}</span>
				</li>
			{/each}
		</ul>
	</section>
</div>

<style>
	/* Most classes here (.box, .lede, .prose, .foot-note, .row...) live in app.css — this file only keeps local deltas. */
	.study {
		--ink: var(--azure);
	}

	.mark {
		font-size: var(--fs-h2);
	}

	.mark.warn {
		color: var(--amber);
		font-size: var(--fs-base);
	}

	/* --- the banner ------------------------------------------------------- */

	.banner {
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
		gap: 1.75rem;
		align-items: center;
	}

	.banner > div:first-child {
		display: grid;
		gap: 0.6rem;
	}

	.figure .unit {
		margin-left: 0.3em;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		font-weight: 500;
		letter-spacing: 0;
	}

	/* --- the pipeline ----------------------------------------------------- */

	/* No wrap — an arrow is its own box and would strand from its stage. */
	.pipeline {
		display: flex;
		flex-wrap: nowrap;
		align-items: stretch;
		gap: 0.5rem;
		overflow-x: auto;
	}

	/* Wider than the shared card: this pipeline's stage names run longer. */
	.stage {
		min-width: 8.5rem;
	}

	.stage-detail {
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	/* --- what it captures ------------------------------------------------- */

	.capture {
		display: grid;
		gap: 0.8rem;
	}

	.streams {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
	}

	.streams th,
.streams td {
		padding: 0.4rem 0.6rem 0.4rem 0;
		font-weight: 400;
		text-align: left;
		vertical-align: top;
	}

	.streams thead th {
		padding-top: 0;
		color: var(--text-faint);
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-size: var(--fs-xs);
		border-bottom: 1px solid var(--color-border);
	}

	.streams tbody th {
		color: var(--color-foreground);
		font-weight: 600;
	}

	.streams tbody td {
		color: var(--text-dim);
	}

	.streams tbody tr + tr th,
.streams tbody tr + tr td {
		border-top: var(--rule);
	}

	.rows {
		text-align: right;
		white-space: nowrap;
		color: var(--color-foreground);
	}

	/* --- the engineering cards -------------------------------------------- */

	.cards {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.6rem;
	}

	.card-item li::before {
		position: absolute;
		left: 0;
		color: var(--mint);
		content: '—';
	}

	/* --- the measured table ------------------------------------------------ */

	.measured {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
	}

	.measured th,
.measured td {
		padding: 0.4rem 0.6rem 0.4rem 0;
		font-weight: 400;
		text-align: left;
		vertical-align: top;
	}

	.measured thead th {
		padding-top: 0;
		color: var(--text-faint);
		font-size: var(--fs-xs);
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		text-align: right;
		border-bottom: 1px solid var(--color-border);
	}

	.measured thead th:first-child,
.measured thead th:last-child {
		text-align: left;
	}

	.measured tbody th {
		color: var(--color-foreground);
		font-weight: 600;
		white-space: nowrap;
	}

	/* Percentiles read as one figure, aligned to each other not the header. */
	.measured .num {
		color: var(--color-foreground);
		text-align: right;
		white-space: nowrap;
	}

	.measured .reading {
		padding-left: 1.2rem;
		color: var(--text-dim);
	}

	.measured tbody tr + tr th,
.measured tbody tr + tr td {
		border-top: var(--rule);
	}

	/* --- term lists ------------------------------------------------------- */

	/* A rule + its clause — same shape for partitions and the contract. */
	.terms {
		display: grid;
		gap: 0.55rem;
		margin: 0;
	}

	.terms div {
		display: grid;
		gap: 0.15rem;
	}

	.terms dt {
		color: var(--color-foreground);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		font-weight: 600;
	}

	.terms dd {
		margin: 0;
		color: var(--text-dim);
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		line-height: 1.6;
	}

	/* The stricter half gets its own box. */
	.contract {
		padding: 0.85rem 0.95rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
		background: color-mix(in srgb, var(--color-foreground) 2%, var(--background));
	}

	/* --- cost ------------------------------------------------------------- */

	.costs {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.6rem;
	}

	.cost {
		display: grid;
		align-content: start;
		gap: 0.2rem;
		padding: 0.7rem 0.8rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
	}

	.cost strong {
		color: var(--color-foreground);
		font-size: var(--fs-subhead);
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	/* --- limits ----------------------------------------------------------- */

	.limits strong {
		color: var(--color-foreground);
		font-weight: 600;
	}

	/* --- narrow ----------------------------------------------------------- */

	@media (max-width: 60rem) {
		.row,
.banner,
.cards,
.costs {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
