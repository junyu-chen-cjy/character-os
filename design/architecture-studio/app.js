/* Architecture Studio — shell, routing, shared helpers, sheets, page views (Overview / Library / Lab / Runs).
   The interactive canvas engine lives in canvas.js. Zero external dependencies. */
(function (CO) {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const initials = n => String(n).replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

  /* ---------- shared state ---------- */
  const S = CO.S = {
    route: { view: 'overview', project: 'atlas' },
    lib: { tab: 'roles', role: 'chief', q: '', layer: 0 },
    lab: { tab: 'templates' },
    run: 'R-0412',
    side: window.innerWidth < 1340 ? 'closed' : 'open',
    window: 'embedded',
    sheet: null,
    canvas: {
      archState: 'live', layout: 'layers', sel: null, inspTab: 'overview', insp: true,
      dock: true, dockTab: 'comms', rel: { delegate: true, comm: true, own: true },
      flyout: false, connect: null, replay: null, pending: [], filter: 'all'
    }
  };
  CO.ACT = {}; CO.SET = {};
  CO.u = {
    $, $$, esc, initials,
    av: (name, cls) => `<span class="av ${cls || ''}">${esc(initials(name))}</span>`,
    drvIc: (d, size) => { size = size || 18; return `<span class="drv-ic ${d}" style="width:${size}px;height:${size}px">${I(CO.DRIVERS[d].icon, Math.round(size * .62))}</span>`; },
    drvTag: d => `<span class="drv ${d}">${CO.u.drvIc(d)}${CO.DRIVERS[d].label}</span>`,
    stLabel: { working: 'Working', idle: 'Idle', waiting: 'Waiting', attention: 'Needs you', paused: 'Paused', error: 'Error', none: '—' },
    st: s => `<span class="st"><span class="sd ${s}"></span>${CO.u.stLabel[s]}</span>`,
    seg: (k, items, v, cls, defer) => `<div class="seg ${cls || ''}" data-seg="${k}" ${defer ? 'data-defer="1"' : ''}><span class="thumb"></span>${items.map(i => `<button type="button" data-act="seg" data-k="${k}" data-v="${i.v}" aria-pressed="${i.v === v}" ${i.disabled ? 'disabled' : ''}>${i.icon ? I(i.icon, 13) : ''}${i.label}</button>`).join('')}</div>`,
    thumbs(root) { $$('.seg', root || document).forEach(s => { const b = $('button[aria-pressed="true"]', s), t = $('.thumb', s); if (!b || !t) return; t.style.width = b.offsetWidth + 'px'; t.style.transform = `translateX(${b.offsetLeft}px)`; }); },
    tgl: (on, act, arg) => `<button type="button" class="tgl" role="switch" aria-checked="${!!on}" data-act="${act}" data-arg="${arg || ''}"></button>`,
    toast(msg, icon) { const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = (icon ? I(icon, 14) : '') + esc(msg); $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3300); },
    state: s => `<span class="state-pill ${s}">${s === 'live' ? '<span class="sd working"></span>' : ''}${{ live: 'Live', planned: 'Planned', template: 'Template' }[s]}</span>`,
    mixbar(nodes) { const c = { native: 0, programmable: 0, api: 0 }; nodes.filter(n => !n.sub).forEach(n => c[n.driver]++); return `<div class="mix" title="Native ${c.native} · Programmable ${c.programmable} · API ${c.api}">${Object.keys(c).filter(k => c[k]).map(k => `<i class="${k}" style="flex:${c[k]}"></i>`).join('')}</div>`; },
    short: id => (CO.model(id) || {}).short || id,
    topo(nodes, links, w, h) {
      const pad = 9, byL = { 1: [], 2: [], 3: [] }; nodes.forEach(n => byL[n.layer].push(n));
      const pos = {}; [1, 2, 3].forEach((l, li) => { const arr = byL[l]; arr.forEach((n, i) => { pos[n.id] = [pad + (w - 2 * pad) * ((i + .5) / arr.length), pad + (h - 2 * pad) * (li / 2)]; }); });
      let o = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="thumb-topo">`;
      links.forEach(([a, b]) => { if (pos[a] && pos[b]) o += `<path class="mt-e" d="M${pos[a][0]},${pos[a][1]} C${pos[a][0]},${(pos[a][1] + pos[b][1]) / 2} ${pos[b][0]},${(pos[a][1] + pos[b][1]) / 2} ${pos[b][0]},${pos[b][1]}"/>`; });
      nodes.forEach(n => { const p = pos[n.id]; if (p) o += `<rect class="mt-${n.driver}" x="${p[0] - 5}" y="${p[1] - 3}" width="10" height="6" rx="2"/>`; });
      return o + '</svg>';
    },
    projTopo(p, w, h) { const ns = p.nodes.filter(n => !n.sub); return CO.u.topo(ns, p.edges.filter(e => ns.find(n => n.id === e.a) && ns.find(n => n.id === e.b)).map(e => [e.a, e.b]), w, h); },
    tplTopo(layers, w, h) {
      const nodes = [], links = []; layers.forEach((arr, li) => arr.forEach((d, i) => nodes.push({ id: `${li}.${i}`, layer: li + 1, driver: d })));
      layers.forEach((arr, li) => { if (li === 0) return; let prev = layers[li - 1]; if (!prev.length) prev = layers[li - 2] || []; const pl = prev.length ? (layers[li - 1].length ? li - 1 : li - 2) : null; if (pl == null) return; arr.forEach((_, i) => links.push([`${pl}.${Math.min(prev.length - 1, Math.floor(i * prev.length / arr.length))}`, `${li}.${i}`])); });
      return CO.u.topo(nodes, links, w, h);
    },
    spark(a, live) { const w = 84, h = 24, m = Math.max.apply(null, a.concat(1)); const pts = a.map((v, i) => [i * w / (a.length - 1), h - 2 - (v / m) * (h - 5)]); const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(''); return `<svg class="spark ${live ? 'live' : ''}" viewBox="0 0 ${w} ${h}">${live ? `<path class="fillp" d="${d}L${w},${h}L0,${h}Z"/>` : ''}<path d="${d}"/></svg>`; },
    cov: (lv, label) => `<span class="cov ${lv}"><i></i>${label || { full: 'Enforced', partial: 'Advisory', observe: 'Observe only', none: 'Unavailable' }[lv]}</span>`
  };
  const u = CO.u;

  /* ---------- popover & modal sheet ---------- */
  let popEl = null, popCleanup = null, sheetEl = null;
  CO.closePop = () => { if (popEl) { popEl.remove(); popEl = null; } if (popCleanup) { document.removeEventListener('pointerdown', popCleanup, true); popCleanup = null; } };
  CO.openPop = (anchor, html, o) => {
    CO.closePop(); o = o || {};
    const r = anchor.getBoundingClientRect(), p = document.createElement('div');
    p.className = 'pop'; p.style.width = (o.width || 280) + 'px'; p.innerHTML = html;
    document.body.appendChild(p); popEl = p;
    const w = p.offsetWidth, hh = p.offsetHeight;
    let left = o.align === 'left' ? r.left : r.right - w; left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
    let top = o.up ? r.top - hh - 6 : r.bottom + 6; top = Math.max(8, Math.min(window.innerHeight - hh - 8, top));
    p.style.left = left + 'px'; p.style.top = top + 'px'; p.style.transformOrigin = (o.align === 'left' ? 'top left' : 'top right');
    popCleanup = e => { if (!p.contains(e.target) && !anchor.contains(e.target)) CO.closePop(); };
    setTimeout(() => document.addEventListener('pointerdown', popCleanup, true), 0);
    return p;
  };
  CO.closeSheet = () => { if (sheetEl) { sheetEl.remove(); sheetEl = null; S.sheet = null; } };
  CO.openSheet = html => {
    CO.closePop(); CO.closeSheet();
    const s = document.createElement('div'); s.className = 'sheet-scrim'; s.innerHTML = html;
    s.addEventListener('pointerdown', e => { if (e.target === s) CO.closeSheet(); });
    document.body.appendChild(s); sheetEl = s; u.thumbs(s);
    const inp = $('input,textarea', s); if (inp) setTimeout(() => inp.focus(), 20);
  };

  /* ---------- routing ---------- */
  const NAV = { overview: ['overview', 'Overview'], library: ['book', 'Role Library'], lab: ['flask', 'Templates & Lab'] };
  const hashOf = (v, p) => '#/' + v + ((v === 'canvas' || v === 'runs') ? '/' + (p || S.route.project) : '');
  CO.go = (view, project) => { const h = hashOf(view, project); if (location.hash === h) route(); else location.hash = h; };
  function parseHash() { const m = location.hash.replace(/^#\//, '').split('/'); const v = m[0] || 'overview'; if (['overview', 'library', 'lab', 'canvas', 'runs'].includes(v)) { S.route.view = v; if (m[1] && CO.project(m[1])) S.route.project = m[1]; } }

  let current = null;
  function route() {
    parseHash();
    if (current === 'canvas' && CO.Canvas) CO.Canvas.unmount();
    CO.closePop(); CO.closeSheet();
    const v = S.route.view, host = $('#view');
    host.style.animation = 'none'; host.offsetHeight; host.style.animation = '';
    if (v === 'canvas') CO.Canvas.prepare(S.route.project);
    renderSide(); renderToolbar();
    host.innerHTML = '';
    if (v === 'overview') host.innerHTML = viewOverview();
    else if (v === 'library') host.innerHTML = viewLibrary();
    else if (v === 'lab') host.innerHTML = viewLab();
    else if (v === 'runs') host.innerHTML = viewRuns();
    else if (v === 'canvas') CO.Canvas.mount(host, S.route.project);
    current = v; u.thumbs($('#toolbar')); u.thumbs(host);
  }
  const reRender = () => {
    const h = $('#view'); const sc = $('.page,.split>.r,.runs .rl', h); const top = sc ? sc.scrollTop : 0;
    if (S.route.view === 'overview') h.innerHTML = viewOverview();
    else if (S.route.view === 'library') h.innerHTML = viewLibrary();
    else if (S.route.view === 'lab') h.innerHTML = viewLab();
    else if (S.route.view === 'runs') h.innerHTML = viewRuns();
    const sc2 = $('.page,.split>.r,.runs .rl', h); if (sc2) sc2.scrollTop = top;
    u.thumbs(h); u.thumbs($('#toolbar'));
  };
  CO.reRender = reRender;

  /* ---------- rail / sidebar / toolbar ---------- */
  const lights = '<span class="win-lights" aria-hidden="true"><i></i><i></i><i></i></span>';
  function renderRail() {
    const mods = [['chat', 'Chat'], ['workspace', 'Workspace'], ['arch', 'Architecture'], ['memory', 'Memory']];
    $('#rail').innerHTML = mods.map(([i, l]) => `<button class="rb" ${l === 'Architecture' ? 'aria-current="page"' : ''} data-tip="${l}" data-act="module" data-arg="${l}">${I(i, 18)}</button>`).join('') + '<span class="sp"></span>' + `<button class="rb" data-tip="Settings" data-act="module" data-arg="Settings">${I('settings', 18)}</button>`;
  }
  function renderSide() {
    const v = S.route.view, pid = S.route.project, live = CO.PROJECTS.filter(p => p.state === 'live').length;
    const needs = CO.PROJECTS.reduce((a, p) => a + p.nodes.filter(n => n.status === 'attention' || n.ready === false).length, 0);
    $('#side').innerHTML = `
      <div class="side-head"><h2>${lights}Architecture</h2><button class="ib" data-act="side" data-tip="Hide sidebar" data-tip-pos="b">${I('sidebar', 16)}</button></div>
      ${Object.keys(NAV).map(k => `<button class="nav" data-act="go" data-arg="${k}" ${v === k ? 'aria-current="page"' : ''}>${I(NAV[k][0], 16)}${NAV[k][1]}</button>`).join('')}
      <div class="grp"><span class="overline">Projects</span><button class="ib sm" data-act="newproj" data-tip="New project" data-tip-pos="b">${I('plus', 14)}</button></div>
      ${CO.PROJECTS.map(p => { const open = (v === 'canvas' || v === 'runs') && pid === p.id; return `
        <button class="proj ${open ? 'open' : ''}" data-act="project" data-arg="${p.id}"><span class="sdot ${p.state}"><i></i></span><span class="truncate">${esc(p.name)}</span>${p.nodes.some(n => n.status === 'attention') ? `<span class="sd attention" style="margin-left:auto"></span>` : `<span class="ch">${I('cr', 13)}</span>`}</button>
        <div class="proj-sub ${open ? 'open' : ''}"><div>
          <button class="nav" data-act="go2" data-arg="canvas:${p.id}" ${open && v === 'canvas' ? 'aria-current="page"' : ''}>${I('arch', 15)}Canvas</button>
          <button class="nav" data-act="go2" data-arg="runs:${p.id}" ${open && v === 'runs' ? 'aria-current="page"' : ''}>${I('history', 15)}Runs${p.runs.length ? `<span class="n">${p.runs.length}</span>` : ''}</button>
        </div></div>`; }).join('')}
      <div class="side-foot"><span class="sd working"></span>${live} live${needs ? ` · <span style="color:var(--warn);font-weight:600">${needs} need${needs > 1 ? '' : 's'} you</span>` : ''}</div>`;
  }
  function renderToolbar() {
    const v = S.route.view, P = CO.project(S.route.project);
    const toggle = `${lights}<button class="ib" data-act="side" data-tip="Sidebar" data-tip-pos="b" style="${S.side === 'open' ? 'display:none' : ''}" id="sideBtn">${I('sidebar', 16)}</button>`;
    let start = '';
    if (v === 'canvas' || v === 'runs') {
      start = `<div class="crumb"><button class="pbtn" data-act="projpop" title="Switch project"><span class="sdot ${P.state}"><i></i></span><span>${esc(P.name)}</span>${I('cd', 11)}</button><span class="sep">/</span><span class="cur">${v === 'canvas' ? 'Architecture' : 'Runs'}</span>${v === 'canvas' ? `<span class="chip line num" id="revChip" data-tip="Architecture revision" data-tip-pos="b" style="font-weight:600">rev ${P.rev}</span>` : ''}</div>`;
    } else {
      start = `<div class="crumb"><span class="cur">${{ overview: 'Overview', library: 'Role Library', lab: 'Templates & Lab' }[v]}</span></div>`;
    }
    let mid = '', end = '';
    if (v === 'library') mid = u.seg('libTab', [{ v: 'roles', label: 'Roles', icon: 'user' }, { v: 'tools', label: 'Tools', icon: 'tools' }, { v: 'models', label: 'Models', icon: 'cpu' }], S.lib.tab);
    if (v === 'lab') mid = u.seg('labTab', [{ v: 'templates', label: 'Templates', icon: 'template' }, { v: 'experiments', label: 'Experiments', icon: 'flask' }], S.lab.tab);
    if (v === 'overview') end = `<button class="btn primary" data-act="newproj">${I('plus', 14)}New project</button>`;
    if (v === 'library' && S.lib.tab === 'roles') end = `<button class="btn primary" data-act="rolesheet" data-arg="new">${I('plus', 14)}New role</button>`;
    if (v === 'canvas') { mid = CO.Canvas.toolbarMid(); end = `<span id="tbCanvas" class="row" style="gap:6px">${CO.Canvas.toolbarEnd()}</span>`; }
    $('#toolbar').innerHTML = `${toggle}${start}<div class="mid" id="tbMid">${mid}</div><div class="end">${end}<span class="vsep"></span>
      <button class="ib ${S.window === 'standalone' ? 'on' : ''}" data-act="detach" data-tip="${S.window === 'standalone' ? 'Dock into main window' : 'Open as standalone window'}" data-tip-pos="b">${I('ext', 15)}</button>
      <button class="ib" data-act="theme" data-tip="Light / dark" data-tip-pos="b" id="themeBtn">${I(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 15)}</button></div>`;
  }
  CO.renderSide = renderSide;
  CO.renderToolbar = renderToolbar;
  CO.syncToolbar = () => { const t = $('#tbCanvas'); if (t) t.innerHTML = CO.Canvas.toolbarEnd(); };

  /* ---------- views ---------- */
  const attention = () => {
    const a = [];
    CO.PROJECTS.forEach(p => p.nodes.forEach(n => {
      if (n.status === 'attention') a.push({ p, n, t: `${n.name} needs your approval`, d: n.task.replace(/^Needs your approval · /, ''), cta: 'Review', tab: 'live' });
      if (n.ready === false) a.push({ p, n, t: `${n.name} isn’t ready`, d: n.issue, cta: 'Fix binding', tab: 'bindings' });
    }));
    return a;
  };
  const hash = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(16).slice(0, 4); };

  function viewOverview() {
    const roles = CO.PROJECTS.reduce((a, p) => a + p.nodes.filter(n => !n.sub).length, 0), spend = CO.PROJECTS.reduce((a, p) => a + p.budget.used, 0), at = attention();
    const res = CO.ROLES.filter(r => r.resident), shownProjs = CO.PROJECTS.slice(0, 3);
    return `<div class="page"><div class="page-in">
      <div class="page-head"><div><h1>All projects</h1><p>Every project owns an independent architecture. Roles come from the global library, while context, working memory and native sessions stay isolated per project.</p></div>
        <div class="stats"><div><b>${CO.PROJECTS.filter(p => p.state === 'live').length}</b><span>Live</span></div><div><b>${roles}</b><span>Role instances</span></div><div><b class="num">$${spend.toFixed(2)}</b><span>Spend today</span></div></div></div>
      ${at.length ? `<section class="attn-box"><div class="attn">${at.map(x => `<div class="a"><span class="ic">${I('alert', 16)}</span><div class="truncate"><b>${esc(x.t)}</b> <span class="mute">· ${esc(x.p.name)} · ${esc(x.d || '')}</span></div><button class="btn sm" data-act="open-node" data-arg="${x.p.id}:${x.n.id}:${x.tab}">${x.cta}</button></div>`).join('')}</div></section>` : ''}
      <section class="sec"><div class="sec-h"><h3>Projects</h3></div>
        <div class="tbl">
          <div class="tr th" style="grid-template-columns:96px minmax(0,1.7fr) 92px 100px 96px 100px 110px 16px"><span></span><span>Project</span><span>State</span><span>Run mode</span><span>Drivers</span><span>Activity</span><span>Budget</span><span></span></div>
          ${CO.PROJECTS.map(p => { const k = p.nodes.filter(n => !n.sub).length; return `
          <div class="tr hov" data-act="project-open" data-arg="${p.id}" style="grid-template-columns:96px minmax(0,1.7fr) 92px 100px 96px 100px 110px 16px;min-height:66px">
            ${u.projTopo(p, 96, 44)}
            <div class="truncate"><div class="nm">${esc(p.name)}</div><div class="sm truncate">${k} roles · ${esc(p.origin)}</div></div>
            <div>${u.state(p.state)}</div>
            <div class="mute" style="text-transform:capitalize">${p.mode}</div>
            <div>${u.mixbar(p.nodes)}</div>
            <div>${u.spark(p.activity, p.state === 'live')}</div>
            <div><div class="num" style="font-size:12px;margin-bottom:4px">$${p.budget.used.toFixed(2)} <span class="faint">/ $${p.budget.cap}</span></div><div class="meter ${p.budget.used / p.budget.cap > .8 ? 'warn' : ''}"><i style="width:${Math.min(100, p.budget.used / p.budget.cap * 100)}%"></i></div></div>
            <span class="faint">${I('cr', 14)}</span></div>`; }).join('')}
        </div></section>
      <section class="sec"><div class="sec-h"><h3>Resident roles <span class="sub">one library definition · one isolated instance per project</span></h3></div>
        <div class="tbl matrix" style="--pcols:${shownProjs.length}"><div class="tr th" style="grid-template-columns:minmax(200px,1.15fr) repeat(${shownProjs.length},minmax(0,1fr))"><span>Role</span>${shownProjs.map(p => `<span>${esc(p.name)}</span>`).join('')}</div>
        ${res.map(r => `<div class="tr compact" style="grid-template-columns:minmax(200px,1.15fr) repeat(${shownProjs.length},minmax(0,1fr))"><div class="row">${u.av(r.name)}<div class="truncate"><div class="nm truncate">${esc(r.name)}</div><div class="sm">${CO.LAYERS[r.layer].short} · ${CO.DRIVERS[r.driver].label} · v${r.ver}</div></div></div>
          ${shownProjs.map(p => { const n = p.nodes.find(x => x.role === r.id); return n ? `<div class="cell-inst"><button class="row" style="gap:7px;min-width:0" data-act="open-node" data-arg="${p.id}:${n.id}:overview"><span class="sd ${p.state === 'live' ? n.status : 'none'}"></span><span class="mono truncate">${n.session ? esc(n.session.id) : 'inst-' + hash(p.id + n.id)}</span></button><span class="mono faint">${n.ctx != null ? n.ctx + '% ctx' : 'fresh'}</span></div>` : `<span class="faint">—</span>`; }).join('')}</div>`).join('')}</div>
        <p class="note" style="color:var(--ink-3);font-size:12px;margin:10px 12px 0">Same identity and defaults, separate context window, working memory and native CLI/IDE session in every project.</p></section>
    </div></div>`;
  }

  function viewLibrary() {
    const t = S.lib.tab;
    if (t === 'tools') return `<div class="page"><div class="page-in">
      <div class="page-head"><div><h1>Tools</h1><p>Capabilities that can be <b>bound</b> to a role. Binding grants a role direct capability access — never task delegation to another agent.</p></div></div>
      <div class="tbl"><div class="tr th" style="grid-template-columns:minmax(0,1.4fr) 90px 130px 110px 120px 90px"><span>Tool</span><span>Source</span><span>Access</span><span>Drivers</span><span>Bound by</span><span>Default</span></div>
      ${CO.TOOLS.map(x => { const by = CO.ROLES.filter(r => r.tools.includes(x.id)); return `<div class="tr compact" style="grid-template-columns:minmax(0,1.4fr) 90px 130px 110px 120px 90px"><div class="row"><span class="av sm">${I('tools', 12)}</span><span class="nm">${x.name}</span></div><span class="mute">${x.kind}</span><div class="tchips">${x.access.map(a => `<span class="chip ${a === 'exec' || a === 'write' ? 'warn' : ''}">${a}</span>`).join('')}</div><div class="row" style="gap:4px">${x.drivers.map(d => u.drvIc(d, 18)).join('')}</div><div class="avs">${by.slice(0, 4).map(r => u.av(r.name, 'sm')).join('')}${by.length > 4 ? `<span class="av sm">+${by.length - 4}</span>` : ''}</div><span class="chip ${x.grant === 'allow' ? 'ok' : 'warn'}" style="width:fit-content">${x.grant}</span></div>`; }).join('')}</div>
      <div class="handoff" style="margin-top:20px"><span class="chip accent">NEXT</span><span>Connect live MCP server discovery, per-tool OAuth/key status, and dry-run permission probes. Library grants act as defaults; every project instance can override them.</span></div></div></div>`;
    if (t === 'models') return `<div class="page"><div class="page-in">
      <div class="page-head"><div><h1>Models</h1><p>Model bindings and reasoning tiers attach per role instance. Live model switching depends on each role’s Driver control boundary.</p></div></div>
      <div class="tbl"><div class="tr th" style="grid-template-columns:minmax(0,1.3fr) 110px 70px 110px 120px 110px 80px"><span>Model</span><span>Provider</span><span>Context</span><span>In / Out $ per M</span><span>Drivers</span><span>Bound by</span><span>Key</span></div>
      ${CO.MODELS.map(m => `<div class="tr compact" style="grid-template-columns:minmax(0,1.3fr) 110px 70px 110px 120px 110px 80px"><div class="row"><span class="av sm">${I('cpu', 12)}</span><span class="nm">${m.name}</span><span class="tier" title="${m.tiers} reasoning tiers">${[0, 1, 2, 3].map(i => `<i class="${i < m.tiers ? 'on' : ''}"></i>`).join('')}</span></div><span class="mute">${m.provider}</span><span class="num mute">${m.ctx}</span><span class="num mute">${m.price}</span><div class="row" style="gap:4px">${m.drivers.map(d => u.drvIc(d, 18)).join('')}</div><span class="mute">${CO.ROLES.filter(r => r.model === m.id).length} roles</span>${m.key === 'ok' ? '<span class="chip ok" style="width:fit-content">Ready</span>' : '<span class="chip warn" style="width:fit-content">No key</span>'}</div>`).join('')}</div>
      <div class="handoff" style="margin-top:20px"><span class="chip accent">NEXT</span><span>Provider credentials and quota pools remain owned by Settings → Providers & Workspace Quota. Wire live health, quota burn, and fallback routing telemetry here.</span></div></div></div>`;
    const q = S.lib.q.toLowerCase(), list = CO.ROLES.filter(r => (!q || (r.name + r.title).toLowerCase().includes(q)) && (!S.lib.layer || r.layer === S.lib.layer));
    const r = CO.role(S.lib.role) || CO.ROLES[0], insts = [];
    CO.PROJECTS.forEach(p => p.nodes.filter(n => n.role === r.id).forEach(n => insts.push({ p, n })));
    return `<div class="split"><div class="l"><div class="lh"><label class="search">${I('search', 14)}<input id="roleQ" placeholder="Search ${CO.ROLES.length} roles" value="${esc(S.lib.q)}" data-input="libq"></label>
      ${u.seg('libLayer', [{ v: 0, label: 'All' }, { v: 1, label: 'L1' }, { v: 2, label: 'L2' }, { v: 3, label: 'L3' }], S.lib.layer, 'full xs')}</div>
      <div class="ls">${list.map(x => `<button class="li" data-act="role" data-arg="${x.id}" aria-selected="${x.id === r.id}">${u.av(x.name)}<div class="grow"><div class="nm row" style="gap:5px">${esc(x.name)}${x.resident ? `<span class="faint">${I('pin', 11)}</span>` : ''}</div><div class="meta truncate">${esc(x.title)}</div></div><span class="lay">${CO.LAYERS[x.layer].short}</span>${u.drvIc(x.driver, 18)}</button>`).join('') || '<div class="empty">No roles match</div>'}</div></div>
      <div class="r"><div class="detail">
        <div class="row" style="gap:14px;margin-bottom:6px">${u.av(r.name, 'lg')}<div class="grow"><h2>${esc(r.name)}</h2><div class="mute">${esc(r.title)}</div></div><span class="chip line num">v${r.ver}</span><button class="btn" data-act="rolesheet" data-arg="${r.id}">Edit definition</button></div>
        <div class="callout" style="margin:18px 0 6px">${I('book', 16)}<span>The library stores the reusable <b>definition</b> — identity, defaults, tools and policy. Each project instantiates its own <b>independent role instance</b> with isolated context, working memory and native session.</span></div>
        <div class="sec"><div class="overline" style="margin-bottom:8px">Mission</div><p style="margin:0;line-height:1.55;max-width:64ch">${esc(r.mission)}</p></div>
        <div class="sec"><div class="overline" style="margin-bottom:10px">Defaults</div><dl class="kv">
          <dt>Layer</dt><dd><span class="chip line">${CO.LAYERS[r.layer].short} · ${CO.LAYERS[r.layer].label}</span></dd>
          <dt>Driver</dt><dd>${u.drvTag(r.driver)}${r.app ? `<span class="mute">· ${esc(r.app)}</span>` : ''}</dd>
          <dt>Model</dt><dd>${CO.model(r.model).name}<span class="tier" style="margin-left:4px">${[0, 1, 2, 3].map(i => `<i class="${i <= r.tier ? 'on' : ''}"></i>`).join('')}</span><span class="mute">${CO.TIERS[r.tier]} reasoning</span></dd>
          <dt>Tools</dt><dd><div class="tchips">${r.tools.map(t => `<span class="tool-chip">${I('tools', 12)}${CO.tool(t).name}</span>`).join('') || '<span class="faint">None</span>'}</div></dd>
          <dt>Resident</dt><dd>${u.tgl(r.resident, 'resident', r.id)}<span class="mute">${r.resident ? 'Offered across projects; maintains an isolated instance per project' : 'Instantiated on demand where added'}</span></dd></dl></div>
        <div class="sec"><div class="sec-h"><h3>Instances <span class="sub">${insts.length} across ${new Set(insts.map(i => i.p.id)).size} projects</span></h3></div>
          ${insts.length ? `<div class="tbl"><div class="tr th" style="grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) 100px 120px"><span>Project</span><span>Instance</span><span>State</span><span>Sync</span></div>
          ${insts.map(({ p, n }) => `<div class="tr hov compact" data-act="open-node" data-arg="${p.id}:${n.id}:overview" style="grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) 100px 120px"><div class="row"><span class="sdot ${p.state}"><i></i></span><span class="nm truncate">${esc(p.name)}</span></div><div class="truncate"><span class="mono">${n.session ? esc(n.session.id) : 'inst-' + hash(p.id + n.id)}</span> <span class="faint">${n.ctx != null ? '· ' + n.ctx + '% ctx' : ''}</span></div>${u.st(p.state === 'live' ? n.status : 'none')}<span>${n.over.length ? `<span class="chip warn">${esc(n.over.join(', '))}</span>` : '<span class="chip ok">In sync</span>'}</span></div>`).join('')}</div>` : '<div class="empty" style="padding:24px">Not used in any project yet</div>'}</div>
      </div></div></div>`;
  }

  function viewLab() {
    if (S.lab.tab === 'experiments') {
      const x = CO.EXPERIMENT, mx = k => Math.max.apply(null, x.variants.map(v => v[k]));
      return `<div class="page"><div class="page-in">
        <div class="page-head"><div><h1>${esc(x.name)}</h1><p>${esc(x.hypothesis)}</p></div><div class="row"><span class="chip">${esc(x.task)}</span><button class="btn primary" data-act="todo" data-arg="Batch experiment runner">${I('play', 12)}Run matrix</button></div></div>
        <div class="tbl"><div class="tr th var-grid" style="padding:0 12px;min-height:30px"><span>Variant</span><span>Quality</span><span>Claims verified</span><span>Cost / run</span><span>Time</span></div>
        ${x.variants.map(v => `<div class="tr var-grid" style="min-height:78px"><div class="row" style="gap:14px">${u.tplTopo(v.layers, 96, 52)}<div class="truncate"><div class="nm truncate">${v.id} · ${esc(v.name)}</div><div class="sm row" style="gap:6px;margin-top:2px"><span class="truncate">${esc(v.desc)}</span>${v.best ? '<span class="chip ok">Best trade-off</span>' : ''}</div></div></div>
          ${[['quality', '', 100], ['verified', '%', 100], ['cost', '', mx('cost')], ['mins', '', mx('mins')]].map(([k, s, m]) => `<div><div class="num" style="font-weight:620;margin-bottom:5px">${k === 'cost' ? '$' + v[k].toFixed(1) : k === 'mins' ? v[k] + ' min' : v[k] + s}</div><div class="bar ${v.best && (k === 'quality' || k === 'verified') ? 'best' : ''}"><i style="width:${v[k] / m * 100}%"></i></div></div>`).join('')}</div>`).join('')}</div>
        <div class="handoff" style="margin-top:20px"><span class="chip accent">NEXT</span><span>Full ablation runner across topology × driver × model × reasoning tier × benchmark dataset, with statistical variance, rubric evaluator bindings, and hard budget caps.</span></div></div></div>`;
    }
    return `<div class="page"><div class="page-in">
      <div class="page-head"><div><h1>Architecture templates</h1><p>Reusable organizational blueprints. A template specifies layer structure, driver contracts and relation topology; instantiating binds slots into an isolated Planned project.</p></div><button class="btn" data-act="savetpl">${I('plus', 14)}Save project as template</button></div>
      <div class="tbl" style="border-top:1px solid var(--line);border-bottom:1px solid var(--line)">${CO.TEMPLATES.map(t => {
        const n = t.layers.reduce((a, l) => a + l.length, 0);
        return `<div class="tpl">${u.tplTopo(t.layers, 132, 64)}<div class="truncate"><div class="nm row" style="font-weight:640;font-size:14px;gap:8px"><span>${esc(t.name)}</span><span class="chip">${esc(t.tag)}</span></div><div class="mute" style="margin-top:3px;max-width:60ch">${esc(t.desc)}</div></div>
        <div style="text-align:right"><div class="num" style="font-weight:620">${n} roles</div><div class="sm faint" style="margin-top:3px">${t.layers.filter(l => l.length).length} layers · used ${t.uses}×</div></div>
        <div class="row"><button class="btn ghost" data-act="prevtpl" data-arg="${t.id}">Preview</button><button class="btn" data-act="usetpl" data-arg="${t.id}">Use template</button></div></div>`;
      }).join('')}</div></div></div>`;
  }

  function viewRuns() {
    const P = CO.project(S.route.project);
    if (!P.runs.length) return `<div class="empty" style="height:100%">${I('history', 28)}<b style="color:var(--ink-2)">No runs recorded yet</b><span>Start a run from the canvas. Every run records communication events and architecture revisions for replay.</span><button class="btn primary" data-act="go2" data-arg="canvas:${P.id}">Open canvas</button></div>`;
    const r = P.runs.find(x => x.id === S.run) || P.runs[0], cols = 'minmax(0,1.15fr) 120px 96px 70px 72px 96px';
    return `<div class="runs"><div class="rl"><div class="page-head" style="margin-bottom:18px"><div><h1>Runs</h1><p>${esc(P.brief)}</p></div></div>
      <div class="tbl"><div class="tr th" style="grid-template-columns:${cols}"><span>Run</span><span>Started</span><span>Mode</span><span>Time</span><span>Cost</span><span>Result</span></div>
      ${P.runs.map(x => `<div class="tr hov ${x.id === r.id ? 'sel' : ''}" data-act="run" data-arg="${x.id}" style="grid-template-columns:${cols};min-height:48px"><div class="truncate"><span class="nm mono">${x.id}</span> <span class="mute" style="margin-left:6px">${esc(x.note)}</span></div><span class="mute">${x.started}</span><span class="mute">${x.mode}</span><span class="num mute">${x.dur}</span><span class="num mute">${x.cost}</span><span class="chip ${x.result === 'running' ? 'ok' : x.result === 'stopped' ? 'warn' : ''}" style="width:fit-content">${x.result === 'running' ? '<span class="sd working" style="width:6px;height:6px"></span>' : ''}${x.result}</span></div>`).join('')}</div>
      <div class="handoff" style="margin-top:20px"><span class="chip accent">NEXT</span><span>Side-by-side run diff (topology revisions + cost/latency breakdown), trace export, and “fork from revision”.</span></div></div>
      <aside class="rr"><div class="row" style="justify-content:space-between"><h3 style="margin:0;font-size:15px" class="mono">${r.id}</h3><span class="chip">${r.mode}</span></div><div class="mute" style="margin:2px 0 14px">${esc(r.note)} · ${r.started}</div>
        <div class="row"><button class="btn primary" data-act="replay" data-arg="${r.id}">${I('play', 12)}Replay on canvas</button><button class="btn" data-act="todo" data-arg="Run diff comparison">Compare</button></div>
        <div class="overline" style="margin:22px 0 4px">Architecture revisions · ${r.rev}</div>
        <div class="tl">${P.revisions.map(v => `<div class="ev ${v.by.startsWith('You') ? 'you' : ''}"><div class="row" style="gap:6px"><b class="num">rev ${v.rev}</b><span class="faint">${v.at}</span><span class="chip" style="margin-left:auto">${esc(v.by)}</span></div><div class="mute" style="margin-top:2px">${esc(v.text)}</div></div>`).join('')}</div></aside></div>`;
  }

  /* ---------- interactive sheets (New Project, Role Definition, Template Preview) ---------- */
  function instantiateTemplate(tpl, name, brief, mode, preconfirm) {
    const id = 'proj-' + Math.random().toString(36).slice(2, 6);
    const nodes = [], edges = [];
    (tpl.roles || [['chief'], ['researcher', 'critic'], ['writer']]).forEach((arr, li) => {
      arr.forEach((rid, i) => {
        const uid = nodes.some(n => n.id === rid) ? rid + '-' + (i + 1) : rid;
        nodes.push(CO.N(uid, rid, { layer: li + 1, ready: true, fx: (i - (arr.length - 1) / 2) * 240, fy: li * 185 }));
      });
    });
    const byL = l => nodes.filter(n => n.layer === l);
    byL(1).forEach(a => byL(2).forEach(b => edges.push(CO.E(a.id, b.id, b.role === 'critic' || b.role === 'reviewer' ? 'comm' : 'delegate'))));
    byL(2).forEach((a, i) => { const l3 = byL(3); if (l3.length) edges.push(CO.E(a.id, l3[i % l3.length].id, 'delegate')); });
    if (!byL(2).length) byL(1).forEach(a => byL(3).forEach(b => edges.push(CO.E(a.id, b.id, 'delegate'))));
    const proj = {
      id, name: name || (tpl.name + ' Project'), state: mode === 'manual' ? 'template' : 'planned',
      mode: mode || 'template', origin: `Template · ${tpl.name}`,
      brief: brief || tpl.desc, rev: 1, preconfirm: preconfirm !== false,
      budget: { cap: 10, used: 0, unit: '$' }, updated: 'now',
      activity: [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],
      nodes: nodes.map(n => mode === 'manual' ? Object.assign(n, { slot: true }) : n),
      edges, events: [], revisions: [{ rev: 1, at: 'now', by: 'You', text: `Created from ${tpl.name}`, t: 0 }], runs: []
    };
    tpl.uses++; CO.PROJECTS.unshift(proj); return proj;
  }

  function openNewProjectSheet() {
    S.sheet = { mode: 'automatic', tpl: 't1', pre: false };
    CO.openSheet(`<div class="sheet"><div class="sheet-h"><h3>New project architecture</h3><button class="ib sm" data-act="closesheet">${I('x', 14)}</button></div>
      <div class="sheet-b">
        <div class="field"><label>Project name</label><input class="inp" id="npName" placeholder="e.g. Helios Market Entry" value="Helios Strategy"></div>
        <div class="field"><label>Goal / brief</label><textarea class="inp" id="npBrief" rows="2">Evaluate European grid-storage partners and draft a technical due-diligence memo</textarea></div>
        <div class="field"><label>Run mode</label><div class="mode-cards" id="npModes">
          ${[['automatic', 'bolt', 'Automatic', 'Orchestrator generates & adapts roles from brief'], ['template', 'template', 'Template', 'Instantiate slots from a saved blueprint'], ['manual', 'user', 'Manual', 'Assemble every role and relation yourself']].map(([k, ic, t, d]) => `<button type="button" class="mcard" data-act="npmode" data-arg="${k}" aria-checked="${k === 'automatic'}"><b>${I(ic, 13)}${t}</b><span>${d}</span></button>`).join('')}
        </div></div>
        <div class="field" id="npTplRow"><label>Starting blueprint</label><select class="sel" id="npTpl">${CO.TEMPLATES.map(t => `<option value="${t.id}">${esc(t.name)} (${t.layers.reduce((a, l) => a + l.length, 0)} roles · ${t.tag})</option>`).join('')}</select></div>
        <div class="row" style="justify-content:space-between;padding-top:2px"><div><div style="font-weight:580;font-size:12.5px">Pre-confirm architecture</div><div class="faint" style="font-size:11.5px">Pause for human sign-off before the first run executes</div></div>${u.tgl(false, 'nppre')}</div>
      </div>
      <div class="sheet-f"><button class="btn ghost" data-act="closesheet">Cancel</button><button class="btn primary" data-act="npcreate">Create & open canvas</button></div></div>`);
  }

  function openRoleSheet(arg) {
    const isNew = arg === 'new', r = isNew ? { id: '', name: '', title: '', layer: 2, driver: 'api', app: 'Claude Code', model: 'sonnet', tier: 2, tools: ['search'], resident: false, mission: '' } : CO.role(arg);
    S.sheet = { roleId: isNew ? null : r.id, layer: r.layer, driver: r.driver, resident: r.resident };
    CO.openSheet(`<div class="sheet"><div class="sheet-h"><h3>${isNew ? 'New library role' : `Edit ${esc(r.name)} · v${r.ver}`}</h3><button class="ib sm" data-act="closesheet">${I('x', 14)}</button></div>
      <div class="sheet-b">
        <div style="display:grid;grid-template-columns:1fr 1.2fr;gap:10px">
          <div class="field"><label>Role name</label><input class="inp" id="rsName" value="${esc(r.name)}" placeholder="e.g. Security Auditor"></div>
          <div class="field"><label>Short responsibility</label><input class="inp" id="rsTitle" value="${esc(r.title)}" placeholder="e.g. Audits permissions & secrets"></div>
        </div>
        <div class="field"><label>Mission & operating instructions</label><textarea class="inp" id="rsMission" rows="3" placeholder="Define how this role frames work and collaborates…">${esc(r.mission)}</textarea></div>
        <div style="display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:end">
          <div class="field"><label>Default layer</label>${u.seg('rsLayer', [{ v: 1, label: 'L1' }, { v: 2, label: 'L2' }, { v: 3, label: 'L3' }], r.layer, 'xs')}</div>
          <div class="field"><label>Default driver <span class="faint">· independent of layer</span></label>${u.seg('rsDriver', ['native', 'programmable', 'api'].map(d => ({ v: d, label: CO.DRIVERS[d].label, icon: CO.DRIVERS[d].icon })), r.driver, 'full xs')}</div>
        </div>
        <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:10px">
          <div class="field"><label>Default model</label><select class="sel" id="rsModel">${CO.MODELS.map(m => `<option value="${m.id}" ${m.id === r.model ? 'selected' : ''}>${m.name} (${m.provider})</option>`).join('')}</select></div>
          <div class="field"><label>Reasoning tier</label><select class="sel" id="rsTier">${CO.TIERS.map((t, i) => `<option value="${i}" ${i === r.tier ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        </div>
        <div class="row" style="justify-content:space-between;padding-top:2px"><div><div style="font-weight:580;font-size:12.5px">Resident role</div><div class="faint" style="font-size:11.5px">Available across projects with isolated per-project state</div></div>${u.tgl(r.resident, 'rsres')}</div>
      </div>
      <div class="sheet-f"><button class="btn ghost" data-act="closesheet">Cancel</button><button class="btn primary" data-act="rssave">${isNew ? 'Add to library' : `Save as v${r.ver + 1}`}</button></div></div>`);
  }

  function openTplPreview(tid) {
    const t = CO.TEMPLATES.find(x => x.id === tid); if (!t) return;
    CO.openSheet(`<div class="sheet"><div class="sheet-h"><h3>${esc(t.name)} <span class="chip" style="margin-left:6px">${esc(t.tag)}</span></h3><button class="ib sm" data-act="closesheet">${I('x', 14)}</button></div>
      <div class="sheet-b">
        <div class="row" style="gap:16px">${u.tplTopo(t.layers, 156, 80)}<p style="margin:0;color:var(--ink-2);line-height:1.5">${esc(t.desc)}</p></div>
        <div style="display:flex;flex-direction:column;gap:8px">${[1, 2, 3].map(l => {
          const rs = (t.roles || [])[l - 1] || [];
          return `<div style="padding:8px 10px;border-radius:var(--r-md);background:var(--surface-2)"><div class="overline" style="margin-bottom:6px">${CO.LAYERS[l].short} · ${CO.LAYERS[l].label}</div>
            <div class="tchips">${rs.length ? rs.map(rid => { const r = CO.role(rid); return `<span class="tool-chip" style="background:var(--surface)">${u.drvIc(r.driver, 15)}${esc(r.name)}</span>`; }).join('') : '<span class="faint" style="font-size:11.5px">No slots in this layer</span>'}</div></div>`;
        }).join('')}</div>
      </div>
      <div class="sheet-f"><button class="btn ghost" data-act="closesheet">Close</button><button class="btn primary" data-act="usetpl" data-arg="${t.id}">Instantiate project</button></div></div>`);
  }

  /* ---------- actions ---------- */
  Object.assign(CO.ACT, {
    go: a => CO.go(a),
    go2: a => { const [v, p] = a.split(':'); CO.go(v, p); },
    project: a => { const v = S.route.view; CO.go(v === 'runs' ? 'runs' : 'canvas', a); },
    'project-open': a => CO.go('canvas', a),
    projpop: (_, el) => CO.openPop(el, `<div class="pr overline">Switch project</div>${CO.PROJECTS.map(p => `<button class="it" aria-checked="${p.id === S.route.project}" data-act="go2" data-arg="${S.route.view === 'runs' ? 'runs' : 'canvas'}:${p.id}"><span class="sdot ${p.state}" style="margin-top:2px"><i></i></span><div class="grow"><b>${esc(p.name)}</b><span>${p.nodes.filter(n => !n.sub).length} roles · ${p.mode}</span></div>${u.state(p.state)}</button>`).join('')}<hr><button class="it" data-act="newproj">${I('plus', 14)}<div><b>New project…</b><span>Automatic, Template or Manual</span></div></button>`, { width: 310, align: 'left' }),
    side: () => { S.side = S.side === 'open' ? 'closed' : 'open'; $('#app').dataset.side = S.side; const b = $('#sideBtn'); if (b) b.style.display = S.side === 'open' ? 'none' : ''; setTimeout(() => window.dispatchEvent(new Event('resize')), 400); },
    theme: () => { const d = document.documentElement, n = d.dataset.theme === 'dark' ? 'light' : 'dark'; d.dataset.theme = n; try { localStorage.setItem('as-theme', n); } catch (e) { } const b = $('#themeBtn'); if (b) b.innerHTML = I(n === 'dark' ? 'sun' : 'moon', 15); },
    detach: () => { S.window = S.window === 'standalone' ? 'embedded' : 'standalone'; $('#app').dataset.window = S.window; renderSide(); renderToolbar(); u.thumbs($('#toolbar')); u.toast(S.window === 'standalone' ? 'Standalone Architecture Studio window' : 'Docked into Character OS shell', 'ext'); setTimeout(() => window.dispatchEvent(new Event('resize')), 400); },
    module: a => u.toast(a === 'Architecture' ? 'Architecture Studio is active' : `${a} is a peer module outside this template`, 'arch'),
    newproj: () => openNewProjectSheet(),
    closesheet: () => CO.closeSheet(),
    npmode: (a, el) => { S.sheet.mode = a; $$('#npModes .mcard').forEach(b => b.setAttribute('aria-checked', String(b === el))); const pre = $('[data-act="nppre"]'); if (pre) { S.sheet.pre = a !== 'automatic'; pre.setAttribute('aria-checked', String(S.sheet.pre)); } },
    nppre: (_, el) => { S.sheet.pre = !S.sheet.pre; el.setAttribute('aria-checked', String(S.sheet.pre)); },
    npcreate: () => {
      const name = ($('#npName').value || '').trim() || 'Untitled Project', brief = ($('#npBrief').value || '').trim();
      const tpl = CO.TEMPLATES.find(t => t.id === $('#npTpl').value) || CO.TEMPLATES[0];
      const p = instantiateTemplate(tpl, name, brief, S.sheet.mode, S.sheet.pre);
      if (S.sheet.mode === 'automatic') p.origin = 'Auto-generated from brief';
      CO.closeSheet(); S.canvas.sel = p.nodes[0] ? { type: 'node', id: p.nodes[0].id } : null;
      CO.go('canvas', p.id); u.toast(`Created “${p.name}” (${p.state})`, 'check');
    },
    rolesheet: a => openRoleSheet(a),
    rsres: (_, el) => { S.sheet.resident = !S.sheet.resident; el.setAttribute('aria-checked', String(S.sheet.resident)); },
    rssave: () => {
      const name = ($('#rsName').value || '').trim(); if (!name) { $('#rsName').focus(); return; }
      const title = ($('#rsTitle').value || '').trim() || 'Custom role', mission = ($('#rsMission').value || '').trim() || title;
      const model = $('#rsModel').value, tier = +$('#rsTier').value;
      if (S.sheet.roleId) {
        const r = CO.role(S.sheet.roleId);
        Object.assign(r, { name, title, mission, layer: S.sheet.layer, driver: S.sheet.driver, app: S.sheet.driver === 'native' ? (r.app || 'Claude Code') : undefined, model, tier, resident: S.sheet.resident, ver: r.ver + 1 });
        CO.closeSheet(); reRender(); u.toast(`Saved ${r.name} · v${r.ver}`, 'check');
      } else {
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 4);
        CO.ROLES.push({ id, name, title, mission, layer: S.sheet.layer, driver: S.sheet.driver, app: S.sheet.driver === 'native' ? 'Claude Code' : undefined, model, tier, tools: ['search', 'fs'], resident: S.sheet.resident, ver: 1 });
        S.lib.role = id; CO.closeSheet(); reRender(); u.toast(`Added “${name}” to Role Library`, 'plus');
      }
    },
    prevtpl: a => openTplPreview(a),
    usetpl: a => {
      const t = CO.TEMPLATES.find(x => x.id === a) || CO.TEMPLATES.find(x => x.name === a) || CO.TEMPLATES[0];
      const p = instantiateTemplate(t, `${t.name} · Copy`, t.desc, 'template', true);
      CO.closeSheet(); S.canvas.sel = p.nodes[0] ? { type: 'node', id: p.nodes[0].id } : null;
      CO.go('canvas', p.id); u.toast(`Instantiated “${t.name}” in Planned state`, 'template');
    },
    savetpl: () => {
      const P = CO.project(S.route.project);
      const layers = [1, 2, 3].map(l => P.nodes.filter(n => !n.sub && n.layer === l).map(n => n.driver));
      const roles = [1, 2, 3].map(l => P.nodes.filter(n => !n.sub && n.layer === l && n.role).map(n => n.role));
      CO.TEMPLATES.unshift({ id: 't' + (CO.TEMPLATES.length + 1), name: P.name + ' Blueprint', desc: P.brief, layers, roles, uses: 1, tag: 'Saved' });
      reRender(); u.toast(`Saved “${P.name} Blueprint” to Templates`, 'check');
    },
    todo: a => u.toast(`${a} — reserved for runtime integration`, 'bolt'),
    role: a => { S.lib.role = a; reRender(); },
    resident: a => { const r = CO.role(a); r.resident = !r.resident; reRender(); },
    run: a => { S.run = a; reRender(); },
    replay: () => { S.canvas.replay = { t: 1075, playing: false, speed: 30 }; S.canvas.dock = true; S.canvas.dockTab = 'replay'; S.canvas.archState = 'live'; CO.go('canvas', S.route.project); },
    'open-node': a => { const [p, n, tab] = a.split(':'); S.canvas.sel = { type: 'node', id: n }; S.canvas.inspTab = tab || 'overview'; S.canvas.insp = true; S.canvas.replay = null; CO.go('canvas', p); },
    seg: (_, el) => {
      const k = el.dataset.k, v = el.dataset.v, seg = el.closest('.seg');
      $$('button', seg).forEach(b => b.setAttribute('aria-pressed', String(b === el))); u.thumbs(seg.parentNode);
      const val = /^\d+$/.test(v) ? +v : v, run = () => { (CO.SET[k] || (() => { }))(val); };
      if (seg.dataset.defer) setTimeout(run, 180); else run();
    }
  });
  Object.assign(CO.SET, {
    libTab: v => { S.lib.tab = v; renderToolbar(); u.thumbs($('#toolbar')); reRender(); },
    labTab: v => { S.lab.tab = v; reRender(); },
    libLayer: v => { S.lib.layer = v; reRender(); },
    rsLayer: v => { if (S.sheet) S.sheet.layer = v; },
    rsDriver: v => { if (S.sheet) S.sheet.driver = v; }
  });

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const f = CO.ACT[el.dataset.act]; if (f) { e.stopPropagation(); f(el.dataset.arg, el, e); }
  });
  document.addEventListener('input', e => {
    if (e.target.dataset.input === 'libq') { S.lib.q = e.target.value; const pos = e.target.selectionStart; reRender(); const i = $('#roleQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { CO.closePop(); CO.closeSheet(); } });
  window.addEventListener('hashchange', route);
  window.addEventListener('resize', () => u.thumbs());

  CO.boot = () => {
    const q = new URLSearchParams(location.search); let th = q.get('theme');
    try { th = th || localStorage.getItem('as-theme'); } catch (e) { }
    document.documentElement.dataset.theme = th || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    if (q.get('window') === 'standalone') S.window = 'standalone';
    if (q.get('side')) S.side = q.get('side');
    if (q.get('tab')) { S.lib.tab = q.get('tab'); S.lab.tab = q.get('tab'); S.canvas.inspTab = q.get('tab'); }
    if (q.get('layout')) S.canvas.layout = q.get('layout');
    if (q.get('flyout') === '1') S.canvas.flyout = true;
    $('#app').dataset.side = S.side; $('#app').dataset.window = S.window;
    renderRail(); route();
    (q.get('do') || '').split('|').filter(Boolean).forEach((cmd, i) => setTimeout(() => {
      const [k, ...r] = cmd.split(':'), sel = r.join(':'), el = $(sel);
      if (k === 'click' && el) el.click();
    }, 260 * (i + 1)));
  };
})(window.CO);
