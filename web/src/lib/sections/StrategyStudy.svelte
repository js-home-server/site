<script>
	import ActionLink from '$lib/components/ActionLink.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import OrderflowEquityChart from '$lib/components/OrderflowEquityChart.svelte';
	import StudyHead from '$lib/components/StudyHead.svelte';

	/* The research half. Every figure comes from `intraday/REPORT.md` in orderflow-alpha. */

	/* The four numbers worth walking away with. The walk-forward one is the planning number. */
	const HEADLINE = [
		{ figure: '2.39', unit: 'net Sharpe', note: '6.5y backtest net of a size-dependent cost model' },
		{ figure: '1.08', unit: 'walk-forward', note: 'the number to plan with. The edge has thinned from 2.99 in 2021 to 0.99 across 2024–25' },
		{ figure: '15.2', unit: '× equity', note: '2020-01 to 2026-06, in every one of seven calendar years' },
		{ figure: '−16.7', unit: '% drawdown', note: 'worst peak to trough, at +0.08 correlation to BTC' }
	];

	/* The book now, against the book it started as. */
	const RESULTS = [
		{ label: 'Net annual', base: '32.6%', now: '43.5%' },
		{ label: 'Net Sharpe', base: '1.93', now: '2.39' },
		{ label: 'Max drawdown', base: '−21.2%', now: '−16.7%' },
		{ label: 'Calmar', base: '1.54', now: '2.60' },
		{ label: 'Turnover', base: '55×/yr', now: '27.7×/yr' },
		{ label: 'Equity, 6.5y', base: '7.59×', now: '15.16×' }
	];

	/* Tests that would've caught a faked result, run on the final config. */
	const FALSIFICATION = [
		{ test: 'Shuffle the signal across names', value: '−0.39', reading: 'the edge is the signal, not the weighting' },
		{ test: 'Deliberate lookahead', value: '8.73', reading: 'time alignment is correct' },
		{ test: 'Fill a full day late', value: '2.29', reading: 'no dependence on execution speed' },
		{ test: 'Survivors only', value: '2.22', reading: 'worse, so no survivorship inflation' },
		{ test: 'Inverted signal', value: '−2.74', reading: 'mirrors symmetrically' },
		{ test: 'Out-of-sample, 2024+', value: '4.22', reading: 'Calmar, against 2.32 in-sample' }
	];

	/* Negative results — the part that makes the positive one believable. */
	const REJECTED = [
		{
			term: 'Funding-dispersion carry',
			verdict: 'dead',
			text: 'Long the cheapest funding, short the dearest. Sharpe 0.65 full-sample, but that is 2020–21 in disguise, and −1.13 since 2025. The long leg collects 188% annualised to hold names falling 238%, which is textbook adverse selection.'
		},
		{
			term: '8h cross-sectional reversal',
			verdict: 'not tradeable',
			text: 'Rank IC +3.5 at t = 15, and a dollar long-short spread of t = −0.83. The top and bottom 1% of name-bars own +733% and −519% of the leg’s P&L, so the signal ranks the median correctly while P&L pays the mean.'
		},
		{
			term: 'Fast unpriced-flow variants',
			verdict: 'arbitraged away',
			text: 'Gross Sharpe 1.49 full-sample at 6h formation, and entirely 2021. Gross −0.28 across 2024–25.'
		},
		{
			term: 'Six conventional risk overlays',
			verdict: 'rejected on measurement',
			text: 'Vol targeting, a trend overlay, dispersion gating, a de-grossing cap, a drawdown circuit breaker. Five of six lowered Calmar, because they cut drawdown by cutting the strategy. What worked instead was structural: hold twice as long, ensemble the formation window, drop inverse-vol weighting.'
		}
	];

	const LIMITS = [
		{ term: 'The backtest is single-venue', text: 'Binance only. The multi-venue archive is the fix in progress, but it holds months of history rather than years, so it cannot backtest anything yet.' },
		{ term: 'The edge has thinned', text: '2021 Sharpe 2.99 against 0.99 across 2024–25. The planning number is the walk-forward 1.08, not the headline.' },
		{ term: 'No live track record', text: 'a paper-trading harness exists, with five books from $1k to $1m and no API keys anywhere, but it has not run long enough to mean anything. Impact is modelled with a square-root law rather than measured, so capacity beyond about $50m is an estimate.' }
	];
</script>

<div class="study">
	<section class="box banner">
		<div>
			<p class="thesis">
				Whether order flow is worth trading is a question for a backtest, and a backtest
				is easy to fool. This study asks it on 6.5 years of Binance perpetuals, then
				spends most of its effort trying to break the answer.
			</p>
			<p class="prose">
				It is the research half of the market data archive, and the reason that collector
				exists. The book is specified, falsified and packaged for paper trading, and it
				has no live track record.
			</p>
			<ActionLink direction="site" href="/projects/archive/">Read the archive case study</ActionLink>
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

	<!-- PART TWO — the research. -->
	<section class="box">
		<StudyHead label="alpha" title="The strategy" lede="A market-neutral cross-sectional book on Binance perpetuals. The signal is exchange-reported taker-buy share, so aggressive flow is measured rather than inferred from a tick rule. Averaged over a week, held for two." />

		<div class="research">
			<OrderflowEquityChart />

			<table class="results">
				<thead>
					<tr>
						<th scope="col"></th>
						<th scope="col">First book</th>
						<th scope="col">Re-engineered</th>
					</tr>
				</thead>
				<tbody>
					{#each RESULTS as row (row.label)}
						<tr>
							<th scope="row">{row.label}</th>
							<td>{row.base}</td>
							<td class="now">{row.now}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<p class="foot-note">
			The second column is not a risk overlay bolted onto the first. Holding 336h instead
			of 168h halves turnover while the impulse response is still positive, ensembling the
			formation window removes a parameter choice, and equal weighting stops the book
			spending risk on low-volatility names that earn nothing here. Positive in every one
			of seven calendar years, at +0.08 correlation to BTC.
		</p>
	</section>

	<!-- The part that decides whether any of the above is real. -->
	<section class="box row">
		<div>
			<StudyHead label="alpha" title="How it was falsified" lede="Each of these is a way the result could have been an artifact. All were run on the final configuration, not on the version that happened to survive them." />
			<p class="foot-note">
				The delayed fill matters most. A strategy whose edge disappears when you fill a
				day late is measuring bid-ask bounce rather than information, and this one is
				unchanged. Three more sit behind the table: a deflated Sharpe against 500 trials
				(p = 0.9998), a block bootstrap with a 90% CI of [1.24, 2.65], and a delisting
				shock forcing all 144 delisted names to −90% on their final bar, which moved
				Sharpe from 1.930 to 1.917.
			</p>
		</div>

		<table class="falsify">
			<tbody>
				{#each FALSIFICATION as row (row.test)}
					<tr>
						<th scope="row">{row.test}</th>
						<td class="value" class:negative={row.value.startsWith('−')}>{row.value}</td>
						<td class="reading">{row.reading}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>

	<!-- The negative results, which are most of the work. -->
	<section class="box">
		<StudyHead label="alpha" title="What was killed, and by what" lede="Four hypotheses that looked good enough to build. Each was rejected by a specific measurement rather than abandoned." />

		<div class="rejected">
			{#each REJECTED as item (item.term)}
				<div class="reject">
					<div class="reject-head">
						<strong>{item.term}</strong>
						<span class="verdict">{item.verdict}</span>
					</div>
					<p class="prose">{item.text}</p>
				</div>
			{/each}
		</div>

		<p class="foot-note">
			The lesson that cost the most time is that rank IC and dollar P&L can disagree in
			sign. A signal with t = 22 on rank IC produced a portfolio with t = −0.8. Any
			research process that stops at IC will ship strategies that lose money.
		</p>
	</section>

	<section class="box row">
		<div>
			<StudyHead label="alpha" title="Status and limits" />
			<p class="prose">
				The research is at the end of its validation phase. These are the things I would
				want asked about it.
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
		--ink: var(--violet);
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

	.falsify,
.results {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
	}

	.falsify th,
.falsify td,
.results th,
.results td {
		padding: 0.4rem 0.6rem 0.4rem 0;
		font-weight: 400;
		text-align: left;
		vertical-align: top;
	}

	.results thead th {
		padding-top: 0;
		color: var(--text-faint);
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-size: var(--fs-xs);
		border-bottom: 1px solid var(--color-border);
	}

	.falsify tbody th,
.results tbody th {
		color: var(--color-foreground);
		font-weight: 600;
	}

	.falsify .reading {
		color: var(--text-dim);
	}

	.falsify tr + tr th,
.falsify tr + tr td,
.results tbody tr + tr th,
.results tbody tr + tr td {
		border-top: var(--rule);
	}

	/* --- the equity curve ------------------------------------------------- */

	.research {
		display: grid;
		grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
		gap: 1.25rem;
		align-items: start;
	}

	.results .now {
		color: var(--ink);
		font-weight: 600;
	}

	.results td {
		text-align: right;
		white-space: nowrap;
	}

	.results thead th:not(:first-child) {
		text-align: right;
	}

	/* --- falsification ---------------------------------------------------- */

	.falsify .value {
		text-align: right;
		white-space: nowrap;
		color: var(--mint);
		font-weight: 600;
	}

	.falsify .value.negative {
		color: var(--text-dim);
	}

	/* --- the dead ends ---------------------------------------------------- */

	.rejected {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.6rem;
	}

	.reject {
		display: grid;
		align-content: start;
		gap: 0.4rem;
		padding: 0.8rem 0.9rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
	}

	.reject-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.5rem;
	}

	.reject-head strong {
		color: var(--color-foreground);
		font-size: var(--fs-sm);
		font-weight: 700;
	}

	.verdict {
		padding: 0.1rem 0.45rem;
		border: 1px solid var(--coral);
		border-radius: 999px;
		color: var(--coral);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		letter-spacing: 0.06em;
		text-transform: uppercase;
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
.research,
.rejected {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
