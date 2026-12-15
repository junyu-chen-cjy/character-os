/* MOCK DATA — prototype only. Defines the view-model contract the real runtime must satisfy.
   Entities: Driver · Layer · Model · Tool · Role (library definition) · Project → Node (role *instance*) / Edge / Run / Revision. */
window.CO = window.CO || {};
(function (CO) {
  CO.DRIVERS = {
    native:       { label: 'Native',       long: 'Native Agent',       icon: 'terminal', blurb: 'Vendor CLI / app runs the loop. We observe and nudge.' },
    programmable: { label: 'Programmable', long: 'Programmable Agent', icon: 'code',     blurb: 'Scripted harness we own end-to-end.' },
    api:          { label: 'API',          long: 'API Agent',          icon: 'plug',     blurb: 'Direct model API through the Character OS harness.' }
  };
  CO.LAYERS = {
    1: { short: 'L1', label: 'Global Cognition',        hint: 'Frames the goal, owns the whole picture' },
    2: { short: 'L2', label: 'Cognition & Discussion',  hint: 'Reasons, debates, critiques, synthesises' },
    3: { short: 'L3', label: 'Execution',               hint: 'Does the work: tools, code, data, writing' }
  };
  CO.TIERS = ['Low', 'Med', 'High', 'Max'];

  CO.MODELS = [
    { id: 'opus',   short: 'Opus',        name: 'Claude Opus',    provider: 'Anthropic', ctx: '200K', price: '$15 / $75',   tiers: 4, drivers: ['native','programmable','api'], key: 'ok' },
    { id: 'sonnet', short: 'Sonnet',      name: 'Claude Sonnet',  provider: 'Anthropic', ctx: '200K', price: '$3 / $15',    tiers: 4, drivers: ['native','programmable','api'], key: 'ok' },
    { id: 'haiku',  short: 'Haiku',       name: 'Claude Haiku',   provider: 'Anthropic', ctx: '200K', price: '$0.8 / $4',   tiers: 2, drivers: ['programmable','api'],          key: 'ok' },
    { id: 'gpt5',   short: 'GPT-5',       name: 'GPT-5',          provider: 'OpenAI',    ctx: '400K', price: '$10 / $40',   tiers: 4, drivers: ['native','programmable','api'], key: 'ok' },
    { id: 'gemini', short: 'Gemini 2.5',  name: 'Gemini 2.5 Pro', provider: 'Google',    ctx: '1M',   price: '$2.5 / $15',  tiers: 3, drivers: ['native','programmable','api'], key: 'ok' },
    { id: 'qwen',   short: 'Qwen3 Max',   name: 'Qwen3 Max',      provider: 'Alibaba',   ctx: '256K', price: '$1.6 / $6.4', tiers: 3, drivers: ['programmable','api'],          key: 'missing' },
    { id: 'dsv3',   short: 'DeepSeek V3', name: 'DeepSeek V3',    provider: 'DeepSeek',  ctx: '128K', price: '$0.3 / $1.1', tiers: 1, drivers: ['programmable','api'],          key: 'ok' }
  ];

  CO.TOOLS = [
    { id: 'search',  name: 'Web Search',     kind: 'MCP',      access: ['read'],         drivers: ['native','programmable','api'], grant: 'allow' },
    { id: 'browser', name: 'Browser',        kind: 'MCP',      access: ['read','net'],   drivers: ['native','programmable'],       grant: 'ask'   },
    { id: 'fs',      name: 'File System',    kind: 'Built-in', access: ['read','write'], drivers: ['native','programmable','api'], grant: 'ask'   },
    { id: 'shell',   name: 'Shell',          kind: 'Built-in', access: ['exec'],         drivers: ['native','programmable'],       grant: 'ask'   },
    { id: 'py',      name: 'Python Sandbox', kind: 'Sandbox',  access: ['exec'],         drivers: ['programmable','api'],          grant: 'allow' },
    { id: 'github',  name: 'GitHub',         kind: 'MCP',      access: ['read','write'], drivers: ['native','programmable','api'], grant: 'ask'   },
    { id: 'vector',  name: 'Vector Memory',  kind: 'Memory',   access: ['read'],         drivers: ['programmable','api'],          grant: 'allow' },
    { id: 'doc',     name: 'Doc Writer',     kind: 'Built-in', access: ['write'],        drivers: ['programmable','api'],          grant: 'allow' }
  ];

  /* ---------- Global role library: reusable *definitions* ---------- */
  CO.ROLES = [
    { id: 'chief',      name: 'Chief of Staff',     title: 'Frames goals, routes work',         layer: 1, driver: 'native',       app: 'Claude Code', model: 'opus',   tier: 2, tools: ['fs','github','search'],      resident: true,  ver: 4, mission: 'Owns the brief end to end. Decomposes goals, picks who works on what, and keeps the whole organisation pointed at the outcome. Escalates only what truly needs the human.' },
    { id: 'strategist', name: 'Strategist',         title: 'Prioritises angles & trade-offs',   layer: 1, driver: 'api',                            model: 'gpt5',   tier: 3, tools: ['search'],                    resident: false, ver: 2, mission: 'Challenges framing, ranks options, and states the trade-offs before work is spent.' },
    { id: 'researcher', name: 'Lead Researcher',    title: 'Plans & runs investigations',       layer: 2, driver: 'programmable',                   model: 'sonnet', tier: 2, tools: ['search','browser','vector'], resident: false, ver: 3, mission: 'Turns a question into a research plan, delegates collection and analysis, and returns sourced findings with confidence levels.' },
    { id: 'librarian',  name: 'Librarian',          title: 'Long-term memory keeper',           layer: 2, driver: 'programmable',                   model: 'haiku',  tier: 1, tools: ['vector','fs'],               resident: true,  ver: 3, mission: 'Maintains a per-project knowledge base. Answers “have we seen this before?” and files new findings.' },
    { id: 'critic',     name: 'Red-Team Critic',    title: 'Finds the weak claim',              layer: 2, driver: 'api',                            model: 'gemini', tier: 2, tools: ['search'],                    resident: true,  ver: 5, mission: 'Attacks every conclusion. Demands sources, flags low-confidence claims, and can block publication.' },
    { id: 'synth',      name: 'Synthesist',         title: 'Merges findings into structure',    layer: 2, driver: 'native',       app: 'Codex CLI',   model: 'gpt5',   tier: 2, tools: ['fs','shell'],                resident: false, ver: 2, mission: 'Builds the outline and keeps it consistent as findings arrive.' },
    { id: 'architect',  name: 'Systems Architect',  title: 'Designs structure before code',     layer: 2, driver: 'native',       app: 'Claude Code', model: 'opus',   tier: 3, tools: ['fs','github','shell'],       resident: false, ver: 3, mission: 'Produces module boundaries and migration plans; reviews diffs against them.' },
    { id: 'reviewer',   name: 'Code Reviewer',      title: 'Reviews diffs, blocks regressions', layer: 2, driver: 'api',                            model: 'sonnet', tier: 2, tools: ['github'],                    resident: false, ver: 2, mission: 'Reads every change set and returns approve / request-changes with reasons.' },
    { id: 'editor',     name: 'Copy Editor',        title: 'Tone, clarity, consistency',        layer: 2, driver: 'api',                            model: 'sonnet', tier: 1, tools: ['doc'],                       resident: false, ver: 2, mission: 'Edits for voice and clarity against a style guide.' },
    { id: 'harvester',  name: 'Web Harvester',      title: 'Collects & cleans sources',         layer: 3, driver: 'programmable',                   model: 'haiku',  tier: 0, tools: ['browser','search','fs'],     resident: false, ver: 6, mission: 'Crawls, extracts and normalises sources at volume. May spawn short-lived subagents per site.' },
    { id: 'analyst',    name: 'Data Analyst',       title: 'Numbers, tables, charts',           layer: 3, driver: 'native',       app: 'Codex CLI',   model: 'gpt5',   tier: 2, tools: ['py','fs','shell'],           resident: false, ver: 2, mission: 'Builds datasets and quantitative models from collected sources.' },
    { id: 'engineer',   name: 'Prototype Engineer', title: 'Builds working prototypes',         layer: 3, driver: 'native',       app: 'Claude Code', model: 'sonnet', tier: 2, tools: ['fs','shell','github'],       resident: false, ver: 7, mission: 'Implements prototypes and visualisations in a sandboxed working copy.' },
    { id: 'writer',     name: 'Report Writer',      title: 'Drafts long-form deliverables',     layer: 3, driver: 'api',                            model: 'opus',   tier: 2, tools: ['doc'],                       resident: false, ver: 3, mission: 'Writes sections from outlines, citing the source ledger.' },
    { id: 'verifier',   name: 'Fact Verifier',      title: 'Checks claims against sources',     layer: 3, driver: 'api',                            model: 'qwen',   tier: 1, tools: ['search','browser'],          resident: false, ver: 1, mission: 'Verifies individual claims and returns a verdict with evidence.' },
    { id: 'qa',         name: 'QA Runner',          title: 'Runs tests, reports failures',      layer: 3, driver: 'programmable',                   model: 'haiku',  tier: 1, tools: ['shell','py'],                resident: false, ver: 2, mission: 'Executes test suites and summarises regressions.' }
  ];
  const R = () => Object.fromEntries(CO.ROLES.map(r => [r.id, r]));
  CO.role = id => CO.ROLES.find(r => r.id === id);
  CO.model = id => CO.MODELS.find(m => m.id === id);
  CO.tool = id => CO.TOOLS.find(t => t.id === id);

  /* Node factory: inherits library defaults; anything passed in `o` is an instance-level override. */
  const N = (id, role, o) => {
    const r = R()[role];
    return Object.assign({
      id, role, name: r.name, title: r.title, layer: r.layer, driver: r.driver,
      app: r.app, model: r.model, tier: r.tier, tools: r.tools.slice(),
      resident: r.resident, status: 'idle', over: [], subPolicy: 'ask'
    }, o);
  };
  CO.N = N;
  const E = (a, b, kind, o) => Object.assign({ id: a + '~' + b, a, b, kind, bidir: kind === 'comm' }, o);
  CO.E = E;

  /* ---------- Project A — Live, Automatic (Free layout = functional cluster pods) ---------- */
  const atlas = {
    id: 'atlas', name: 'Atlas Research', state: 'live', mode: 'automatic', origin: 'Auto-generated from brief',
    brief: 'Solid-state battery landscape, 2020–2026 — executive report for investors',
    rev: 12, preconfirm: false, budget: { cap: 12, used: 6.82, unit: '$' }, updated: 'now',
    activity: [2,3,2,4,5,4,6,7,6,8,9,8,10,9,11,10,12,11,13,12],
    nodes: [
      /* Command hub */
      N('strategist','strategist',{ status: 'idle',      fx: -260, fy: -10, task: 'Idle · last: ranked research angles (41s into run)', session: null }),
      N('chief','chief',          { status: 'working',   fx: 10,   fy: 20,  task: 'Monitoring 6 delegations; replanning scope after your note', session: { app: 'Claude Code', path: '~/Projects/atlas-research', id: 'a91f3c07' }, ctx: 62, tokens: '212K', cost: '$1.94' }),
      /* Investigation & memory pod (left) */
      N('librarian','librarian',  { status: 'idle',      fx: -545, fy: 150, task: 'Idle · filed 3 notes', ctx: 12, tokens: '14K', cost: '$0.02' }),
      N('researcher','researcher',{ status: 'working',   fx: -285, fy: 165, task: 'Extending scope: CATL, BYD, Gotion', tools: ['search','browser','vector','fs'], over: ['+1 tool'], ctx: 54, tokens: '188K', cost: '$1.21' }),
      /* Adversarial & verification gate (center) */
      N('critic','critic',        { status: 'waiting',   fx: 10,   fy: 215, task: 'Waiting on Fact Verifier · 12 claims queued', over: ['model'], model: 'gemini', ctx: 38, tokens: '96K', cost: '$0.88' }),
      /* Synthesis & build pod (right) */
      N('synth','synth',          { status: 'working',   fx: 305,  fy: 165, task: 'Merging dataset v1 into outline v2', session: { app: 'Codex CLI', path: '~/Projects/atlas-research/.outline', id: '7be20d41' }, ctx: 47, tokens: '120K', cost: '$0.64' }),
      /* Execution pods */
      N('verifier','verifier',    { since: 480, status: 'attention', fx: 10,   fy: 390, task: 'Needs your approval · paywalled journal fetch ($4.90)', ctx: 21, tokens: '41K', cost: '$0.07' }),
      N('harvester','harvester',  { status: 'working',   fx: -510, fy: 335, task: 'Crawling 14 → 17 company sites (2 subagents)', subPolicy: 'auto', ctx: 33, tokens: '310K', cost: '$0.41' }),
      N('analyst','analyst',      { status: 'working',   fx: -255, fy: 350, task: 'Normalising cost-per-kWh across 38 rows', session: { app: 'Codex CLI', path: '~/Projects/atlas-research/data', id: 'c4d81e92' }, ctx: 71, tokens: '240K', cost: '$0.77' }),
      N('engineer','engineer',    { status: 'paused',    fx: 275,  fy: 350, task: 'Paused by you · yield-curve prototype 60% done', session: { app: 'Claude Code', path: '~/Projects/atlas-research/viz', id: '3f6a9b15' }, ctx: 58, tokens: '175K', cost: '$0.93' }),
      N('writer','writer',        { status: 'working',   fx: 530,  fy: 335, task: 'Drafting §1–3 from outline v2', ctx: 26, tokens: '88K', cost: '$0.61' }),
      { id: 's1', role: null, sub: 'harvester', name: 'harvest · SES', layer: 3, driver: 'programmable', status: 'working', fx: -575, fy: 452, model: 'haiku', tier: 0, tools: [], over: [] },
      { id: 's2', role: null, sub: 'harvester', name: 'harvest · SEC', layer: 3, driver: 'programmable', status: 'working', fx: -410, fy: 452, model: 'haiku', tier: 0, tools: [], over: [] }
    ],
    edges: [
      E('chief','strategist','comm'), E('chief','researcher','delegate'), E('chief','synth','delegate'), E('chief','critic','comm'),
      E('strategist','researcher','delegate'),
      E('researcher','harvester','delegate'), E('researcher','analyst','delegate'), E('researcher','librarian','comm'), E('researcher','critic','comm'),
      E('synth','engineer','delegate'), E('synth','writer','delegate'), E('analyst','synth','comm'), E('analyst','engineer','comm'),
      E('critic','verifier','delegate'), E('verifier','writer','comm'),
      E('harvester','s1','own'), E('harvester','s2','own')
    ],
    events: [
      [0,'you','chief','guide','Brief: solid-state battery landscape 2020–2026, executive report for investors.'],
      [8,'chief','strategist','query','Which angles matter most for an investor audience?'],
      [41,'strategist','chief','report','Prioritise manufacturing yield, cost curve and the three leading consortia.'],
      [52,'chief','researcher','delegate','Map consortia, patents, pilot lines. Budget 400K tokens.'],
      [55,'chief','synth','delegate','Stand by; merge findings into an outline as they land.'],
      [96,'researcher','harvester','delegate','Collect filings and news for 14 companies.'],
      [99,'researcher','analyst','delegate','Build a yield / cost dataset from harvested sources.'],
      [140,'harvester','s1','spawn','Spawned 2 subagents for site-specific crawling.'],
      [212,'researcher','librarian','query','Any prior notes on pilot-line yields?'],
      [230,'librarian','researcher','report','3 notes found (Nov 2024), attached.'],
      [355,'analyst','synth','report','Dataset v1: 38 rows, yield estimates for 9 firms.'],
      [402,'critic','researcher','query','Source for the 85% yield claim?'],
      [431,'researcher','critic','report','Press release only — marked low confidence.'],
      [520,'critic','verifier','delegate','Verify 12 claims in draft §2–3.'],
      [560,'verifier','critic','alert','Needs approval: fetch paywalled journal, $4.90.'],
      [610,'synth','engineer','delegate','Prototype a yield-curve visualisation from dataset v1.'],
      [700,'engineer','analyst','query','Units for cost_per_kwh column?'],
      [721,'analyst','engineer','report','USD per kWh, pack level.'],
      [842,'you','researcher','guide','Add Chinese consortia (CATL, BYD) to the scope.'],
      [850,'researcher','harvester','delegate','Extend crawl: CATL, BYD, Gotion.'],
      [940,'synth','writer','delegate','Draft §1–3 from outline v2.'],
      [1042,'chief','critic','query','Status of the fact-check?'],
      [1075,'critic','chief','report','Blocked on verifier approval; 0 of 12 verified.']
    ],
    revisions: [
      { rev: 12, at: '18:52', by: 'You',          text: 'Critic model GPT-5 → Gemini 2.5 Pro', t: 700 },
      { rev: 11, at: '18:49', by: 'Orchestrator', text: 'Added Fact Verifier under Red-Team Critic', t: 480 },
      { rev: 10, at: '18:44', by: 'Orchestrator', text: 'Spawn policy: Web Harvester → auto (max 2)', t: 140 },
      { rev: 9,  at: '18:41', by: 'Orchestrator', text: 'Architecture generated from brief (9 roles)', t: 0 }
    ],
    runs: [
      { id: 'R-0412', started: 'Today 18:41',     mode: 'Automatic', dur: '18m', cost: '$6.82',  result: 'running',   rev: '9 → 12', note: 'Investor report' },
      { id: 'R-0411', started: 'Yesterday 21:08', mode: 'Automatic', dur: '42m', cost: '$11.40', result: 'completed', rev: '6 → 9',  note: 'Landscape draft' },
      { id: 'R-0409', started: 'Mon 10:20',       mode: 'Template',  dur: '27m', cost: '$7.15',  result: 'completed', rev: '4 → 6',  note: 'Research Squad dry run' },
      { id: 'R-0406', started: 'Sun 16:02',       mode: 'Manual',    dur: '9m',  cost: '$1.90',  result: 'stopped',   rev: '1 → 3',  note: 'Budget guard tripped' }
    ]
  };

  /* ---------- Project B — Planned, Template ---------- */
  const pulse = {
    id: 'pulse', name: 'Pulse Launch', state: 'planned', mode: 'template', origin: 'Template · Launch Desk',
    brief: 'Q1 product launch narrative, landing copy and measurement plan',
    rev: 3, preconfirm: true, budget: { cap: 6, used: 0, unit: '$' }, updated: '2h ago',
    activity: [0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    nodes: [
      N('chief','chief',          { fx: -130, fy: 0,   session: { app: 'Claude Code', path: '~/Projects/pulse-launch', id: 'e07b5a22' }, ready: true, ctx: 4, tokens: '8K', cost: '$0.00' }),
      N('strategist','strategist',{ fx: 140,  fy: 0,   ready: true }),
      N('critic','critic',        { fx: -150, fy: 185, ready: true, model: 'sonnet', over: ['model'] }),
      N('editor','editor',        { fx: 150,  fy: 185, ready: true }),
      N('writer','writer',        { fx: 20,   fy: 365, ready: true }),
      N('analyst','analyst',      { fx: 290,  fy: 365, ready: false, issue: 'Codex CLI not signed in on this device', session: null })
    ],
    edges: [
      E('chief','strategist','comm'), E('chief','editor','delegate'), E('chief','critic','comm'),
      E('editor','writer','delegate'), E('editor','analyst','delegate'), E('critic','editor','comm')
    ],
    events: [],
    revisions: [
      { rev: 3, at: 'Today 15:30', by: 'You',      text: 'Critic downgraded to Sonnet (budget)', t: 0 },
      { rev: 2, at: 'Today 15:12', by: 'You',      text: 'Added Analyst under Copy Editor', t: 0 },
      { rev: 1, at: 'Today 14:58', by: 'Template', text: 'Instantiated from Launch Desk', t: 0 }
    ],
    runs: []
  };

  /* ---------- Project C — Template (unbound slots), Manual ---------- */
  const nimbus = {
    id: 'nimbus', name: 'Nimbus Refactor', state: 'template', mode: 'manual', origin: 'Hand-built · from Software Studio',
    brief: 'Split the billing monolith into three services',
    rev: 1, preconfirm: true, budget: { cap: 20, used: 0, unit: '$' }, updated: 'Yesterday',
    activity: [0,0,1,2,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    nodes: [
      N('chief','chief',         { fx: 0,    fy: 0,   slot: true }),
      N('architect','architect', { fx: -135, fy: 185, slot: true }),
      N('reviewer','reviewer',   { fx: 145,  fy: 185, slot: true }),
      N('enga','engineer',       { fx: -270, fy: 365, slot: true, name: 'Engineer · API' }),
      N('engb','engineer',       { fx: 0,    fy: 365, slot: true, name: 'Engineer · Web' }),
      N('qa','qa',               { fx: 270,  fy: 365, slot: true })
    ],
    edges: [
      E('chief','architect','delegate'), E('chief','reviewer','comm'), E('architect','enga','delegate'),
      E('architect','engb','delegate'), E('reviewer','architect','comm'), E('enga','engb','comm'), E('architect','qa','delegate')
    ],
    events: [],
    revisions: [{ rev: 1, at: 'Yesterday', by: 'You', text: 'Created from Software Studio template', t: 0 }],
    runs: []
  };

  CO.PROJECTS = [atlas, pulse, nimbus];
  CO.project = id => CO.PROJECTS.find(p => p.id === id);

  /* Control boundary per driver: what the runtime can really do. full | partial | observe | none */
  CO.CONTROL = [
    { k: 'observe', label: 'Observe activity',    native: ['partial','Hooks + session log; not every internal step is visible'], programmable: ['full','Full event stream'],  api: ['full','Full event stream'] },
    { k: 'guide',   label: 'Send guidance',       native: ['partial','Queued as the next user turn; cannot interrupt a running turn'], programmable: ['full','Injected at next step'], api: ['full','Injected at next step'] },
    { k: 'tools',   label: 'Restrict tools',      native: ['partial','Advisory — the app’s own permission prompts still apply'], programmable: ['full','Enforced by harness'], api: ['full','Enforced by harness'] },
    { k: 'budget',  label: 'Enforce budget',      native: ['observe','Metered from logs; cannot stop mid-turn'], programmable: ['full','Hard stop'], api: ['full','Hard stop'] },
    { k: 'model',   label: 'Switch model live',   native: ['none','Applies on next session start'], programmable: ['full','Next step'], api: ['full','Next step'] },
    { k: 'pause',   label: 'Pause / resume',      native: ['partial','At turn boundary'], programmable: ['full','Immediate'], api: ['full','Immediate'] },
    { k: 'open',    label: 'Open native session', native: ['full','Exact project + session'], programmable: ['none','No native session'], api: ['none','No native session'] }
  ];

  CO.TEMPLATES = [
    { id: 't1', name: 'Research Squad',  desc: 'Orchestrator, strategist, researcher pair with a critic, harvesters and a writer.', layers: [['native','api'],['programmable','programmable','api','native'],['programmable','native','native','api','api']], roles: [['chief','strategist'],['researcher','librarian','critic','synth'],['harvester','analyst','engineer','writer','verifier']], uses: 14, tag: 'Mixed drivers' },
    { id: 't2', name: 'Software Studio', desc: 'Architect-led build team with an independent reviewer and QA.',                    layers: [['native'],['native','api'],['native','native','programmable']], roles: [['chief'],['architect','reviewer'],['engineer','engineer','qa']], uses: 9, tag: 'Native-heavy' },
    { id: 't3', name: 'Debate Panel',    desc: 'Three opposing L2 positions and a judge. Light on execution.',                     layers: [['api'],['api','api','api'],['programmable']], roles: [['strategist'],['critic','editor','reviewer'],['harvester']], uses: 6, tag: 'API-only L2' },
    { id: 't4', name: 'Launch Desk',     desc: 'Narrative, copy and measurement for a product launch.',                            layers: [['native','api'],['api','api'],['api','native']], roles: [['chief','strategist'],['editor','critic'],['writer','analyst']], uses: 5, tag: 'Content' },
    { id: 't5', name: 'Solo + Reviewer', desc: 'One executor, one independent reviewer. The smallest useful organisation.',        layers: [['api'],['api'],['native']], roles: [['strategist'],['reviewer'],['engineer']], uses: 21, tag: 'Minimal' }
  ];

  CO.EXPERIMENT = {
    name: 'Does an L2 Critic improve factual accuracy?',
    hypothesis: 'Adding a Red-Team Critic (and a Verifier) raises verified-claim rate without more than doubling cost.',
    task: 'Atlas brief · 12 runs per variant',
    variants: [
      { id: 'A', name: 'Baseline',            desc: 'No critic',                    layers: [['native'],['programmable','native'],['programmable','native','api']],       quality: 71, cost: 4.1, mins: 14, verified: 58 },
      { id: 'B', name: '+ Critic',            desc: 'API critic at L2',             layers: [['native'],['programmable','api','native'],['programmable','native','api']], quality: 82, cost: 5.6, mins: 19, verified: 74 },
      { id: 'C', name: '+ Critic + Verifier', desc: 'Critic owns a Fact Verifier',  layers: [['native'],['programmable','api','native'],['programmable','native','api','api']], quality: 88, cost: 7.9, mins: 26, verified: 91, best: true }
    ]
  };
})(window.CO);
