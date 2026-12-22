---
layout: home
title: Triplex · The database that remembers why
titleTemplate: false
description: An embedded bitemporal fact and knowledge engine for TypeScript and Effect. Two clocks, content-addressed rules, backend-independent Datalog, cryptographic provenance, and blind-indexed sensitive values in one store.
sidebar: false
aside: false
pageClass: triplex-index
---

<div class="triplex-home">

<header class="th-hero" aria-labelledby="hero-title">
<div class="th-hero__copy">
<p class="th-eyebrow">Triplex <span>· embedded bitemporal knowledge engine · pre-1.0</span></p>
<h1 id="hero-title">The database that remembers why.</h1>
<p class="th-sub">Two clocks. Content-addressed rules. Backend-independent Datalog. Cryptographic provenance.</p>
<p class="th-lead">Most databases overwrite the past and scatter the rules that produced the present. Triplex embeds a bitemporal fact engine inside your TypeScript process: every write pins <strong>who acted</strong>, <strong>which immutable rules governed it</strong>, and <strong>when it was true</strong>—so time-travel reads, Datalog reasoning, reconciled derivations, blind-indexed secrets, and full “why” explanations all live in one store, from browser memory and SQLite to PostgreSQL.</p>
<div class="th-actions">
<a class="th-button th-button--primary" href="/getting-started">Get started</a>
<a class="th-button th-button--secondary" href="/playground">Try Playground</a>
<a class="th-button" href="#walkthrough">Walkthrough ↓</a>
</div>
<div class="th-install">

<div class="language-sh vp-adaptive-theme"><pre><code>npm install @triplex-build/triplex effect</code></pre></div>

</div>
<p class="th-hero__note">Effect 4 required · MIT · KV &amp; SQLite supported · PostgreSQL production candidate · <a href="/current-state">Current state</a></p>
</div>
<div class="th-hero__side">
<BitemporalPlane />
</div>
</header>

<aside class="th-agents" aria-labelledby="for-agents">
<div class="th-agents__col">
<h2 id="for-agents">Reading this as a coding agent?</h2>
<p>Start with the <a href="/agents">Modeling guide for agents</a>. Fetch the index at <a href="/llms.txt">/llms.txt</a>, every guide at <a href="/llms-full.txt">/llms-full.txt</a>, or append <code>.md</code> to any page URL. Connect via the <a href="/mcp">MCP server</a> or run the JSON-first <a href="/tools">CLI</a>.</p>
</div>
<div class="th-agents__col th-agents__col--tools">
<p class="th-agents__kicker">Interactive tools</p>
<p>Run live queries in the in-browser <a href="/playground">Playground</a>, or inspect facts, releases, and derivations in the <a href="/explorer">Data explorer</a>.</p>
</div>
</aside>

<section class="th-statement" aria-labelledby="the-problem">
<p class="th-statement__big">State without memory is guesswork.</p>
<p>Whether you are building an AI agent’s world model, a policy engine, a financial ledger, or a regulated workflow, mutating rows in place erases what the system believed when it acted.</p>
<p>The policy changed last Tuesday. The audit log knows who called the endpoint, but not the facts they saw or the release that governed them. The job queue can’t say whether a task should still exist or when it should reopen.</p>
<h2 id="the-problem" class="th-statement__question">What if facts, time, rules, and derivations shared one store?</h2>
</section>

<section class="th-row" aria-labelledby="primitives">
<div class="th-row__head">
<p class="th-row__num">01</p>
<h2 id="primitives">One engine, five composable primitives.</h2>
</div>
<div class="th-row__body">
<p>Conventional stacks split truth, policy, history, work, and secrets across five systems that never share a transaction or a clock.</p>
<div class="th-table">

| Where conventional stacks split it | What gets lost along the way                                       |
| ---------------------------------- | ------------------------------------------------------------------ |
| Application tables                 | Overwrites destroy the original belief when a fact is corrected    |
| Config flags or repo files         | Rules drift without a content-addressed release pinned to writes   |
| Audit logs                         | Records who acted, never the exact facts or rules visible at once  |
| Event handlers &amp; job queues    | Tasks drift out of sync when late corrections or expiries arrive   |
| Ad-hoc encryption                  | Plaintext leaks into logs or breaks exact-match queries altogether |

</div>
<p>Triplex composes five primitives over one transactional fact store, one identity model, and one temporal basis.</p>
<dl class="th-primitives">
<div><dt>t₁ / t₂</dt><dd><a href="#walkthrough">Two clocks.</a> Independent valid time and recorded time on every fact, with exact-cut <code>db.asOf</code> views.</dd></div>
<div><dt>#</dt><dd><a href="#engine">Content-addressed releases.</a> SHA-256 <code>ContentId</code> ontology and rules pinned to every command receipt, plus atomic commit validators.</dd></div>
<div><dt>?-</dt><dd><a href="#engine">Backend-independent Datalog.</a> Joins, negation, disjunction, aggregates, keyset pagination, and bounded recursion with typed preflight.</dd></div>
<div><dt>=&gt;</dt><dd><a href="#engine">Reconciled derivations &amp; wakeups.</a> Stable candidate IDs, <code>added</code>/<code>removed</code>/<code>changed</code> diffs, <code>nextTemporalBoundary</code> wakeups, and hypothetical previews.</dd></div>
<div><dt>aead</dt><dd><a href="/sensitive-values">Blind-indexed sensitive values.</a> AES-256-GCM encryption before storage, blind equality in Datalog, and plan-time <code>SensitiveQueryError</code> guards.</dd></div>
</dl>
</div>
</section>

<section class="th-row" aria-labelledby="engine">
<div class="th-row__head">
<p class="th-row__num">02</p>
<h2 id="engine">Inside the engine.</h2>
</div>
<div class="th-row__body">
<p>Every layer speaks the same bitemporal basis and content-addressed identity model. Inspect four core capabilities shipped on <code>main</code> today.</p>
</div>
<div class="th-row__wide">
<EngineShowcase />
</div>
</section>

<section class="th-row" aria-labelledby="walkthrough">
<div class="th-row__head">
<p class="th-row__num">03</p>
<h2 id="walkthrough">One checked program, from ontology to provenance.</h2>
</div>
<div class="th-row__body">
<p>Start with the <a href="/database">Database client</a>: declare a schema, publish an immutable release, and handle each action as one attributed command. Every TypeScript block below comes from the <a href="https://github.com/bjacobso/triplex/blob/main/docs/snippets/home/client.ts">same checked, executable file</a>—compiled and run in CI to verify receipts, typed reads, historical state, and attribution.</p>
<p class="th-story"><strong>The scenario.</strong> Dana records Maria under release <code>workers-v1</code>. An auditor later corrects her name. Today’s read returns the correction; a view at Dana’s receipt still returns what Dana recorded, with the actor and pinned release that explain it.</p>
<p>For durable SQLite, add <code>@effect/sql-sqlite-node</code> to the install line. Follow <a href="/getting-started">Getting started</a> for a complete first program.</p>
</div>
</section>

<div class="th-steps">

<article class="th-step" aria-labelledby="model">
<div class="th-step__head">
<p class="th-step__num">Step 01 <span>· Model</span></p>
<h3 id="model">Declare the domain once.</h3>
<p>Attributes own global keys and value types. Entity types declare aliases, required fields, cardinality, and reference targets. The same declarations drive command inputs and typed reads.</p>
<a class="th-more" href="/configuration#ontology-dsl">Typed configuration →</a>
</div>
<div class="th-window">
<div class="th-window__bar"><span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>client.ts</span><span>model</span></div>

<<< @/snippets/home/client.ts#model

</div>
</article>

<article class="th-step" aria-labelledby="which-rules">
<div class="th-step__head">
<p class="th-step__num">Step 02 <span>· Rules</span></p>
<h3 id="which-rules">Publish the rules as a release.</h3>
<p>The host publishes an immutable, content-addressed release before acquiring the client. <code>Database.layer</code> checks the model against <code>live</code>; every new command pins and enforces the release it admits.</p>
<a class="th-more" href="/configuration-versioning">Releases, refs, and rollback →</a>
</div>
<div class="th-window">
<div class="th-window__bar"><span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>client.ts</span><span>release</span></div>

<<< @/snippets/home/client.ts#release

</div>
</article>

<article class="th-step" aria-labelledby="record-a-command">
<div class="th-step__head">
<p class="th-step__num">Step 03 <span>· Command</span></p>
<h3 id="record-a-command">One command, one atomic transaction.</h3>
<p><code>db.command</code> returns a persisted receipt with actor, command ID, release, and commit position. The builder’s <code>tx.create</code> encodes typed values and checks that the entity is new. Retrying the same command ID returns the original receipt.</p>
<a class="th-more" href="/database#build-one-command">Commands and receipts →</a>
</div>
<div class="th-window">
<div class="th-window__bar"><span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>client.ts</span><span>command</span></div>

<<< @/snippets/home/client.ts#command

</div>
</article>

<article class="th-step" aria-labelledby="read">
<div class="th-step__head">
<p class="th-step__num">Step 04 <span>· Read</span></p>
<h3 id="read">Read through your schema.</h3>
<p><code>db.get</code> returns alias-keyed values or <code>null</code>. <code>db.list</code> returns a bounded page and a cursor. For joins, <code>db.query</code> checks attributes against the release and decodes each binding with an Effect Schema projection.</p>
<a class="th-more" href="/database#typed-reads-and-bounded-queries">Typed reads and queries →</a>
</div>
<div class="th-window">
<div class="th-window__bar"><span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>client.ts</span><span>read</span></div>

<<< @/snippets/home/client.ts#read

</div>
</article>

<article class="th-step" aria-labelledby="what-did-we-know">
<div class="th-step__head">
<p class="th-step__num">Step 05 <span>· Audit</span></p>
<h3 id="what-did-we-know">Keep the correction and the original belief.</h3>
<p><code>tx.correct</code> replaces a fact over its original valid interval and keeps the recorded history. <code>db.asOf</code> at the receipt’s exact position returns a stable, read-only view: what was known then, for the business date in question.</p>
<a class="th-more" href="/concepts#recorded-time-and-valid-time">Recorded time and valid time →</a>
</div>
<div class="th-window">
<div class="th-window__bar"><span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>client.ts</span><span>audit</span></div>

<<< @/snippets/home/client.ts#audit

</div>
</article>

<article class="th-step" aria-labelledby="runtime">
<div class="th-step__head">
<p class="th-step__num">Step 06 <span>· Explain + run</span></p>
<h3 id="runtime">Ask why, at the same cut.</h3>
<p>The <code>Why</code> service explains the visible facts, their asserting transactions, actors, and pinned releases. Pass the historical view’s basis so the explanation and typed read agree. Compose the client and explanation services over one shared store.</p>
<a class="th-more" href="/why">Explain a fact with why →</a>
</div>
<div class="th-window">
<div class="th-window__bar"><span class="th-window__dots" aria-hidden="true"><i></i><i></i><i></i></span><span>client.ts</span><span>why</span></div>

<<< @/snippets/home/client.ts#why

<div class="th-window__bar th-window__bar--run"><span>One store for the application lifetime</span><span>run</span></div>

<<< @/snippets/home/client.ts#run

</div>
</article>

</div>

<section class="th-row" aria-labelledby="runtimes">
<div class="th-row__head">
<p class="th-row__num">04</p>
<h2 id="runtimes">Embedded everywhere.</h2>
</div>
<div class="th-row__body">
<p>Triplex is a library, not another server to operate. It runs inside your process as Effect 4 layers—switching storage changes the layer you provide, as in <a href="#runtime">step 06</a>, and the rest of your program stays identical.</p>
<p>On PostgreSQL, Triplex supports standalone pools, database-scoped pools, or an ambient host-owned <code>SqlClient</code>—so your own tables, Triplex facts, the causal journal, and outbox rows commit or roll back inside one Effect SQL transaction.</p>
<ul class="th-checklist" aria-label="Storage runtimes and their status">
<li><span><strong>In-memory KV</strong><small><code>@triplex-build/triplex</code> · tests, browser, edge</small></span><em class="is-supported">Supported</em></li>
<li><span><strong>SQLite</strong><small><code>@triplex-build/triplex/sqlite</code> · durable local persistence</small></span><em class="is-supported">Supported</em></li>
<li><span><strong>PostgreSQL</strong><small><code>@triplex-build/triplex/postgres</code> · standalone, scoped, or ambient transaction</small></span><em class="is-candidate">Pre-1.0 production candidate</em></li>
<li class="is-experimental"><span><strong>Cloudflare Durable Objects</strong><small><code>@triplex-build/triplex/cloudflare</code></small></span><em>Experimental · frozen</em></li>
<li class="is-experimental"><span><strong>FoundationDB</strong><small><code>@triplex-build/triplex/foundationdb</code></small></span><em>Experimental · frozen</em></li>
</ul>
<p>Building on another storage engine? Read the <a href="/backends">backend blueprints</a>. Out of the box, Triplex also ships a JSON-first <a href="/tools">CLI</a>, an <a href="/mcp">MCP server</a>, a configuration-derived <a href="/http-api">OpenAPI HTTP API</a>, a browser <a href="/explorer">data explorer</a>, and an in-browser <a href="/playground">playground</a>.</p>
</div>
</section>

<section class="th-row" aria-labelledby="fit">
<div class="th-row__head">
<p class="th-row__num">05</p>
<h2 id="fit">Where Triplex fits—and where it doesn’t.</h2>
</div>
<div class="th-row__body">
<div class="th-columns">
<div class="th-list th-list--yes">
<h3>A good fit</h3>
<ul>
<li><strong>AI agent world models &amp; memory</strong> that need attributed facts, exact replay cuts, and auditable provenance.</li>
<li><strong>Policy, entitlement, and access engines</strong> where versioned rules and “as of when?” decisions matter.</li>
<li><strong>Regulated operations &amp; compliance</strong> with retroactive corrections, expiring evidence, and reconciled obligations.</li>
<li><strong>Temporal state machines</strong> where derived work must open, satisfy, and reopen cleanly over time.</li>
</ul>
</div>
<div class="th-list th-list--no">
<h3>Not a fit</h3>
<ul>
<li>High-volume telemetry, logs, blob storage, caches, and message queues.</li>
<li>Plain CRUD workloads that only need relational tables and never ask about history or provenance.</li>
<li>Replacing every table in your stack. Triplex is a system of record for facts, rules, and explanations.</li>
</ul>
</div>
</div>
</div>
<div class="th-row__wide">
<p class="th-relates">Triplex embeds in TypeScript and connects bitemporal facts to content-addressed rules, Datalog, and reconciled derivations. Here is how it relates to neighboring systems.</p>
<div class="th-facts th-facts--five">
<article><h3><a href="/datomic">Datomic</a></h3><p>Immutable facts, Datalog, and historical database values—reimagined as an embedded TypeScript + Effect library.</p></article>
<article><h3><a href="/xtdb">Current XTDB</a></h3><p>Bitemporal data through SQL and XTQL. Triplex focuses on in-process TypeScript embedding, content-addressed config, and derivations.</p></article>
<article><h3><a href="https://worldvm.com/">WorldVM</a></h3><p>WorldVM stores each world’s subject records in Triplex and uses its recorded cuts and provenance to explain what it knows.</p></article>
<article><h3>Event sourcing</h3><p>Preserves history, but leaves you hand-writing projections, temporal queries, and idempotent work reconciliation.</p></article>
<article><h3>Workflow engines</h3><p>Execute durable steps reliably. Triplex decides what obligations should exist and when they reopen—the two compose cleanly.</p></article>
</div>
</div>
</section>

<section class="th-row" aria-labelledby="roadmap">
<div class="th-row__head">
<p class="th-row__num">06</p>
<h2 id="roadmap">On the horizon.</h2>
<p class="th-roadmap-pill">Roadmap · not yet shipped</p>
</div>
<div class="th-row__body">
<p>Triplex is pre-1.0 and actively evolving. The capabilities below are designed on the <a href="/roadmap">roadmap</a> and are <strong>not yet shipped on <code>main</code></strong>.</p>
</div>
<div class="th-row__wide">
<div class="th-facts th-facts--roadmap">
<article>
<p class="th-card-badge">Roadmap · not yet shipped</p>
<h3>Copy-on-write agent branches</h3>
<p>Fork a database at any <code>recorded_position</code> for isolated agent exploration, then verify and merge back atomically.</p>
</article>
<article>
<p class="th-card-badge">Roadmap · not yet shipped</p>
<h3>Hot/cold Parquet &amp; DuckDB tiering</h3>
<p>Archive historical fact segments to immutable Parquet files and query hot + cold tiers transparently via federated DuckDB scans.</p>
</article>
<article>
<p class="th-card-badge">Roadmap · not yet shipped</p>
<h3>Hybrid FTS + vector Datalog</h3>
<p>Combine exact relational joins and temporal cuts with native <code>fts</code> full-text and <code>similar</code> vector retrieval predicates inside Datalog.</p>
</article>
<article>
<p class="th-card-badge">Roadmap · not yet shipped</p>
<h3>Incremental &amp; live reactive queries</h3>
<p>Push-based <code>watchQuery</code> streams and incremental derivation maintenance over committed transaction deltas.</p>
</article>
</div>
<p><a class="th-more" href="/roadmap">Read the full roadmap →</a></p>
</div>
</section>

<section class="th-family" aria-labelledby="family-title">
<div class="th-family__head">
<div>
<p class="th-label">Part of the WorldVM family</p>
<h2 id="family-title">Small experiments. Bigger worlds.</h2>
</div>
<p>Triplex is one thread in a family of open experiments in software that can describe, remember, coordinate, and explain itself. WorldVM is where they meet: a runtime for living domain models, built on facts that Triplex remembers.</p>
</div>
<ul class="th-family__grid">
<li class="th-family__here"><div><strong>Triplex</strong><em>A memory for your world.</em><span>You are here: an embedded bitemporal fact engine that keeps time, rules, and provenance together.</span></div></li>
<li><a class="no-icon" href="https://forma-lang.com"><strong>Forma ↗</strong><em>Little language. Big ideas.</em><span>A typed Lisp for building domain-specific languages.</span></a></li>
<li><a class="no-icon" href="https://schematics.run"><strong>Schematics ↗</strong><em>Every app hides a second program.</em><span>Small Effect libraries that make application rules inspectable.</span></a></li>
<li><a class="no-icon" href="https://foldworks.dev"><strong>Foldworks ↗</strong><em>Give the machinery a face.</em><span>Outliners, data grids, forms, and diagrams for Foldkit.</span></a></li>
<li><a class="no-icon" href="https://open-ontology.com"><strong>Open Ontology ↗</strong><em>Every platform, checked as one program.</em><span>Configuration as code, type-checked across platforms.</span></a></li>
</ul>
<a class="th-family__cta no-icon" href="https://worldvm.com/">Meet the whole family at worldvm.com ↗</a>
</section>

<nav class="th-guides" aria-label="Guides">
<p class="th-label">Keep reading</p>
<div>
<a href="/getting-started">Quickstart →</a>
<a href="/agents">Modeling guide →</a>
<a href="/concepts">Core concepts →</a>
<a href="/datalog">Datalog →</a>
<a href="/configuration">Typed configuration →</a>
<a href="/derivations">Derivations →</a>
<a href="/sensitive-values">Sensitive values →</a>
<a href="/commit-validators">Commit validators →</a>
<a href="/why">Explain with why →</a>
<a href="/host-integration">Host integration →</a>
<a href="/mcp">MCP server →</a>
<a href="/playground">Playground →</a>
<a href="/current-state">Current state →</a>
<a href="/roadmap">Roadmap →</a>
</div>
</nav>

</div>
