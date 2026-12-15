/* Architecture Studio — canvas engine, inspector, dock (comms + replay), role flyout, connect mode, NL ask bar.
   Positions animate smoothly via keyed DOM nodes + SVG Bezier paths. */
(function (CO) {
  const { $, $$, esc, av, drvIc, drvTag, st, seg, thumbs, toast, cov, short } = CO.u;
  const S = CO.S, CV = S.canvas, C = CO.Canvas = {};
  const NW = 212, NH = 80, SW = 148, SH = 32, GAPX = 234;
  const ROW = { 1: 0, 2: 188, 3: 376 }, BAND = { 1: [-52, 134], 2: [134, 320], 3: [320, 544] };
  const KIND = { delegate: 'Delegation', comm: 'Channel', own: 'Subagent' };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ease = t => 1 - Math.pow(1 - t, 3);
  const fmt = t => `${String(t / 60 | 0).padStart(2, '0')}:${String(Math.round(t % 60)).padStart(2, '0')}`;

  let P, host, ctxEl, cvEl, worldEl, nodesEl, edgesEl, labelsEl, miniEl, flyEl, dockEl, inspEl, studio, askEl, legEl;
  let cam = { x: 0, y: 0, s: 1 }, pos = {}, nel = {}, eel = {}, drag = null, hover = null, hoverEdge = null, msgEdge = null, flashId = null, flashT = 0;
  let miniPin = false, autofit = true, tw = 0, camTw = 0, rpRaf = 0, lastWarn = 0, keyH = null, ro = null;

  /* ---------- helpers ---------- */
  const node = id => P && P.nodes.find(n => n.id === id);
  const isLive = () => P.state === 'live';
  const vis = n => !(CV.replay && n.since && n.since > CV.replay.t);
  const lastT = () => P.events.length ? P.events[P.events.length - 1][0] : 0;
  const evObj = a => ({ t: a[0], from: a[1], to: a[2], kind: a[3], text: a[4] });
  const nameOf = id => id === 'you' ? 'You' : (node(id) || {}).name || id;
  const edgeBetween = (a, b) => P.edges.find(e => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  const ctl = (n, k) => CO.CONTROL.find(c => c.k === k)[n.driver];
  const perm = n => n.perm || (n.perm = { fs: n.tools.includes('fs') ? 'ask' : 'deny', shell: n.tools.includes('shell') ? 'ask' : 'deny', net: n.tools.includes('browser') || n.tools.includes('search') ? 'allow' : 'deny', spend: 'ask' });
  const tierOn = n => [0, 1, 2, 3].map(i => `<i class="${i <= n.tier ? 'on' : ''}"></i>`).join('');

  function replayStatus(n) {
    const T = CV.replay.t; let s = 'idle', any = false;
    P.events.map(evObj).filter(e => e.t <= T && (e.from === n.id || e.to === n.id)).forEach(e => {
      any = true;
      if (e.to === n.id && (e.kind === 'delegate' || e.kind === 'guide' || e.kind === 'query' || e.kind === 'spawn')) s = 'working';
      else if (e.from === n.id && e.kind === 'report') s = 'idle';
      else if (e.from === n.id && e.kind === 'alert') s = 'attention';
      else if (e.from === n.id && e.kind === 'delegate') s = 'working';
    });
    if (n.sub) { const par = node(n.sub); return par ? replayStatus(par) : s; }
    return any ? s : 'idle';
  }
  const vstatus = n => CV.archState === 'template' ? 'none' : CV.replay ? replayStatus(n) : (CV.archState === 'live' && isLive()) ? n.status : 'none';

  /* ---------- layout ---------- */
  function targets(layout) {
    const t = {}, real = P.nodes.filter(n => !n.sub && vis(n));
    if (layout === 'free') real.forEach(n => t[n.id] = { x: n.fx, y: n.fy });
    else [1, 2, 3].forEach(l => { const a = real.filter(n => n.layer === l); a.forEach((n, i) => t[n.id] = { x: (i - (a.length - 1) / 2) * GAPX - NW / 2, y: ROW[l] }); });
    P.nodes.filter(n => n.sub && vis(n)).forEach(n => {
      if (layout === 'free') { t[n.id] = { x: n.fx, y: n.fy }; return; }
      const par = t[n.sub], sibs = P.nodes.filter(x => x.sub === n.sub), i = sibs.indexOf(n); if (!par) return;
      t[n.id] = { x: par.x + NW / 2 + (i - (sibs.length - 1) / 2) * (SW + 10) - SW / 2, y: par.y + NH + 42 };
    });
    return t;
  }
  function seedFree() { const t = targets('layers'); P.nodes.forEach(n => { if (n.fx == null && t[n.id]) { n.fx = t[n.id].x; n.fy = t[n.id].y; } }); }
  function setPos(t, animate, dur) {
    Object.keys(t).forEach(id => { const n = node(id); if (!pos[id]) pos[id] = { x: t[id].x, y: t[id].y, w: n.sub ? SW : NW, h: n.sub ? SH : NH }; });
    if (!animate) { Object.keys(t).forEach(id => { pos[id].x = t[id].x; pos[id].y = t[id].y; }); applyPos(); drawEdges(); drawMini(); return; }
    const from = {}; Object.keys(t).forEach(id => from[id] = { x: pos[id].x, y: pos[id].y }); const t0 = performance.now(); dur = dur || 460; cancelAnimationFrame(tw);
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), e = ease(k);
      Object.keys(t).forEach(id => { pos[id].x = lerp(from[id].x, t[id].x, e); pos[id].y = lerp(from[id].y, t[id].y, e); });
      applyPos(); drawEdges(); if (k < 1) tw = requestAnimationFrame(step); else drawMini();
    };
    tw = requestAnimationFrame(step);
  }
  function relayout(animate) { setPos(targets(CV.layout), animate !== false); }
  function applyPos() { Object.keys(nel).forEach(id => { const p = pos[id]; if (p) nel[id].style.transform = `translate(${p.x}px,${p.y}px)`; }); }

  /* ---------- camera ---------- */
  const cvRect = () => cvEl.getBoundingClientRect();
  function applyCam() {
    if (!cvEl) return;
    worldEl.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`;
    const g = 24 * cam.s; cvEl.querySelector('.cv-grid').style.cssText = `background-size:${g}px ${g}px;background-position:${cam.x}px ${cam.y}px;opacity:${clamp(cam.s * 1.5, .25, 1)}`;
    cvEl.dataset.lod = cam.s < .5 ? '1' : '0';
    $$('.lane-label', labelsEl).forEach(l => l.style.top = (cam.y + BAND[l.dataset.l][0] * cam.s + 8) + 'px');
    const z = $('#zlabel'); if (z) z.textContent = Math.round(cam.s * 100) + '%';
    drawMini();
  }
  function bbox(fromTargets) {
    const src = fromTargets ? targets(CV.layout) : pos;
    const ids = Object.keys(src).filter(id => { const n = node(id); return n && vis(n); });
    if (!ids.length) return { x: 0, y: 0, w: 1, h: 1 };
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    ids.forEach(id => { const n = node(id), p = src[id], w = n.sub ? SW : NW, h = n.sub ? SH : NH; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + w); y1 = Math.max(y1, p.y + h); });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function fitTarget(fromTargets) {
    const r = cvRect(), b = bbox(fromTargets !== false);
    const padL = CV.flyout ? 306 : 42, padR = 42, padT = 60, padB = 66;
    const availW = Math.max(160, r.width - padL - padR), availH = Math.max(140, r.height - padT - padB);
    const s = clamp(Math.min(availW / b.w, availH / b.h, 1), .32, 1);
    return { s, x: padL + (availW - b.w * s) / 2 - b.x * s, y: padT + (availH - b.h * s) / 2 - b.y * s };
  }
  function camTo(t, animate) {
    cancelAnimationFrame(camTw);
    if (!animate) { cam = { x: t.x, y: t.y, s: t.s }; applyCam(); return; }
    const f = { ...cam }, t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / 420), e = ease(k); cam = { x: lerp(f.x, t.x, e), y: lerp(f.y, t.y, e), s: lerp(f.s, t.s, e) }; applyCam(); if (k < 1) camTw = requestAnimationFrame(step); };
    camTw = requestAnimationFrame(step);
  }
  const fit = animate => { autofit = true; camTo(fitTarget(true), animate !== false); };
  function zoomAt(cx, cy, f) { const s = clamp(cam.s * f, .28, 1.8), k = s / cam.s; cam = { s, x: cx - (cx - cam.x) * k, y: cy - (cy - cam.y) * k }; applyCam(); }
  function zoomBtn(f) { autofit = false; const r = cvRect(); cancelAnimationFrame(camTw); zoomAt(r.width / 2, r.height / 2, f); }

  /* ---------- edges ---------- */
  function anchor(p, side) { return side === 't' ? [p.x + p.w / 2, p.y] : side === 'b' ? [p.x + p.w / 2, p.y + p.h] : side === 'l' ? [p.x, p.y + p.h / 2] : [p.x + p.w, p.y + p.h / 2]; }
  function route(e) {
    const a = pos[e.a], b = pos[e.b]; if (!a || !b) return null;
    const dx = (b.x + b.w / 2) - (a.x + a.w / 2), dy = (b.y + b.h / 2) - (a.y + a.h / 2);
    let sa, sb;
    if (Math.abs(dy) > a.h * .95 && Math.abs(dy) > Math.abs(dx) * .34) { sa = dy > 0 ? 'b' : 't'; sb = dy > 0 ? 't' : 'b'; }
    else { sa = dx > 0 ? 'r' : 'l'; sb = dx > 0 ? 'l' : 'r'; }
    let [x1, y1] = anchor(a, sa), [x2, y2] = anchor(b, sb), d, mid;
    if (sa === 'r' || sa === 'l') {
      const lo = Math.min(x1, x2), hi = Math.max(x1, x2), ym = (y1 + y2) / 2;
      const blocked = P.nodes.some(o => o.id !== e.a && o.id !== e.b && pos[o.id] && !o.sub && nel[o.id] && !nel[o.id].hidden && pos[o.id].x < hi && pos[o.id].x + pos[o.id].w > lo && pos[o.id].y - 6 < ym && pos[o.id].y + pos[o.id].h + 6 > ym);
      if (blocked) { [x1, y1] = anchor(a, 't'); [x2, y2] = anchor(b, 't'); const h = 58 + Math.abs(x2 - x1) * .05; d = `M${x1},${y1} C${x1},${y1 - h} ${x2},${y2 - h} ${x2},${y2}`; mid = [(x1 + x2) / 2, Math.min(y1, y2) - h * .75]; }
      else { const k = Math.max(34, Math.abs(x2 - x1) * .44) * (x2 > x1 ? 1 : -1); d = `M${x1},${y1} C${x1 + k},${y1} ${x2 - k},${y2} ${x2},${y2}`; mid = [(x1 + x2) / 2, (y1 + y2) / 2]; }
    } else {
      const k = Math.max(36, Math.abs(y2 - y1) * .48) * (y2 > y1 ? 1 : -1);
      d = `M${x1},${y1} C${x1},${y1 + k} ${x2},${y2 - k} ${x2},${y2}`; mid = [(x1 + x2) / 2, (y1 + y2) / 2];
    }
    return { d, mid };
  }
  const MK = { delegate: { end: 'mk-d' }, comm: { start: 'mk-c', end: 'mk-c' }, own: { start: 'mk-o' } };
  function buildEdges() {
    $$('.eg', edgesEl).forEach(g => g.remove()); eel = {};
    P.edges.forEach(e => {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('class', 'eg'); g.dataset.eid = e.id;
      g.innerHTML = `<path class="edge-hit" data-eid="${e.id}"/><path class="edge ${e.kind}${e.ghost ? ' ghost' : ''}"/><path class="edge-flow"/>`;
      edgesEl.appendChild(g); eel[e.id] = { g, hit: g.children[0], p: g.children[1], f: g.children[2], e };
    });
    drawEdges(); applyFocus();
  }
  function setMarkers(o, hl) { const m = MK[o.e.kind], sfx = hl ? '-h' : ''; if (m.start) o.p.setAttribute('marker-start', `url(#${m.start}${sfx})`); if (m.end) o.p.setAttribute('marker-end', `url(#${m.end}${sfx})`); }
  function drawEdges() {
    P.edges.forEach(e => {
      const o = eel[e.id]; if (!o || !nel[e.a] || !nel[e.b]) return;
      const r = route(e), hidden = !r || nel[e.a].hidden || nel[e.b].hidden || CV.rel[e.kind] === false;
      o.g.style.display = hidden ? 'none' : ''; if (hidden) return;
      o.hit.setAttribute('d', r.d); o.p.setAttribute('d', r.d); o.f.setAttribute('d', r.d); o.mid = r.mid;
    });
  }
  function activeEdges() {
    const out = new Set(); if (CV.archState !== 'live' || !isLive()) return out;
    if (CV.replay) { const T = CV.replay.t; P.events.map(evObj).filter(e => e.t <= T && e.t > T - 70).forEach(e => { const ed = edgeBetween(e.from, e.to); if (ed) out.add(ed.id); }); return out; }
    const N = lastT(); P.events.map(evObj).filter(e => e.t > N - 300).forEach(e => { const ed = edgeBetween(e.from, e.to); if (ed) out.add(ed.id); });
    P.edges.forEach(e => { if (e.kind === 'delegate') { const a = node(e.a), b = node(e.b); if (a && b && a.status === 'working' && b.status === 'working') out.add(e.id); } });
    return out;
  }

  /* Two-tier focus: transient pointer hover spotlights strongly (.dim); persistent selection keeps whole graph crisp (.soft-dim). */
  function applyFocus() {
    if (!cvEl) return;
    const isTransient = !!(hover || hoverEdge || msgEdge || flashId);
    const f = hover || (CV.sel && CV.sel.type === 'node' ? CV.sel.id : null);
    const se = hoverEdge || msgEdge || flashId || (CV.sel && CV.sel.type === 'edge' ? CV.sel.id : null);
    const act = activeEdges();
    const lastEv = CV.replay ? P.events.map(evObj).filter(e => e.t <= CV.replay.t).pop() : null, le = lastEv ? edgeBetween(lastEv.from, lastEv.to) : null;
    const rel = new Set();
    if (hover) { rel.add(hover); P.edges.forEach(e => { if (e.a === hover) rel.add(e.b); if (e.b === hover) rel.add(e.a); }); }
    else if (se) { const e = P.edges.find(x => x.id === se); if (e) { rel.add(e.a); rel.add(e.b); } }
    else if (f) { rel.add(f); P.edges.forEach(e => { if (e.a === f) rel.add(e.b); if (e.b === f) rel.add(e.a); }); }
    const hasFocus = !!(f || se);

    Object.keys(nel).forEach(id => {
      const out = hasFocus && !rel.has(id);
      nel[id].classList.toggle('dim', out && isTransient);
      nel[id].classList.toggle('soft-dim', out && !isTransient);
      nel[id].classList.toggle('selected', !!CV.sel && CV.sel.type === 'node' && CV.sel.id === id);
      nel[id].classList.toggle('connect-src', !!(CV.connect && CV.connect.from === id));
    });
    P.edges.forEach(e => {
      const o = eel[e.id]; if (!o) return;
      const hl = (hover ? (e.a === hover || e.b === hover) : se ? se === e.id : f ? (e.a === f || e.b === f) : false) || e.ghost || (le && le.id === e.id && !hasFocus);
      const out = hasFocus && !hl;
      o.p.classList.toggle('hl', !!hl);
      o.p.classList.toggle('dim', out && isTransient);
      o.p.classList.toggle('soft-dim', out && !isTransient);
      o.f.classList.toggle('dim', (out && isTransient) || !act.has(e.id));
      o.f.style.display = act.has(e.id) ? '' : 'none';
      setMarkers(o, !!hl);
    });
  }
  function showEdgeLabel(id) {
    const lb = $('#edgeLabel'), o = eel[id]; if (!o || !o.mid) { lb.classList.remove('on'); return; }
    const e = o.e, a = nameOf(e.a), b = nameOf(e.b);
    lb.innerHTML = `<span>${I(e.kind === 'delegate' ? 'arrow' : e.kind === 'comm' ? 'msg' : 'branch', 12)}${e.kind === 'delegate' ? `${esc(a)} delegates to ${esc(b)}` : e.kind === 'comm' ? `Channel · ${esc(a)} ⇄ ${esc(b)}` : `${esc(a)} owns ${esc(b)}`}</span>`;
    lb.style.left = o.mid[0] + 'px'; lb.style.top = o.mid[1] + 'px'; lb.style.transform = `translate(-50%,-50%) scale(${1 / cam.s})`; lb.classList.add('on');
  }
  const hideEdgeLabel = () => { const lb = $('#edgeLabel'); if (lb) lb.classList.remove('on'); };

  /* ---------- nodes ---------- */
  function nodeInner(n) {
    const status = vstatus(n), A = CV.archState, sub = !!n.sub;
    const dot = A === 'planned' ? (n.slot ? '' : n.ready === false ? `<span class="sd attention"></span>` : `<span class="rdy" title="Ready">${I('check', 10)}</span>`) : A === 'template' ? '' : `<span class="sd ${status}" title="${CO.u.stLabel[status]}"></span>`;
    if (sub) return ['', `<div class="n-top">${drvIc(n.driver, 17)}<div class="tx"><div class="n-name truncate">${esc(n.name)}</div></div>${dot}</div>${status === 'working' && A === 'live' ? '<span class="n-prog"></span>' : ''}`];
    let flag = '';
    if (n._patch) flag = `<span class="n-flag accent">→ ${esc(n._patch)}</span>`;
    else if (A === 'planned' && n.ready === false) flag = `<span class="n-flag">${I('alert', 10)}Not ready</span>`;
    else if (A === 'planned' && n.slot) flag = `<span class="n-flag quiet">Unbound</span>`;
    else if (status === 'attention' && A === 'live') flag = `<span class="n-flag">${I('bell', 10)}Needs you</span>`;
    else if (status === 'error') flag = `<span class="n-flag danger">Error</span>`;
    const m = CO.model(n.model), tip = `${CO.DRIVERS[n.driver].long}${n.app ? ' · ' + n.app : ''}`;
    const appBadge = n.driver === 'native' && n.app ? `<span class="app-tag truncate" title="Native host: ${esc(n.app)}">${esc(n.app.replace(' CLI', ''))}</span>` : '';
    const foot = A === 'template'
      ? `<span class="drv-ic ${n.driver}" title="${tip}" style="width:17px;height:17px">${I(CO.DRIVERS[n.driver].icon, 11)}</span><span class="mdl truncate faint">Slot · ${CO.DRIVERS[n.driver].label}</span><span class="lay">${CO.LAYERS[n.layer].short}</span>`
      : `<span title="${tip}">${drvIc(n.driver, 17)}</span><span class="mdl truncate">${esc(m.short)}</span>${appBadge}<span class="tier" title="${CO.TIERS[n.tier]} reasoning">${tierOn(n)}</span><span class="tools" title="${n.tools.length} tools bound">${I('tools', 11)}${n.tools.length}</span>`;
    return [flag, `<div class="n-top">${av(n.name)}<div class="tx"><div class="n-name"><span class="truncate">${esc(n.name)}</span>${n.resident ? `<span title="Resident role">${I('pin', 10)}</span>` : ''}</div><div class="n-sub truncate"><span class="ltag">${CO.LAYERS[n.layer].short}</span>${esc(n.title)}</div></div>${dot}</div><div class="n-foot">${foot}</div>${status === 'working' && A === 'live' ? '<span class="n-prog"></span>' : ''}`];
  }
  function renderNode(n, force) {
    const el = nel[n.id]; if (!el) return;
    const status = vstatus(n), key = [status, CV.archState, n.model, n.tier, n.tools.length, n.driver, n.app, n.layer, n.name, n.ready, n.slot, n.ghost, n._patch, n.resident].join('|');
    el.hidden = !vis(n); el.style.display = el.hidden ? 'none' : '';
    el.classList.toggle('ghost', !!n.ghost);
    el.classList.toggle('patch', !!n._patch);
    el.classList.toggle('slot', CV.archState === 'template' || !!n.slot);
    el.classList.toggle('attention', status === 'attention' && CV.archState === 'live');
    el.classList.toggle('error', status === 'error');
    if (el._key === key && !force) return; el._key = key;
    const [fl, body] = nodeInner(n); el.innerHTML = fl + `<div class="nb">${body}</div>`;
  }
  function buildNodes() { nodesEl.innerHTML = ''; nel = {}; P.nodes.forEach(n => addNodeEl(n)); }
  function addNodeEl(n, popIn) {
    const el = document.createElement('div'); el.className = 'node' + (n.sub ? ' sub' : '') + (popIn ? ' pop-in' : ''); el.dataset.id = n.id;
    nodesEl.appendChild(el); nel[n.id] = el; renderNode(n, true);
    const p = pos[n.id]; if (p) el.style.transform = `translate(${p.x}px,${p.y}px)`;
  }
  const renderAllNodes = force => P.nodes.forEach(n => renderNode(n, force));

  /* ---------- minimap ---------- */
  function drawMini() {
    if (!miniEl) return; const ids = Object.keys(pos).filter(id => nel[id] && !nel[id].hidden); if (!ids.length) return;
    const W = 160, H = 98, b = bbox(false), pad = 54, bw = b.w + pad * 2, bh = b.h + pad * 2, k = Math.min(W / bw, H / bh), ox = (W - bw * k) / 2 - (b.x - pad) * k, oy = (H - bh * k) / 2 - (b.y - pad) * k;
    miniEl._k = { k, ox, oy };
    let h = ids.map(id => { const p = pos[id], n = node(id); return `<i class="${n.driver}" style="left:${p.x * k + ox}px;top:${p.y * k + oy}px;width:${Math.max(3, p.w * k)}px;height:${Math.max(2, p.h * k)}px"></i>`; }).join('');
    const r = cvRect(), vx = -cam.x / cam.s, vy = -cam.y / cam.s, vw = r.width / cam.s, vh = r.height / cam.s;
    const inside = vx <= b.x + 8 && vy <= b.y + 8 && vx + vw >= b.x + b.w - 8 && vy + vh >= b.y + b.h - 8;
    miniEl.classList.toggle('off', inside && !miniPin);
    h += `<div class="vp" style="left:${vx * k + ox}px;top:${vy * k + oy}px;width:${vw * k}px;height:${vh * k}px"></div>`;
    miniEl.innerHTML = h;
  }

  /* ---------- selection & connect mode ---------- */
  function setConnect(state) {
    CV.connect = state;
    if (cvEl) cvEl.classList.toggle('connecting', !!state);
    const b = $('#connBtn'); if (b) b.classList.toggle('on', !!state);
    applyFocus(); renderBanner();
  }
  function handleConnectClick(nid) {
    const n = node(nid); if (!n || n.sub) { toast('Subagents are owned privately and cannot be linked directly', 'lock'); return; }
    if (!CV.connect.from) { CV.connect.from = nid; applyFocus(); renderBanner(); return; }
    if (CV.connect.from === nid) { CV.connect.from = null; applyFocus(); renderBanner(); return; }
    const a = node(CV.connect.from), b = n, existing = edgeBetween(a.id, b.id);
    if (existing) { setConnect(null); select({ type: 'edge', id: existing.id }); toast('Relation already exists — selected in inspector', 'branch'); return; }
    const kind = a.layer === b.layer ? 'comm' : 'delegate';
    const [src, dst] = kind === 'delegate' && a.layer > b.layer ? [b, a] : [a, b];
    const ed = CO.E(src.id, dst.id, kind);
    P.edges.push(ed); setConnect(null); buildEdges();
    pend(`Added ${KIND[kind].toLowerCase()}: ${src.name} → ${dst.name}`);
    toast(`Created ${KIND[kind].toLowerCase()} · ${src.name} ${kind === 'comm' ? '⇄' : '→'} ${dst.name}`, 'check');
    select({ type: 'edge', id: ed.id });
  }
  function select(sel, keepTab) {
    CV.sel = sel; if (sel) { CV.insp = true; studio.dataset.insp = 'open'; syncInspBtn(); }
    applyFocus(); renderInsp(!keepTab);
  }
  const syncInspBtn = () => { const b = $('#inspBtn'); if (b) b.classList.toggle('on', CV.insp); };

  /* ---------- pointer interaction ---------- */
  function bindCanvas() {
    cvEl.addEventListener('pointerdown', e => {
      if (e.target.closest('.glass,.flyout,.minimap,.cv-legend,button,input')) return;
      const nd = e.target.closest('.node'), hit = e.target.closest('.edge-hit');
      cvEl.setPointerCapture(e.pointerId); cancelAnimationFrame(camTw); hideEdgeLabel();
      if (nd) drag = { type: 'node', id: nd.dataset.id, sx: e.clientX, sy: e.clientY, moved: false, ox: pos[nd.dataset.id].x, oy: pos[nd.dataset.id].y };
      else if (hit) drag = { type: 'edge', id: hit.dataset.eid, sx: e.clientX, sy: e.clientY, moved: false };
      else { autofit = false; drag = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false }; cvEl.classList.add('panning'); }
    });
    cvEl.addEventListener('pointermove', e => {
      if (!drag) return; const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true; if (!drag.moved) return;
      if (drag.type === 'pan') { cam.x = drag.cx + dx; cam.y = drag.cy + dy; applyCam(); }
      else if (drag.type === 'node') {
        if (CV.connect) return;
        if (CV.layout !== 'free') { if (Date.now() - lastWarn > 3500) { lastWarn = Date.now(); toast('Switch to Free topology to drag roles freely', 'free'); } return; }
        autofit = false; const n = node(drag.id), p = pos[drag.id];
        p.x = n.fx = drag.ox + dx / cam.s; p.y = n.fy = drag.oy + dy / cam.s;
        nel[drag.id].classList.add('dragging'); nel[drag.id].style.transform = `translate(${p.x}px,${p.y}px)`;
        drawEdges(); drawMini();
      }
    });
    const up = () => {
      if (!drag) return; const d = drag; drag = null; cvEl.classList.remove('panning');
      if (d.type === 'node') {
        nel[d.id].classList.remove('dragging');
        if (!d.moved) { if (CV.connect) handleConnectClick(d.id); else select({ type: 'node', id: d.id }); }
      } else if (d.type === 'edge') { if (!d.moved) { if (CV.connect) setConnect(null); select({ type: 'edge', id: d.id }); } }
      else if (!d.moved) { if (CV.connect) setConnect(null); else if (CV.sel) select(null); }
    };
    cvEl.addEventListener('pointerup', up); cvEl.addEventListener('pointercancel', up);
    cvEl.addEventListener('wheel', e => {
      e.preventDefault(); cancelAnimationFrame(camTw); autofit = false; const r = cvRect();
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * .012));
      else { cam.x -= e.deltaX; cam.y -= e.deltaY; applyCam(); }
    }, { passive: false });
    cvEl.addEventListener('dblclick', e => { if (!e.target.closest('.node,.edge-hit,.glass,.flyout,.minimap,.cv-legend')) fit(true); });
    cvEl.addEventListener('mouseover', e => {
      if (drag && drag.moved) return;
      const n = e.target.closest('.node'), id = n ? n.dataset.id : null; if (id !== hover) { hover = id; applyFocus(); }
      const h = e.target.closest('.edge-hit'), eid = h ? h.dataset.eid : null; if (eid !== hoverEdge) { hoverEdge = eid; applyFocus(); eid ? showEdgeLabel(eid) : hideEdgeLabel(); }
    });
    cvEl.addEventListener('mouseleave', () => { hover = null; hoverEdge = null; applyFocus(); hideEdgeLabel(); });
    cvEl.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/plain')) e.preventDefault(); });
    cvEl.addEventListener('drop', e => {
      const t = e.dataTransfer.getData('text/plain'); if (!t.startsWith('role:')) return; e.preventDefault();
      const r = cvRect(), wx = (e.clientX - r.left - cam.x) / cam.s, wy = (e.clientY - r.top - cam.y) / cam.s;
      addRole(t.slice(5), { x: wx - NW / 2, y: wy - NH / 2 });
    });
    miniEl.addEventListener('pointerdown', e => {
      autofit = false;
      const go = ev => { const r = miniEl.getBoundingClientRect(), m = miniEl._k; if (!m) return; const wx = ((ev.clientX - r.left) - m.ox) / m.k, wy = ((ev.clientY - r.top) - m.oy) / m.k, cr = cvRect(); cam.x = cr.width / 2 - wx * cam.s; cam.y = cr.height / 2 - wy * cam.s; applyCam(); };
      miniEl.setPointerCapture(e.pointerId); go(e);
      const mv = ev => go(ev), upm = () => { miniEl.removeEventListener('pointermove', mv); miniEl.removeEventListener('pointerup', upm); };
      miniEl.addEventListener('pointermove', mv); miniEl.addEventListener('pointerup', upm);
    });
  }

  /* ---------- mutations ---------- */
  function pend(label) { if (isLive() && !CV.replay) { CV.pending.push(label); CO.syncToolbar(); } }
  function touch(n, over) { if (over && !n.over.includes(over)) n.over.push(over); renderNode(n, true); refreshInsp(); drawMini(); }
  function uid(role) { let i = 1, id = role; while (node(id)) id = role + '-' + (++i); return id; }
  function addRole(roleId, at, opts) {
    opts = opts || {}; const base = CO.N(uid(roleId), roleId, { ready: true, slot: P.state === 'template' });
    if (opts.ghost) base.ghost = true;
    if (CV.layout === 'layers' && at) base.layer = (Object.keys(BAND).find(l => at.y + NH / 2 < BAND[l][1]) || 3) * 1;
    const c = at || { x: (-cam.x + cvRect().width / 2) / cam.s - NW / 2, y: (-cam.y + cvRect().height / 2) / cam.s - NH / 2 };
    base.fx = c.x; base.fy = c.y; P.nodes.push(base);
    if (CV.layout === 'layers') { const tt = targets('layers'); pos[base.id] = { x: tt[base.id].x, y: tt[base.id].y - 22, w: NW, h: NH }; }
    else pos[base.id] = { x: c.x, y: c.y, w: NW, h: NH };
    addNodeEl(base, true); buildEdges(); relayout(true); if (autofit) fit(true); else drawMini();
    if (!opts.ghost) { pend(`Added ${base.name}`); toast(`${base.name} instantiated in ${CO.LAYERS[base.layer].short}`, 'plus'); select({ type: 'node', id: base.id }); renderFly(); }
    return base;
  }
  function removeEdge(id) { P.edges = P.edges.filter(e => e.id !== id); CV.sel = null; buildEdges(); applyFocus(); renderInsp(true); pend('Removed a relation'); }

  /* ---------- toolbar fragments (consumed by app.js) ---------- */
  const isLive0 = () => CO.project(S.route.project).state === 'live';
  C.toolbarMid = () => seg('archState', [
    { v: 'template', label: 'Template', icon: 'template' },
    { v: 'planned', label: 'Planned', icon: 'layers' },
    { v: 'live', label: '<span class="sd working" style="width:6px;height:6px"></span>Live', disabled: !isLive0() }
  ], CV.archState);
  C.toolbarEnd = () => {
    const p = CO.project(S.route.project), m = { automatic: 'Automatic', template: 'Template', manual: 'Manual' }[p.mode];
    const run = p.state === 'live'
      ? (p.paused ? `<button class="btn accent" data-act="runbtn">${I('play', 12)}Resume all</button>` : `<button class="btn" data-act="runbtn">${I('pause', 12)}Pause all</button>`)
      : p.state === 'planned'
      ? `<button class="btn accent" data-act="runbtn">${I('play', 12)}Start run</button>`
      : `<button class="btn primary" data-act="runbtn">${I('check', 13)}Bind roles</button>`;
    return `${CV.pending.length && p.state === 'live' ? `<button class="pending" data-act="pendpop">${I('refresh', 12)}${CV.pending.length} pending</button>` : ''}
      <button class="btn" data-act="runmode" id="modeBtn">${I(p.mode === 'automatic' ? 'bolt' : p.mode === 'template' ? 'template' : 'user', 13)}${m}${I('cd', 11)}</button>${run}
      <button class="ib ${CV.insp ? 'on' : ''}" id="inspBtn" data-act="insp-toggle" data-tip="Inspector" data-tip-pos="b">${I('inspector', 16)}</button>`;
  };
  C.prepare = pid => { const p = CO.project(pid); CV.archState = p.state; CV.pending = []; CV.connect = null; if (CV.replay && p.state !== 'live') CV.replay = null; };

  /* ---------- mount ---------- */
  C.mount = (el, pid) => {
    host = el; P = CO.project(pid); pos = {}; nel = {}; eel = {}; hover = hoverEdge = msgEdge = null; drag = null;
    const q = new URLSearchParams(location.search);
    CV.archState = q.get('state') || P.state; CV.layout = q.get('layout') === 'free' ? 'free' : 'layers'; CV.pending = []; CV.proposal = null; CV.flyout = q.get('flyout') === '1'; CV.connect = null;
    if (!CV.replay) CV.dockTab = 'comms';
    if (CV.replay && !isLive()) CV.replay = null;
    if (!CV.sel || !node(CV.sel.id)) CV.sel = pid === 'atlas' ? { type: 'node', id: 'chief' } : null;
    seedFree();
    host.innerHTML = `<div class="studio-wrap">
      <div class="ctx-bar" id="ctxBar"></div>
      <div class="studio" id="studio" data-insp="${CV.insp ? 'open' : 'closed'}">
        <div class="cv-col">
          <div class="cv ${CV.flyout ? 'fly-open' : ''}" id="cv" data-layout="${CV.layout}">
            <div class="cv-grid"></div>
            <div class="lane-labels" id="laneLabels">${[1, 2, 3].map(l => `<div class="lane-label" data-l="${l}" title="${CO.LAYERS[l].hint}"><b><i>${CO.LAYERS[l].short}</i>${CO.LAYERS[l].label}</b></div>`).join('')}</div>
            <div class="world" id="world">
              <div class="lanes" id="lanes">${[1, 2, 3].map(l => `<div class="lane" style="top:${BAND[l][0]}px;height:${BAND[l][1] - BAND[l][0]}px"></div>`).join('')}</div>
              <svg class="edges" id="edges" width="1" height="1"><defs>
                ${['', '-h'].map(s => `<marker id="mk-d${s}" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk-d ${s ? 'mk-hl' : ''}" d="M0 1.2 L9.5 5 L0 8.8 z"/></marker>
                <marker id="mk-c${s}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk-c ${s ? 'mk-hl' : ''}" d="M2.5 1.5 L7.5 5 L2.5 8.5"/></marker>
                <marker id="mk-o${s}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse"><circle class="mk-o ${s ? 'mk-hl' : ''}" cx="5" cy="5" r="3"/></marker>`).join('')}
              </defs></svg>
              <div class="nodes" id="nodes"></div><div class="edge-label" id="edgeLabel"></div>
            </div>
            <div class="cv-tools glass">${seg('layout', [{ v: 'layers', label: 'Layers', icon: 'layers' }, { v: 'free', label: 'Free', icon: 'free' }], CV.layout)}<span class="vsep"></span>
              <button class="btn sm ghost" data-act="connect" id="connBtn" title="Link two roles">${I('branch', 13)}Connect</button>
              <button class="btn sm ghost ${CV.flyout ? 'on' : ''}" data-act="fly" id="flyBtn">${I('plus', 13)}Role</button></div>
            <div class="cv-zoom glass"><button class="ib sm" data-act="zoom" data-arg="0.82">${I('minus', 14)}</button><span class="z" id="zlabel">100%</span><button class="ib sm" data-act="zoom" data-arg="1.22">${I('plus', 14)}</button><span class="vsep"></span><button class="ib sm" data-act="fit" data-tip="Fit view (F)" data-tip-pos="b">${I('fit', 14)}</button><button class="ib sm" data-act="mini" data-tip="Minimap" data-tip-pos="b">${I('map', 14)}</button></div>
            <div class="cv-legend glass" id="legend"></div>
            <div class="minimap glass" id="mini"></div>
            <aside class="flyout ${CV.flyout ? 'open' : ''}" id="fly"></aside>
            <div class="askbar" id="ask"></div>
          </div>
          <section class="dock" id="dock" data-open="${CV.dock}"></section>
        </div>
        <aside class="insp" id="insp"><div class="insp-in" id="inspIn"></div></aside>
      </div>
    </div>`;
    ctxEl = $('#ctxBar'); studio = $('#studio'); cvEl = $('#cv'); worldEl = $('#world'); nodesEl = $('#nodes'); edgesEl = $('#edges'); labelsEl = $('#laneLabels'); miniEl = $('#mini'); flyEl = $('#fly'); dockEl = $('#dock'); inspEl = $('#inspIn'); askEl = $('#ask'); legEl = $('#legend');
    setPos(targets(CV.layout), false); buildNodes(); buildEdges(); applyPos();
    renderBanner(); renderLegend();
    requestAnimationFrame(() => camTo(fitTarget(true), false));
    bindCanvas(); bindScrub(); bindDockHover(); renderDock(); renderInsp(true); renderAsk(); renderFly();
    keyH = e => {
      if (e.target.matches('input,textarea,select')) { if (e.key === 'Escape') e.target.blur(); return; }
      if (e.key === 'Escape') { if (CV.connect) setConnect(null); else if (CV.proposal) discard(); else if (CV.flyout) toggleFly(false); else if (CV.sel) select(null); }
      else if (e.key === 'f' || e.key === 'F') fit(true); else if (e.key === '=' || e.key === '+') zoomBtn(1.2); else if (e.key === '-') zoomBtn(1 / 1.2);
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); const i = $('#askIn'); if (i) i.focus(); }
    };
    document.addEventListener('keydown', keyH);
    autofit = true; ro = new ResizeObserver(() => { if (!cvEl) return; if (autofit && !CV.proposal) camTo(fitTarget(true), false); else applyCam(); }); ro.observe(cvEl);
    if (CV.replay) startReplayUI();
  };
  C.unmount = () => { cancelAnimationFrame(tw); cancelAnimationFrame(camTw); cancelAnimationFrame(rpRaf); document.removeEventListener('keydown', keyH); if (ro) ro.disconnect(); ro = null; if (CV.replay) CV.replay.playing = false; if (CV.proposal) discard(true); cvEl = null; };

  /* Dedicated contextual status strip directly beneath toolbar — zero overlap with canvas controls */
  function renderBanner() {
    if (!ctxEl) return;
    let h = '', cls = 'ctx-bar';
    if (CV.connect) {
      cls += ' accent';
      h = `${I('branch', 14)}<span><b>Connect roles</b> · ${CV.connect.from ? `select a target role to link with <b>${esc(nameOf(CV.connect.from))}</b>` : 'click a source role on the canvas'}</span><div class="end"><button class="btn sm" data-act="connect-off">Cancel</button></div>`;
    } else if (CV.replay) {
      cls += ' accent';
      h = `${I('history', 14)}<span><b>Historical Replay</b> · <span class="mono">${fmt(CV.replay.t)} / ${fmt(lastT())}</span> · read-only architecture & message snapshot</span><div class="end"><button class="btn sm" data-act="live-back">Back to live</button></div>`;
    } else if (CV.archState === 'template') {
      h = `${I('template', 14)}<span><b>Template blueprint</b> — roles appear as abstract slots defining layer placement, driver contracts, and communication topology.</span>${P.state === 'template' ? `<div class="end"><button class="btn sm primary" data-act="runbtn">Bind roles → Planned</button></div>` : ''}`;
    } else if (CV.archState === 'planned') {
      const bad = P.nodes.filter(n => n.ready === false);
      if (bad.length) {
        cls += ' warn';
        h = `<span class="sd attention"></span><span><b>Preflight check:</b> ${bad.length} role needs attention before launch — <b>${esc(bad[0].name)}</b> (${esc(bad[0].issue)})</span><div class="end"><button class="btn sm" data-act="fixblocker" data-arg="${bad[0].id}">Inspect binding</button></div>`;
      } else {
        h = `<span class="rdy">${I('check', 10)}</span><span><b>Planned architecture</b> — ${P.nodes.filter(n => !n.sub).length} role instances bound and verified${P.state === 'live' ? ' (viewing static plan of live project)' : ', ready to start'}.</span>`;
      }
    }
    ctxEl.className = cls;
    ctxEl.innerHTML = h;
  }

  function renderLegend() {
    if (!legEl) return;
    legEl.innerHTML = ['delegate', 'comm', 'own'].map(k => `<button type="button" class="${CV.rel[k] ? '' : 'off'}" data-act="legtoggle" data-arg="${k}" title="Toggle ${KIND[k]} lines (Tools & models bind inside roles, not as graph edges)"><span class="lg">${miniGlyph(k)}</span>${KIND[k]}</button>`).join('');
  }
  function miniGlyph(k) {
    const c = { delegate: 'var(--e-delegate)', comm: 'var(--e-comm)', own: 'var(--e-own)' }[k];
    if (k === 'delegate') return `<svg viewBox="0 0 22 10"><path d="M1 5H16" stroke="${c}" stroke-width="1.6"/><path d="M15 1.8 21 5l-6 3.2z" fill="${c}"/></svg>`;
    if (k === 'comm') return `<svg viewBox="0 0 22 10"><path d="M3 5H19" stroke="${c}" stroke-width="1.6" stroke-dasharray="3.2 2.4"/><path d="M6 2 2.5 5 6 8M16 2l3.5 3L16 8" stroke="${c}" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return `<svg viewBox="0 0 22 10"><circle cx="3.2" cy="5" r="2.3" fill="${c}"/><path d="M7.5 5H20" stroke="${c}" stroke-width="1.9" stroke-dasharray="1.3 3.4" stroke-linecap="round"/></svg>`;
  }

  /* ---------- actions ---------- */
  const A = CO.ACT, SET = CO.SET;
  function setArch(v) {
    CV.archState = v; renderAllNodes(true); renderBanner(); applyFocus(); renderInsp(false); renderDock();
    requestAnimationFrame(() => { if (autofit) camTo(fitTarget(true), false); });
  }
  Object.assign(SET, {
    archState: setArch,
    layout: v => { CV.layout = v; cvEl.dataset.layout = v; relayout(true); if (!drag) camTo(fitTarget(true), true); },
    iLayer: v => { const n = node(CV.sel.id); n.layer = v; if (CV.layout === 'layers') { relayout(true); if (autofit) camTo(fitTarget(true), true); } touch(n, 'layer'); pend(`${n.name} → ${CO.LAYERS[v].short}`); },
    iDriver: v => {
      const n = node(CV.sel.id); n.driver = v;
      if (v === 'native') n.app = n.app || 'Claude Code'; else n.app = undefined;
      const m = CO.model(n.model); if (!m.drivers.includes(v)) n.model = 'sonnet';
      const keep = n.tools.filter(t => CO.tool(t).drivers.includes(v));
      if (keep.length < n.tools.length) toast(`${n.tools.length - keep.length} incompatible tool(s) unbound for ${CO.DRIVERS[v].label}`, 'alert');
      n.tools = keep; touch(n, 'driver'); pend(`${n.name} → ${CO.DRIVERS[v].label} driver`);
    },
    iSub: v => { const n = node(CV.sel.id); n.subPolicy = v; touch(n, 'subagents'); pend(`${n.name} subagents: ${v}`); },
    pMode: v => { P.mode = v; CO.syncToolbar(); refreshInsp(); },
    dockFilter: v => { CV.filter = v; renderDock(); },
    rpSpeed: v => { if (CV.replay) CV.replay.speed = +v; }
  });
  Object.assign(A, {
    'insp-toggle': () => { CV.insp = !CV.insp; studio.dataset.insp = CV.insp ? 'open' : 'closed'; syncInspBtn(); },
    'insp-close': () => { select(null); CV.insp = false; studio.dataset.insp = 'closed'; syncInspBtn(); },
    zoom: a => zoomBtn(+a), fit: () => fit(true),
    mini: () => { miniPin = !miniPin; drawMini(); },
    connect: () => setConnect(CV.connect ? null : { from: CV.sel && CV.sel.type === 'node' && !node(CV.sel.id).sub ? CV.sel.id : null }),
    'connect-from': a => setConnect({ from: a }),
    'connect-off': () => setConnect(null),
    fixblocker: a => { select({ type: 'node', id: a }); CV.inspTab = 'bindings'; renderInsp(true); },
    legtoggle: a => { CV.rel[a] = !CV.rel[a]; renderLegend(); drawEdges(); drawMini(); },
    itab: (a, el) => { CV.inspTab = a; $$('.itabs button').forEach(b => b.setAttribute('aria-selected', String(b === el))); placeInk(); const b = $('#ibody'); if (b) { b.outerHTML = `<div class="ibody" id="ibody">${inspBody()}</div>`; thumbs($('#ibody')); } },
    tier: a => { const n = node(CV.sel.id); n.tier = +a; touch(n, 'reasoning'); pend(`${n.name} reasoning → ${CO.TIERS[+a]}`); },
    perm: a => { const [k, v] = a.split(':'), n = node(CV.sel.id); perm(n)[k] = v; touch(n, 'permissions'); pend(`${n.name} ${k} → ${v}`); },
    tperm: a => { const [t, v] = a.split(':'), n = node(CV.sel.id); n.tp = n.tp || {}; n.tp[t] = v; refreshInsp(); pend(`${n.name} · ${CO.tool(t).name} → ${v}`); },
    rmtool: a => { const n = node(CV.sel.id); n.tools = n.tools.filter(t => t !== a); touch(n, '−tool'); pend(`${n.name} unbound ${CO.tool(a).name}`); },
    maxpar: a => { const n = node(CV.sel.id); n.maxPar = clamp((n.maxPar || 2) + +a, 1, 8); refreshInsp(); pend(`${n.name} max subagents ${n.maxPar}`); },
    inh: a => { const n = node(CV.sel.id); n['inh' + a] = n['inh' + a] === false; refreshInsp(); },
    sel: a => { const [t, id] = a.split(':'); select({ type: t, id }); const p = pos[id]; if (t === 'node' && p) { const r = cvRect(); camTo({ s: cam.s, x: r.width / 2 - (p.x + p.w / 2) * cam.s, y: r.height / 2 - (p.y + p.h / 2) * cam.s }, true); } },
    approve: a => {
      const n = node(CV.sel.id);
      if (a === 'yes') { n.status = 'working'; n.task = 'Fetching journal (approved by you) · verifying claim 1 of 12'; P.events.push([lastT() + 14, 'you', n.id, 'guide', 'Approved paywalled journal fetch ($4.90).']); toast('Approved — Fact Verifier resumed', 'check'); }
      else { n.status = 'idle'; n.task = 'Fetch denied · verifying against open sources only'; toast('Denied — continuing with open sources', 'x'); }
      renderNode(n, true); applyFocus(); renderDock(); refreshInsp(); CO.renderSide();
    },
    pausenode: () => {
      const n = node(CV.sel.id); n.status = n.status === 'paused' ? 'working' : 'paused';
      n.task = n.status === 'paused' ? 'Paused by you' : 'Resumed · continuing current task';
      renderNode(n, true); applyFocus(); refreshInsp();
      toast(ctl(n, 'pause')[0] === 'full' ? (n.status === 'paused' ? 'Paused immediately' : 'Resumed') : n.status === 'paused' ? 'Pause requested — applies at next turn boundary' : 'Resume queued', 'pause');
    },
    guide: () => {
      const t = $('#guideIn'); if (!t || !t.value.trim()) return;
      const n = node(CV.sel.id), c = ctl(n, 'guide');
      toast(c[0] === 'full' ? `Guidance injected into ${n.name}` : `Queued for ${n.name} — delivered as its next user turn`, 'up');
      P.events.push([lastT() + 20, 'you', n.id, 'guide', t.value.trim()]);
      t.value = ''; renderDock(); refreshInsp();
    },
    opennative: a => {
      const n = a ? node(a) : node(CV.sel.id); if (!n) return;
      toast(`Opening ${n.session ? n.session.app : n.app} · ${n.session ? n.session.path : '~/Projects/' + P.id} · session ${n.session ? n.session.id : 'new'}`, 'ext');
    },
    resolve: () => { const n = node(CV.sel.id); n.ready = true; n.issue = null; renderNode(n, true); refreshInsp(); renderBanner(); CO.renderSide(); toast(`${n.name} signed in & ready`, 'check'); },
    bindslot: () => {
      const n = node(CV.sel.id), sel = $('#slotRole'); if (!n) return;
      if (sel && sel.value && sel.value !== n.role) {
        const r = CO.role(sel.value);
        Object.assign(n, { role: r.id, name: r.name, title: r.title, driver: r.driver, app: r.app, model: r.model, tier: r.tier, tools: r.tools.slice(), resident: r.resident });
      }
      n.slot = false; n.ready = true;
      if (P.nodes.every(x => !x.slot) && P.state === 'template') { P.state = 'planned'; CV.archState = 'planned'; C.rebuildAll(); CO.renderSide(); toast('All slots bound — project promoted to Planned', 'check'); }
      else { renderNode(n, true); refreshInsp(); renderBanner(); toast(`Bound slot to ${n.name}`, 'check'); }
    },
    pullsync: () => {
      const n = node(CV.sel.id), r = n && n.role ? CO.role(n.role) : null; if (!r) return;
      Object.assign(n, { layer: r.layer, driver: r.driver, app: r.app, model: r.model, tier: r.tier, tools: r.tools.slice(), over: [] });
      relayout(true); renderNode(n, true); refreshInsp(); toast(`${n.name} reset to library v${r.ver}`, 'refresh');
    },
    pushsync: () => {
      const n = node(CV.sel.id), r = n && n.role ? CO.role(n.role) : null; if (!r) return;
      Object.assign(r, { layer: n.layer, driver: n.driver, app: n.app, model: n.model, tier: n.tier, tools: n.tools.slice(), ver: r.ver + 1 });
      n.over = []; renderNode(n, true); refreshInsp(); toast(`Published overrides to library · ${r.name} v${r.ver}`, 'up');
    },
    relremove: () => removeEdge(CV.sel.id),
    fly: () => toggleFly(),
    addrole: a => addRole(a),
    msg: a => {
      const ev = evObj(P.events[+a]), ed = edgeBetween(ev.from, ev.to);
      if (ed) { flashId = ed.id; applyFocus(); clearTimeout(flashT); flashT = setTimeout(() => { flashId = null; applyFocus(); }, 1800); }
      if (CV.replay) { CV.replay.t = ev.t; CV.replay.playing = false; replayRefresh(); }
    },
    dock: () => { CV.dock = !CV.dock; dockEl.dataset.open = CV.dock; renderDock(); setTimeout(() => { if (autofit) fit(true); else applyCam(); }, 400); },
    dtab: a => {
      CV.dockTab = a;
      if (a === 'replay') { if (!CV.replay && P.events.length) { CV.replay = { t: lastT(), playing: false, speed: 30 }; startReplayUI(); } }
      else if (CV.replay) A['live-back']();
      if (!CV.dock) A.dock(); else renderDock();
    },
    'live-back': () => { if (CV.replay) { CV.replay.playing = false; cancelAnimationFrame(rpRaf); } CV.replay = null; CV.dockTab = 'comms'; refreshReplayState(); renderDock(); renderBanner(); },
    rpplay: () => { const r = CV.replay; if (!r) return; if (r.t >= lastT()) r.t = 0; r.playing = !r.playing; if (r.playing) loopReplay(); renderDock(); },
    runmode: (_, el) => {
      const mk = (v, t, d) => `<button class="it" role="radio" aria-checked="${P.mode === v}" data-act="mode" data-arg="${v}"><span class="rd"></span><div><b>${t}</b><span>${d}</span></div></button>`;
      CO.openPop(el, `${mk('automatic', 'Automatic', 'Orchestrator generates and adapts roles. Runs without step-by-step confirmation.')}${mk('template', 'Template', 'Instantiate from a saved blueprint. Slots are filled without restructuring.')}${mk('manual', 'Manual', 'You define every role and relation manually.')}<hr><div class="pr"><div><b style="font-weight:600">Pre-confirm architecture</b><div class="faint" style="font-size:11.5px">Require human sign-off before execution starts</div></div>${CO.u.tgl(P.preconfirm, 'preconfirm')}</div>`, { width: 320 });
    },
    mode: a => { P.mode = a; CO.syncToolbar(); CO.closePop(); toast(`Run mode set to ${a}`, 'bolt'); refreshInsp(); },
    preconfirm: (_, el) => { P.preconfirm = !P.preconfirm; el.setAttribute('aria-checked', String(P.preconfirm)); refreshInsp(); },
    pendpop: (_, el) => CO.openPop(el, `<div class="pr overline">Pending live edits · ${CV.pending.length}</div>${CV.pending.map(t => `<div class="pr" style="padding:4px 8px"><span class="truncate">${esc(t)}</span></div>`).join('')}<hr><div class="pr" style="color:var(--ink-3);font-size:11.5px;display:block;line-height:1.48">Live edits apply at each role’s next safe checkpoint. Native Agent changes apply at turn or session boundaries.</div><div class="row" style="padding:6px 8px 4px;justify-content:flex-end"><button class="btn sm ghost" data-act="pendclear">Discard</button><button class="btn sm accent" data-act="pendapply">Commit rev ${P.rev + 1}</button></div>`, { width: 332 }),
    pendapply: () => {
      P.rev++; P.revisions.unshift({ rev: P.rev, at: 'now', by: 'You', text: CV.pending.slice(0, 2).join(' · ') + (CV.pending.length > 2 ? ` +${CV.pending.length - 2}` : ''), t: lastT() });
      CV.pending = []; CO.closePop(); CO.syncToolbar();
      const rc = $('#revChip'); if (rc) rc.textContent = 'rev ' + P.rev;
      toast(`Committed architecture rev ${P.rev}`, 'check'); refreshInsp();
    },
    pendclear: () => { CV.pending = []; CO.closePop(); CO.syncToolbar(); toast('Pending edits discarded', 'x'); },
    runbtn: () => {
      if (P.state === 'live') {
        P.paused = !P.paused;
        P.nodes.forEach(n => { if (P.paused && n.status === 'working') { n._was = 'working'; n.status = 'paused'; } else if (!P.paused && n._was) { n.status = n._was; n._was = null; } });
        renderAllNodes(true); applyFocus(); CO.syncToolbar();
        toast(P.paused ? 'Pausing roles at next safe checkpoint' : 'Resumed all roles', P.paused ? 'pause' : 'play');
      } else if (P.state === 'planned') {
        const bad = P.nodes.filter(n => n.ready === false);
        if (bad.length) { toast(`Blocked: ${bad[0].name} isn’t ready`, 'alert'); A.fixblocker(bad[0].id); return; }
        P.state = 'live'; P.nodes.forEach((n, i) => { n.status = i < 2 ? 'working' : 'idle'; n.ctx = n.ctx || (14 + i * 5); });
        P.nodes[0].task = 'Decomposing brief and issuing initial delegations';
        P.events = [[0, 'you', P.nodes[0].id, 'guide', 'Run started — ' + P.brief]];
        if (P.nodes[1]) P.events.push([12, P.nodes[0].id, P.nodes[1].id, 'delegate', 'Execute initial workstream from brief.']);
        CV.archState = 'live'; C.rebuildAll(); CO.renderSide(); CO.renderToolbar(); thumbs($('#toolbar'));
        toast('Run started — switched to Live telemetry', 'play');
      } else {
        P.state = 'planned'; P.nodes.forEach(n => { n.slot = false; n.ready = true; });
        CV.archState = 'planned'; C.rebuildAll(); CO.renderSide(); CO.renderToolbar(); thumbs($('#toolbar'));
        toast('All slots bound — architecture is now Planned', 'check');
      }
    }
  });
  C.rebuildAll = () => { const t = $('#tbMid'); if (t) { t.innerHTML = C.toolbarMid(); thumbs(t); } CO.syncToolbar(); renderAllNodes(true); renderBanner(); applyFocus(); renderInsp(true); renderDock(); };

  /* ---------- relation glyphs ---------- */
  function relGlyph(k) {
    const c = { delegate: 'var(--e-delegate)', comm: 'var(--e-comm)', own: 'var(--e-own)' }[k];
    if (k === 'delegate') return `<svg viewBox="0 0 34 14"><path d="M1 7H27" stroke="${c}" stroke-width="1.6"/><path d="M26 2.5 33 7l-7 4.5z" fill="${c}"/></svg>`;
    if (k === 'comm') return `<svg viewBox="0 0 34 14"><path d="M5 7H29" stroke="${c}" stroke-width="1.6" stroke-dasharray="4 3"/><path d="M8 3 4 7l4 4M26 3l4 4-4 4" stroke="${c}" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return `<svg viewBox="0 0 34 14"><circle cx="4" cy="7" r="3" fill="${c}"/><path d="M9 7H31" stroke="${c}" stroke-width="2" stroke-dasharray="1.5 4" stroke-linecap="round"/></svg>`;
  }

  /* ---------- role flyout ---------- */
  function toggleFly(v) {
    CV.flyout = v == null ? !CV.flyout : v;
    flyEl.classList.toggle('open', CV.flyout);
    cvEl.classList.toggle('fly-open', CV.flyout);
    const b = $('#flyBtn'); if (b) b.classList.toggle('on', CV.flyout);
    if (autofit) camTo(fitTarget(true), true);
  }
  function renderFly() {
    flyEl.innerHTML = `<div class="fh"><div class="t"><b style="font-size:13px">Role Library</b><button class="ib sm" data-act="fly">${I('x', 14)}</button></div><label class="search">${I('search', 14)}<input placeholder="Filter reusable roles…" id="flyQ"></label></div>
      <div class="fl" id="flyList">${flyList('')}</div><div class="ff">Drag onto canvas or click <b>+</b>. Creates an isolated instance in <b>${esc(P.name)}</b>.</div>`;
    $('#flyQ').addEventListener('input', e => { $('#flyList').innerHTML = flyList(e.target.value); });
    if (!flyEl._b) { flyEl._b = 1; flyEl.addEventListener('dragstart', e => { const li = e.target.closest('.li'); if (li) e.dataTransfer.setData('text/plain', 'role:' + li.dataset.role); }); }
  }
  function flyList(q) {
    q = q.toLowerCase();
    return [1, 2, 3].map(l => {
      const rs = CO.ROLES.filter(r => r.layer === l && (r.name + r.title).toLowerCase().includes(q));
      return rs.length ? `<div class="fg overline">${CO.LAYERS[l].short} · ${CO.LAYERS[l].label}</div>` + rs.map(r => {
        const cnt = P.nodes.filter(x => x.role === r.id && !x.ghost).length;
        return `<div class="li" draggable="true" data-role="${r.id}">${av(r.name, 'sm')}<div class="grow"><div class="nm truncate" style="font-size:12.3px">${esc(r.name)}${r.resident ? ` <span class="faint">${I('pin', 10)}</span>` : ''}</div><div class="meta truncate" style="font-size:10.8px">${esc(r.title)}</div></div>${cnt ? `<span class="faint num" style="font-size:10.5px">×${cnt}</span>` : ''}${drvIc(r.driver, 17)}<button class="ib sm" data-act="addrole" data-arg="${r.id}" title="Instantiate in project">${I('plus', 13)}</button></div>`;
      }).join('') : '';
    }).join('');
  }

  /* ---------- ask bar (natural-language architecture generation & editing) ---------- */
  function renderAsk() {
    const pr = CV.proposal;
    askEl.innerHTML = `${pr ? `<div class="proposal glass"><h4>${I('sparkle', 15)}Proposed architecture diff<span class="chip accent" style="margin-left:auto">Canvas preview</span></h4>
      <div class="diff">${pr.lines.map(([cls, sym, txt]) => `<div class="${cls}"><b>${sym}</b><span>${txt}</span></div>`).join('')}
        <div class="meta"><b>~</b><span class="mute">Commits as rev ${P.rev + 1}${isLive() ? ' at next safe checkpoint' : ''}</span></div></div>
      <div class="row" style="justify-content:flex-end"><button class="btn ghost" data-act="discard">Discard</button><button class="btn accent" data-act="apply">Apply diff</button></div></div>`
      : `<div class="ask-sugg">${['Add a copy editor before publishing', 'Make the critic report to the strategist', 'Use cheaper models on every L3 role'].map(t => `<button type="button" class="glass" data-act="asksugg" data-arg="${t}">${t}</button>`).join('')}</div>`}
      <div class="ask-in glass">${I('sparkle', 15).replace('<svg', '<svg class="sp"')}<input id="askIn" placeholder="Describe an architecture change in natural language…" autocomplete="off"><span class="kbd">⌘K</span><button class="btn sm primary" data-act="asksend" title="Preview diff">${I('up', 12)}</button></div>`;
    const i = $('#askIn'); i.addEventListener('keydown', e => { if (e.key === 'Enter' && i.value.trim()) propose(i.value.trim()); });
  }

  function propose(text) {
    if (CV.proposal) discard(true);
    const low = text.toLowerCase();
    const mk = (a, b, kind) => ({ id: a + '~' + b + '~g', a, b, kind, bidir: kind === 'comm', ghost: true });

    /* Intent 1: Relation / reporting edit */
    if ((low.includes('critic') && low.includes('strategist')) || low.includes('report to') || low.includes('channel between')) {
      const src = P.nodes.find(n => n.role === 'critic') || P.nodes.find(n => !n.sub && n.layer === 2);
      const dst = P.nodes.find(n => n.role === 'strategist') || P.nodes.find(n => !n.sub && n.layer === 1);
      if (src && dst && !edgeBetween(src.id, dst.id)) {
        const ge = mk(dst.id, src.id, 'comm');
        P.edges.push(ge);
        CV.proposal = { text, kind: 'edge', edges: [ge], summary: `Linked ${src.name} ⇄ ${dst.name}`, lines: [['add', '+', `Channel · <b>${esc(src.name)}</b> ⇄ <b>${esc(dst.name)}</b> (direct escalation)`]] };
        buildEdges(); applyFocus(); renderAsk(); return;
      }
    }

    /* Intent 2: Bulk model / cost edit across L3 */
    if (low.includes('cheap') || low.includes('cost') || low.includes('l3') || low.includes('haiku')) {
      const patches = [];
      P.nodes.filter(n => !n.sub && n.layer === 3).forEach(n => {
        const target = n.driver === 'native' ? (n.model === 'opus' || n.model === 'gpt5' ? 'gemini' : null) : (n.model !== 'haiku' && n.model !== 'dsv3' ? (n.driver === 'api' ? 'dsv3' : 'haiku') : null);
        if (target && target !== n.model) { n._patch = short(target); patches.push({ n, from: n.model, to: target }); renderNode(n, true); }
      });
      if (patches.length) {
        CV.proposal = {
          text, kind: 'models', patches, summary: `Optimised ${patches.length} L3 model bindings`,
          lines: patches.map(p => ['chg', '↻', `<b>${esc(p.n.name)}</b> · ${esc(short(p.from))} → <b>${esc(short(p.to))}</b> (${p.n.driver === 'native' ? 'applies next session' : 'live next step'})`])
        };
        renderAsk(); return;
      }
    }

    /* Intent 3: Add role + wire topology */
    const roleMatch = CO.ROLES.find(r => low.includes(r.id) || low.includes(r.name.toLowerCase().split(' ').pop()));
    const roleId = (roleMatch && !P.nodes.some(n => n.role === roleMatch.id) ? roleMatch.id : null)
      || ['editor', 'reviewer', 'qa', 'librarian'].find(r => !P.nodes.some(n => n.role === r)) || 'editor';
    const g = addRole(roleId, { x: 420, y: 185 }, { ghost: true }); g.layer = CO.role(roleId).layer;
    const up = P.nodes.find(n => n.role === 'synth') || P.nodes.find(n => !n.sub && n.layer === 1 && !n.ghost);
    const dn = P.nodes.find(n => n.role === 'writer') || P.nodes.find(n => !n.sub && n.layer === 3 && !n.ghost);
    const es = [];
    if (up && up.id !== g.id) es.push(mk(up.id, g.id, up.layer === g.layer ? 'comm' : 'delegate'));
    if (dn && dn.id !== g.id) es.push(mk(g.id, dn.id, 'delegate'));
    P.edges.push(...es);
    CV.proposal = {
      text, kind: 'node', node: g, edges: es, summary: `Added ${g.name}`,
      lines: [
        ['add', '+', `Role <b>${esc(g.name)}</b> · ${CO.LAYERS[g.layer].short} · ${CO.DRIVERS[g.driver].label} · ${esc(short(g.model))}`],
        ...es.map(e => ['add', '+', `${KIND[e.kind]} · ${esc(nameOf(e.a))} ${e.kind === 'comm' ? '⇄' : '→'} ${esc(nameOf(e.b))}`])
      ]
    };
    buildEdges(); relayout(true); renderAsk(); setTimeout(() => fit(true), 60);
  }

  function discard(silent) {
    const pr = CV.proposal; if (!pr) return;
    if (pr.node) { P.nodes = P.nodes.filter(n => n !== pr.node); const el = nel[pr.node.id]; if (el) el.remove(); delete nel[pr.node.id]; delete pos[pr.node.id]; }
    if (pr.edges) P.edges = P.edges.filter(e => !pr.edges.includes(e));
    if (pr.patches) pr.patches.forEach(p => { delete p.n._patch; renderNode(p.n, true); });
    CV.proposal = null; buildEdges(); relayout(true); renderAsk(); if (autofit) fit(true);
    if (!silent) toast('Proposal discarded', 'x');
  }
  A.discard = () => discard();
  A.apply = () => {
    const pr = CV.proposal; if (!pr) return;
    if (pr.node) { pr.node.ghost = false; renderNode(pr.node, true); }
    if (pr.edges) pr.edges.forEach(e => { e.ghost = false; e.id = e.a + '~' + e.b; });
    if (pr.patches) pr.patches.forEach(p => { delete p.n._patch; p.n.model = p.to; p.n.tier = Math.min(p.n.tier, CO.model(p.to).tiers - 1); if (!p.n.over.includes('model')) p.n.over.push('model'); renderNode(p.n, true); });
    CV.proposal = null; P.rev++;
    P.revisions.unshift({ rev: P.rev, at: 'now', by: 'You · NL edit', text: `${pr.summary} (${pr.text.slice(0, 38)})`, t: lastT() });
    const rc = $('#revChip'); if (rc) rc.textContent = 'rev ' + P.rev;
    buildEdges(); renderAsk(); renderFly();
    toast(`Applied — architecture rev ${P.rev}`, 'check');
    if (pr.node) select({ type: 'node', id: pr.node.id }); else refreshInsp();
  };
  A.asksugg = a => { $('#askIn').value = a; propose(a); };
  A.asksend = () => { const v = $('#askIn').value.trim(); if (v) propose(v); else $('#askIn').focus(); };

  /* ---------- inspector ---------- */
  function placeInk() { const t = $('.itabs'); if (!t) return; const b = $('button[aria-selected="true"]', t), k = $('.ink', t); if (b && k) { k.style.width = b.offsetWidth + 'px'; k.style.transform = `translateX(${b.offsetLeft}px)`; } }
  function refreshInsp() { const b = $('#ibody'); if (!b) { renderInsp(false); return; } const sc = b.scrollTop; renderInsp(false); const nb = $('#ibody'); if (nb) nb.scrollTop = sc; }
  function renderInsp(resetScroll) {
    if (!inspEl) return; const s = CV.sel; let html;
    if (s && s.type === 'node' && node(s.id)) html = inspNode(node(s.id));
    else if (s && s.type === 'edge' && P.edges.find(e => e.id === s.id)) html = inspEdge(P.edges.find(e => e.id === s.id));
    else html = inspProject();
    const sc = $('#ibody') ? $('#ibody').scrollTop : 0; inspEl.innerHTML = html; thumbs(inspEl); placeInk(); if (!resetScroll && $('#ibody')) $('#ibody').scrollTop = sc;
  }
  const tabsFor = n => n.sub ? [['overview', 'Overview'], ['live', 'Live']] : [['overview', 'Overview'], ['bindings', 'Bindings'], ['policy', 'Policy'], ['comms', 'Comms'], ['live', 'Live']];
  function inspNode(n) {
    const tabs = tabsFor(n); if (!tabs.find(t => t[0] === CV.inspTab)) CV.inspTab = 'overview';
    const status = vstatus(n);
    return `<div class="insp-head"><div class="insp-title">${av(n.name, 'lg')}<div class="grow"><h3 class="truncate">${esc(n.name)}</h3><div class="s truncate">${CO.LAYERS[n.layer].short} · ${esc(n.title || 'Owned subagent')}</div></div>
      ${n.driver === 'native' && !n.sub ? `<button class="ib sm" data-act="opennative" data-arg="${n.id}" title="Open native session in ${esc(n.app || 'CLI')}">${I('ext', 13)}</button>` : ''}
      <button class="ib sm" data-act="insp-close">${I('x', 14)}</button></div>
      <div class="row" style="flex-wrap:wrap;gap:7px">${drvTag(n.driver)}${n.app ? `<span class="chip line">${esc(n.app)}</span>` : ''}${status !== 'none' ? st(status) : (CV.archState === 'template' || n.slot) ? '<span class="chip dashed">Slot</span>' : ''}${n.resident ? `<span class="chip">${I('pin', 10)}Resident</span>` : ''}</div></div>
      <div class="itabs">${tabs.map(([k, l]) => `<button data-act="itab" data-arg="${k}" aria-selected="${k === CV.inspTab}">${l}${k === 'live' && status === 'attention' ? '<span class="dotn"></span>' : ''}${k === 'bindings' && n.ready === false ? '<span class="dotn"></span>' : ''}</button>`).join('')}<span class="ink"></span></div>
      <div class="ibody" id="ibody">${inspBody()}</div>`;
  }
  const inspBody = () => { const n = node(CV.sel.id); return ({ overview: tOverview, bindings: tBindings, policy: tPolicy, comms: tComms, live: tLive }[CV.inspTab] || tOverview)(n); };

  function tOverview(n) {
    const r = n.role ? CO.role(n.role) : null;
    if (n.sub) {
      const par = node(n.sub);
      return `<div class="isec"><div class="inherit">${I('branch', 15)}<span>Subagent owned by <b>${esc(par.name)}</b>. Lifetime, budget, tools and model are inherited; peer roles cannot address it directly.</span></div><button class="btn sm" style="margin-top:10px" data-act="sel" data-arg="node:${par.id}">Inspect ${esc(par.name)}</button></div>
        <div class="isec"><div class="isec-h"><span class="overline">Inherited contract</span></div><dl class="sess"><dt>Driver</dt><dd>${CO.DRIVERS[n.driver].long}</dd><dt>Model</dt><dd>${esc(CO.model(n.model).name)}</dd><dt>Spawn policy</dt><dd>${par.subPolicy} · max ${par.maxPar || 2}</dd></dl></div>`;
    }
    const slotBlock = (CV.archState === 'template' || n.slot) ? `<div class="isec"><div class="isec-h"><span class="overline">${I('template', 12)}Template slot contract</span><span class="chip dashed">${CO.LAYERS[n.layer].short} · ${CO.DRIVERS[n.driver].label}</span></div>
      <div class="frow col"><span class="lbl">Bind slot to library role</span>
        <div class="row"><select class="sel grow" id="slotRole">${CO.ROLES.filter(x => x.layer === n.layer).map(x => `<option value="${x.id}" ${x.id === n.role ? 'selected' : ''}>${esc(x.name)} (${CO.DRIVERS[x.driver].label})</option>`).join('')}</select>${P.state === 'template' || n.slot ? `<button class="btn sm primary" data-act="bindslot">Bind slot</button>` : ''}</div>
      </div><p class="note">In Template state, slots carry no session, memory or credentials until bound into a Planned project.</p></div>` : '';
    const dBlurb = {
      native: `Runs inside ${esc(n.app || 'the vendor app')} on this machine. Character OS observes hooks/logs and queues nudges; the native host owns the loop.`,
      programmable: 'Runs in a scripted harness owned by Character OS — deterministic lifecycle, step-level observation and hard limits.',
      api: 'Direct model execution through the Character OS API harness — full context compaction, tool gating and live model switching.'
    }[n.driver];
    return `${slotBlock}<div class="isec"><div class="isec-h"><span class="overline">Mission</span>${n.over.length ? '<button class="btn sm ghost" data-act="pullsync">Reset</button>' : ''}</div><textarea class="inp" rows="4" spellcheck="false">${esc(r ? r.mission : '')}</textarea></div>
      <div class="isec"><div class="isec-h"><span class="overline">Placement</span></div>
        <div class="frow"><span class="lbl">Responsibility layer</span>${seg('iLayer', [1, 2, 3].map(l => ({ v: l, label: CO.LAYERS[l].short })), n.layer, 'xs', true)}</div>
        <div class="frow col" style="margin-top:6px"><span class="lbl">Driver <span class="faint">· orthogonal to layer</span></span>${seg('iDriver', ['native', 'programmable', 'api'].map(d => ({ v: d, label: CO.DRIVERS[d].label, icon: CO.DRIVERS[d].icon })), n.driver, 'full xs', true)}</div><p class="note">${dBlurb}</p></div>
      <div class="isec"><div class="isec-h"><span class="overline">Library definition</span></div><div class="inherit">${I('book', 15)}<span>Instance of <b>${esc(r.name)}</b> · library v${r.ver}</span></div>
        ${n.over.length ? `<div class="tchips" style="margin-top:8px">${n.over.map(o => `<span class="chip warn">overrides ${esc(o)}</span>`).join('')}</div>` : '<div class="note" style="margin-top:8px">In sync with global library defaults.</div>'}
        <div class="row" style="margin-top:10px"><button class="btn sm" data-act="pullsync">Pull defaults</button><button class="btn sm ghost" data-act="pushsync">Publish as v${r.ver + 1}</button></div></div>
      <div class="isec"><div class="isec-h"><span class="overline">Project-isolated state</span></div><dl class="sess">
        <dt>Context</dt><dd>${n.ctx != null ? `<div class="row"><span class="num">${n.ctx}%</span><div class="meter grow ${n.ctx > 80 ? 'warn' : ''}"><i style="width:${n.ctx}%"></i></div></div>` : '<span class="faint">Fresh · unstarted</span>'}</dd>
        <dt>Working memory</dt><dd>${n.ctx != null ? ((n.ctx % 17) + 6) + ' project notes' : '0 notes'}</dd>
        ${n.driver === 'native' ? `<dt>Native session</dt><dd>${n.session ? `<span class="mono">${esc(n.session.id)}</span>` : '<span class="faint">Allocated on start</span>'}</dd>` : ''}
        <dt>Instance key</dt><dd class="mono faint">${esc(P.id)}/${esc(n.id)}</dd></dl>
        <p class="note">Isolated to <b>${esc(P.name)}</b> — never shared with instances of ${esc(r.name)} in other projects.</p></div>`;
  }

  function tBindings(n) {
    const m = CO.model(n.model), models = CO.MODELS.filter(x => x.drivers.includes(n.driver)), unbound = CO.TOOLS.filter(t => !n.tools.includes(t.id));
    return `${n.ready === false ? `<div class="isec"><div class="inherit" style="background:var(--warn-soft);color:var(--ink)">${I('alert', 15)}<span style="flex:1"><b>Not ready</b> · ${esc(n.issue)}</span><button class="btn sm primary" data-act="resolve">Sign in & verify</button></div></div>` : ''}
      <div class="isec"><div class="isec-h"><span class="overline">${I('cpu', 12)}Model binding</span>${cov(ctl(n, 'model')[0])}</div>
        <select class="sel" style="width:100%" data-change="model">${models.map(x => `<option value="${x.id}" ${x.id === n.model ? 'selected' : ''}>${x.name} · ${x.provider}${x.key === 'missing' ? ' (no key)' : ''}</option>`).join('')}</select>
        <div class="frow col" style="margin-top:12px"><span class="lbl">Reasoning tier</span><div class="tier-seg">${CO.TIERS.map((t, i) => `<button class="${i === n.tier ? 'on' : ''}" ${i >= m.tiers ? 'disabled' : ''} data-act="tier" data-arg="${i}">${t}</button>`).join('')}</div></div>
        <div class="frow" style="margin-top:8px"><span class="lbl">Fallback</span><select class="sel" data-change="fallback"><option>None</option>${models.filter(x => x.id !== n.model).map(x => `<option ${n.fb === x.id ? 'selected' : ''} value="${x.id}">${x.name}</option>`).join('')}</select></div>
        <p class="note">${ctl(n, 'model')[1]}.</p></div>
      <div class="isec"><div class="isec-h"><span class="overline">${I('tools', 12)}Tool bindings · ${n.tools.length}</span>${cov(ctl(n, 'tools')[0])}</div>
        ${n.tools.map(t => { const x = CO.tool(t), lv = (n.tp || {})[t] || x.grant; return `<div class="bind"><span class="ic">${I('tools', 13)}</span><div class="truncate"><div class="nm truncate">${x.name}</div><div class="sm">${x.kind} · ${x.access.join(', ')}</div></div><div class="row" style="gap:4px"><span class="perm">${['allow', 'ask', 'deny'].map(v => `<button class="${lv === v ? 'on ' + v : ''}" data-act="tperm" data-arg="${t}:${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</span><button class="ib sm" data-act="rmtool" data-arg="${t}" title="Unbind tool">${I('x', 12)}</button></div></div>`; }).join('') || '<div class="faint" style="padding:8px 0">No tools bound</div>'}
        <select class="sel" style="width:100%;margin-top:8px" data-change="addtool"><option value="">Bind a tool…</option>${unbound.map(t => `<option value="${t.id}" ${t.drivers.includes(n.driver) ? '' : 'disabled'}>${t.name}${t.drivers.includes(n.driver) ? '' : ' — unavailable on ' + CO.DRIVERS[n.driver].label}</option>`).join('')}</select>
        <p class="note"><b>Binding ≠ delegation.</b> Bound tools execute inside this role’s own loop; delegating work to another role is a topology relation (see Comms).</p></div>`;
  }

  function tPolicy(n) {
    const p = perm(n), b = ctl(n, 'budget');
    const pr = (k, l) => `<div class="frow"><span class="lbl">${l}</span><span class="perm">${['allow', 'ask', 'deny'].map(v => `<button class="${p[k] === v ? 'on ' + v : ''}" data-act="perm" data-arg="${k}:${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</span></div>`;
    return `<div class="isec"><div class="isec-h"><span class="overline">Control boundary · ${CO.DRIVERS[n.driver].label}</span></div>
        ${CO.CONTROL.map(c => `<div class="ctl"><span>${c.label}</span>${cov(c[n.driver][0])}<span class="why">${c[n.driver][1]}</span></div>`).join('')}
        <p class="note">${n.driver === 'native' ? 'Native roles execute inside an external vendor CLI/app. Capabilities marked Advisory or Observe only cannot be forcibly overridden mid-turn.' : 'Executed inside the Character OS harness — all permissions, budgets, and tool gates below are strictly enforced.'}</p></div>
      <div class="isec"><div class="isec-h"><span class="overline">${I('lock', 12)}Permissions</span>${cov(ctl(n, 'tools')[0])}</div>
        ${pr('fs', 'File writes')}${pr('shell', 'Shell execution')}${pr('net', 'External network')}${pr('spend', 'Spend > $2')}</div>
      <div class="isec"><div class="isec-h"><span class="overline">Budget guard</span>${cov(b[0])}</div>
        <div class="frow col"><div class="row" style="justify-content:space-between"><span class="lbl">Role spend</span><span class="num mute">${n.cost || '$0.00'} <span class="faint">/ $${(P.budget.cap / 4).toFixed(2)}</span></span></div><div class="meter"><i style="width:${Math.min(100, parseFloat((n.cost || '0').replace('$', '')) / (P.budget.cap / 4) * 100)}%"></i></div></div>
        <div class="frow" style="margin-top:6px"><span class="lbl">On limit</span><select class="sel"><option>Pause and notify</option><option>Hard stop role</option><option>Warn only</option></select></div></div>
      <div class="isec"><div class="isec-h"><span class="overline">${I('branch', 12)}Subagent policy</span></div>
        <div class="frow"><span class="lbl">Spawning</span>${seg('iSub', [{ v: 'none', label: 'None' }, { v: 'ask', label: 'Ask' }, { v: 'auto', label: 'Auto' }], n.subPolicy || 'ask', 'xs', true)}</div>
        <div class="frow"><span class="lbl">Max parallel</span><span class="row" style="gap:2px"><button class="ib sm" data-act="maxpar" data-arg="-1">${I('minus', 12)}</button><b class="num" style="width:18px;text-align:center">${n.maxPar || 2}</b><button class="ib sm" data-act="maxpar" data-arg="1">${I('plus', 12)}</button></span></div>
        <div class="frow"><span class="lbl">Inherit tools</span>${CO.u.tgl(n.inhtools !== false, 'inh', 'tools')}</div><div class="frow"><span class="lbl">Inherit model</span>${CO.u.tgl(n.inhmodel !== false, 'inh', 'model')}</div>
        <p class="note">Subagents are privately owned by this role — billed to its budget and unreachable by other roles.</p></div>`;
  }

  function tComms(n) {
    const rels = P.edges.filter(e => e.a === n.id || e.b === n.id), by = fn => rels.filter(fn);
    const grp = (title, kind, list, who) => list.length ? `<div class="isec"><div class="isec-h"><span class="overline">${title}</span></div>${list.map(e => { const o = node(who(e)); return o ? `<button class="rel" data-act="sel" data-arg="edge:${e.id}"><span class="rk">${relGlyph(kind)}</span>${av(o.name, 'sm')}<span class="nm grow truncate">${esc(o.name)}</span><span class="faint" style="font-size:11px">${I('cr', 12)}</span></button>` : ''; }).join('')}</div>` : '';
    return grp('Delegates tasks to', 'delegate', by(e => e.kind === 'delegate' && e.a === n.id), e => e.b)
      + grp('Receives tasks from', 'delegate', by(e => e.kind === 'delegate' && e.b === n.id), e => e.a)
      + grp('Peer channels', 'comm', by(e => e.kind === 'comm'), e => e.a === n.id ? e.b : e.a)
      + grp('Owned subagents', 'own', by(e => e.kind === 'own' && e.a === n.id), e => e.b)
      + `<div class="isec"><div class="frow"><span class="lbl">Context visibility</span><select class="sel"><option>Task-scoped payload</option><option>Summaries only</option><option>Shared thread</option></select></div>
        <div class="row" style="margin-top:10px"><button class="btn sm" data-act="connect-from" data-arg="${n.id}">${I('plus', 12)}Link to another role…</button></div>
        <p class="note"><b>Delegation</b> transfers task responsibility; a <b>Channel</b> exchanges questions or critiques; <b>Subagent</b> marks private parent ownership.</p></div>`;
  }

  function tLive(n) {
    if (!isLive() || CV.archState !== 'live') return `<div class="empty-live">${I('bolt', 26)}<b style="color:var(--ink-2)">${isLive() ? 'Viewing ' + CV.archState + ' state' : 'Project not running'}</b><span style="max-width:30ch">${isLive() ? 'Switch back to Live in the top toolbar to inspect active telemetry.' : 'Start a run to inspect live traces, token spend, and send human guidance.'}</span></div>`;
    const status = vstatus(n), trace = traceOf(n), c = ctl(n, 'guide');
    return `<div class="isec"><div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="row" style="gap:10px">${st(status)}${cov(ctl(n, 'pause')[0])}</span><button class="btn sm" data-act="pausenode" ${CV.replay ? 'disabled' : ''}>${I(n.status === 'paused' ? 'play' : 'pause', 11)}${n.status === 'paused' ? 'Resume' : 'Pause'}</button></div><div style="line-height:1.45">${esc(n.task || 'Idle')}</div>
        ${status === 'attention' ? `<div class="inherit" style="margin-top:12px;background:var(--warn-soft);flex-direction:column;align-items:stretch;gap:10px;color:var(--ink)"><div class="row">${I('bell', 15)}<span><b>Approval required</b> · fetch paywalled journal source ($4.90)</span></div><div class="row"><button class="btn sm accent" data-act="approve" data-arg="yes">Approve once</button><button class="btn sm" data-act="approve" data-arg="no">Deny</button><button class="btn sm ghost" data-act="approve" data-arg="yes">Allow for session</button></div></div>` : ''}</div>
      <div class="isec"><div class="stat3"><div><div class="k">Tokens</div><div class="v">${n.tokens || '—'}</div></div><div><div class="k">Cost</div><div class="v">${n.cost || '—'}</div></div><div><div class="k">Context</div><div class="v">${n.ctx != null ? n.ctx + '%' : '—'}</div></div></div></div>
      <div class="isec"><div class="isec-h"><span class="overline">Execution trace</span>${cov(ctl(n, 'observe')[0])}</div><div class="trace">${trace.map((t, i) => `<div class="${i === trace.length - 1 && status === 'working' ? 'now' : ''}"><span class="tm">${t[0]}</span><span>${esc(t[1])}</span></div>`).join('')}</div><p class="note">${ctl(n, 'observe')[1]}.</p></div>
      <div class="isec"><div class="isec-h"><span class="overline">Human guidance</span>${cov(c[0])}</div><div class="guide"><textarea class="inp" id="guideIn" rows="2" placeholder="Steer ${esc(n.name)} (e.g. Prioritise post-2024 pilot-line data)…"></textarea><button class="btn sm primary" data-act="guide" title="Send guidance">${I('up', 12)}</button></div><p class="note">${c[1]}.</p></div>
      ${n.driver === 'native' ? `<div class="isec"><div class="isec-h"><span class="overline">Native project & session</span>${cov('full', 'Exact jump')}</div><div class="native-open">${drvIc('native', 28)}<div class="grow"><div style="font-weight:600">${esc(n.session ? n.session.app : n.app)}</div><div class="p mono truncate">${esc(n.session ? n.session.path : '~/Projects/' + P.id)}</div></div><button class="btn sm" data-act="opennative">Open ${I('ext', 12)}</button></div><dl class="sess" style="margin-top:10px"><dt>Session ID</dt><dd class="mono">${n.session ? esc(n.session.id) : '—'}</dd></dl></div>`
      : `<div class="isec"><div class="inherit">${I('code', 14)}<span>Managed directly by the Character OS harness — no external CLI/IDE session needed. Full step trace is shown above.</span></div></div>`}`;
  }

  const TRACES = {
    chief: [['18:01', 'plan  decompose brief → 4 workstreams'], ['18:08', 'tool  read_file notes/outline.md'], ['18:17', 'send  delegate → Lead Researcher'], ['18:42', 'note  you: add Chinese consortia'], ['18:44', 'plan  re-scope; 3 delegations updated']],
    researcher: [['18:44', 'recv  guide: add CATL, BYD'], ['18:45', 'tool  web.search "CATL semi-solid pilot line"'], ['18:46', 'send  delegate → Web Harvester'], ['18:49', 'tool  vector.query prior notes'], ['18:52', 'think weighing source reliability']],
    verifier: [['18:50', 'tool  web.search "yield 85% solid-state"'], ['18:52', 'tool  browser.open journal.example/…'], ['18:52', 'wait  paywall — requires approval ($4.90)']],
    harvester: [['18:46', 'spawn subagent harvest · SES'], ['18:46', 'spawn subagent harvest · SEC'], ['18:50', 'tool  browser.extract 11/17 sites'], ['18:52', 'tool  fs.write corpus/batch-4.jsonl']],
    analyst: [['18:40', 'tool  python  df.merge(yields, costs)'], ['18:46', 'tool  python  normalise(kWh)'], ['18:51', 'tool  fs.write data/dataset_v1.csv'], ['18:52', 'think checking outliers (row 14)']],
    engineer: [['18:30', 'tool  shell  npm run dev'], ['18:41', 'tool  fs.edit viz/yield-curve.tsx'], ['18:49', 'pause requested by you']]
  };
  const traceOf = n => TRACES[n.id] || TRACES[n.role] || [['18:48', `plan  ${n.task || 'idle'}`], ['18:51', `tool  ${(n.tools[0] && CO.tool(n.tools[0]).name) || 'think'}`], ['18:52', 'think evaluating next step']];

  function inspEdge(e) {
    const a = node(e.a), b = node(e.b);
    const evs = P.events.map(evObj).filter(x => (x.from === e.a && x.to === e.b) || (x.from === e.b && x.to === e.a));
    return `<div class="insp-head"><div class="insp-title"><span class="av lg" style="width:38px"><span class="rk" style="width:26px">${relGlyph(e.kind)}</span></span><div class="grow"><h3>${KIND[e.kind]}</h3><div class="s truncate">${esc(a.name)} ${e.kind === 'comm' ? '⇄' : '→'} ${esc(b.name)}</div></div><button class="ib sm" data-act="insp-close">${I('x', 14)}</button></div></div>
      <div class="ibody" id="ibody"><div class="isec"><div class="inherit">${I(e.kind === 'delegate' ? 'arrow' : e.kind === 'comm' ? 'msg' : 'branch', 15)}<span>${e.kind === 'delegate' ? `<b>${esc(a.name)}</b> delegates bounded tasks to <b>${esc(b.name)}</b> and receives structured completion reports.` : e.kind === 'comm' ? `<b>${esc(a.name)}</b> and <b>${esc(b.name)}</b> exchange peer messages or critiques without transferring task ownership.` : `<b>${esc(b.name)}</b> is a private subagent owned by <b>${esc(a.name)}</b>.`}</span></div></div>
        ${e.kind !== 'own' ? `<div class="isec"><div class="frow"><span class="lbl">Relation semantic</span>${seg('eKind', [{ v: 'delegate', label: 'Delegation' }, { v: 'comm', label: 'Channel' }], e.kind, 'xs', true)}</div><div class="frow"><span class="lbl">Rate limit</span><select class="sel"><option>Unlimited</option><option>10 / min</option><option>2 / min</option></select></div><div class="frow"><span class="lbl">Payload scope</span><select class="sel"><option>Task-scoped</option><option>Summaries only</option><option>Full thread</option></select></div><div class="frow"><span class="lbl">Human gate</span>${CO.u.tgl(false, 'todo', 'Per-edge approval gate')}</div></div>` : ''}
        <div class="isec"><div class="isec-h"><span class="overline">Recorded messages · ${evs.length}</span></div>${evs.slice(-4).reverse().map(x => `<div style="padding:6px 0"><div class="row" style="gap:6px;font-size:11.5px"><span class="mono faint">${fmt(x.t)}</span><span class="chip k-${x.kind}">${x.kind}</span></div><div class="mute" style="margin-top:2px">${esc(x.text)}</div></div>`).join('') || '<div class="faint">No traffic across this link yet</div>'}</div>
        ${e.kind !== 'own' ? `<div class="isec"><button class="btn danger sm" data-act="relremove">${I('x', 12)}Remove relation</button></div>` : ''}</div>`;
  }
  SET.eKind = v => { const e = P.edges.find(x => x.id === CV.sel.id); if (!e) return; e.kind = v; e.bidir = v === 'comm'; buildEdges(); renderInsp(false); pend('Changed relation semantic'); };

  function inspProject() {
    const real = P.nodes.filter(n => !n.sub), by = l => real.filter(n => n.layer === l).length;
    return `<div class="insp-head"><div class="insp-title"><span class="av lg">${I('arch', 18)}</span><div class="grow"><h3 class="truncate">${esc(P.name)}</h3><div class="s">${esc(P.origin)}</div></div><button class="ib sm" data-act="insp-close">${I('x', 14)}</button></div><div class="row">${CO.u.state(P.state)}<span class="chip line num">rev ${P.rev}</span></div></div>
      <div class="ibody" id="ibody" style="padding-top:4px"><div class="isec"><div class="isec-h"><span class="overline">Project brief</span></div><div style="line-height:1.5">${esc(P.brief)}</div></div>
      <div class="isec"><div class="isec-h"><span class="overline">Execution mode</span></div>${seg('pMode', [{ v: 'automatic', label: 'Automatic' }, { v: 'template', label: 'Template' }, { v: 'manual', label: 'Manual' }], P.mode, 'full xs', true)}
        <div class="frow" style="margin-top:8px"><span class="lbl">Pre-confirm architecture</span>${CO.u.tgl(P.preconfirm, 'preconfirm')}</div>
        <p class="note">${{ automatic: 'Orchestrator designs and adapts the topology autonomously. Runs without step-by-step confirmation unless Pre-confirm is enabled.', template: 'Starts from a reusable blueprint; slots bind to concrete roles without structural drift.', manual: 'Strict manual topology — only roles and relations you wire exist.' }[P.mode]}</p></div>
      <div class="isec"><div class="isec-h"><span class="overline">Layer & driver mix</span></div><div class="stat3"><div><div class="k">L1</div><div class="v">${by(1)}</div></div><div><div class="k">L2</div><div class="v">${by(2)}</div></div><div><div class="k">L3</div><div class="v">${by(3)}</div></div></div><div style="margin-top:12px" class="row">${CO.u.mixbar(P.nodes)}<span class="faint" style="font-size:11px">Native · Prog · API</span></div></div>
      <div class="isec"><div class="isec-h"><span class="overline">Project budget</span><span class="num mute">$${P.budget.used.toFixed(2)} / $${P.budget.cap}</span></div><div class="meter"><i style="width:${Math.min(100, P.budget.used / P.budget.cap * 100)}%"></i></div></div>
      <div class="isec"><div class="isec-h"><span class="overline">Revision log</span></div><div class="tl">${P.revisions.slice(0, 4).map(v => `<div class="ev ${v.by.startsWith('You') ? 'you' : ''}"><div class="row" style="gap:6px"><b class="num">rev ${v.rev}</b><span class="faint">${v.at}</span></div><div class="mute">${esc(v.text)}</div></div>`).join('')}</div></div></div>`;
  }

  document.addEventListener('change', e => {
    const k = e.target.dataset.change; if (!k || !CV.sel || !P) return; const n = node(CV.sel.id); if (!n) return;
    if (k === 'model') { n.model = e.target.value; const m = CO.model(n.model); n.tier = Math.min(n.tier, m.tiers - 1); touch(n, 'model'); pend(`${n.name} model → ${m.name}`); }
    if (k === 'fallback') n.fb = e.target.value;
    if (k === 'addtool' && e.target.value) { n.tools.push(e.target.value); touch(n, '+tool'); pend(`${n.name} bound ${CO.tool(e.target.value).name}`); }
  });

  /* ---------- dock (comms + historical replay) ---------- */
  function bindDockHover() {
    dockEl.addEventListener('mouseover', e => {
      const m = e.target.closest('.msg'); const ev = m ? P.events[+m.dataset.arg] : null;
      const ed = ev ? edgeBetween(ev[1], ev[2]) : null, id = ed ? ed.id : null;
      if (id !== msgEdge) { msgEdge = id; applyFocus(); id ? showEdgeLabel(id) : hideEdgeLabel(); }
    });
    dockEl.addEventListener('mouseleave', () => { if (msgEdge) { msgEdge = null; applyFocus(); hideEdgeLabel(); } });
  }
  function renderDock() {
    if (!dockEl) return; const open = CV.dock, last = P.events.length ? evObj(P.events[P.events.length - 1]) : null;
    dockEl.dataset.open = open;
    dockEl.innerHTML = `<div class="dock-bar"><div class="dock-tabs"><button data-act="dtab" data-arg="comms" aria-selected="${CV.dockTab === 'comms'}">${I('msg', 13)}Comms${P.events.length ? `<span class="faint num">${P.events.length}</span>` : ''}</button><button data-act="dtab" data-arg="replay" aria-selected="${CV.dockTab === 'replay'}">${I('history', 13)}Replay</button></div>
      <div class="ticker truncate">${last ? `<span class="mono">${fmt(last.t)}</span><b style="font-weight:560;color:var(--ink-2)">${esc(nameOf(last.from))} → ${esc(nameOf(last.to))}</b><span class="truncate">${esc(last.text)}</span>` : '<span class="faint">No runtime events yet</span>'}</div>
      ${isLive() && !CV.replay ? `<span class="chip ok"><span class="sd working" style="width:6px;height:6px"></span>Streaming</span>` : ''}<button class="ib sm" data-act="dock" data-tip="${open ? 'Collapse dock' : 'Expand dock'}" data-tip-pos="b">${I(open ? 'cd' : 'cu', 14)}</button></div>
      <div class="dock-body">${CV.dockTab === 'replay' ? replayHTML() : commsHTML()}</div>`;
    thumbs(dockEl);
  }
  function commsHTML() {
    if (!P.events.length) return `<div class="empty">${I('msg', 22)}<b style="color:var(--ink-2)">No runtime traffic yet</b><span>Delegations, peer queries, reports and human guidance stream here during execution.</span></div>`;
    const G = { delegate: ['delegate', 'spawn'], report: ['report', 'query'], guide: ['guide'], alert: ['alert'] }, T = CV.replay ? CV.replay.t : Infinity;
    const rows = P.events.map((a, i) => [evObj(a), i]).filter(([e]) => CV.filter === 'all' || (G[CV.filter] || []).includes(e.kind)).reverse();
    const cur = CV.replay ? P.events.map(evObj).filter(e => e.t <= T).pop() : null;
    return `<div class="dock-filter">${seg('dockFilter', [{ v: 'all', label: 'All' }, { v: 'delegate', label: 'Delegation' }, { v: 'report', label: 'Reports' }, { v: 'guide', label: 'Guidance' }, { v: 'alert', label: 'Alerts' }], CV.filter, 'xs')}<span class="faint" style="font-size:11.5px">Hover or click any event to trace its relation on the canvas</span></div>`
      + rows.map(([e, i]) => `<div class="msg ${e.t > T ? 'future' : ''} ${cur && cur.t === e.t ? 'on' : ''}" data-act="msg" data-arg="${i}"><span class="tm">${fmt(e.t)}</span><span class="ft">${e.from === 'you' ? '<span class="av sm" style="background:var(--accent-soft);color:var(--accent)">You</span>' : av(nameOf(e.from), 'sm')}<span class="truncate">${esc(nameOf(e.from))}</span>${I('arrow', 11)}<span class="truncate">${esc(nameOf(e.to))}</span></span><span class="chip k-${e.kind}" style="width:fit-content">${e.kind}</span><span class="tx truncate">${esc(e.text)}</span></div>`).join('');
  }
  function replayHTML() {
    if (!P.events.length) return `<div class="empty">${I('history', 22)}<b style="color:var(--ink-2)">Nothing to replay yet</b><span>Completed and live runs record every message and topology revision for time-travel scrubbing.</span></div>`;
    const end = Math.max(1, lastT()), r = CV.replay || { t: end, playing: false, speed: 30 }, pct = t => clamp(t / end * 100, 0, 100) + '%';
    return `<div class="scrub-wrap"><div class="scrub" id="scrub"><div class="tr-line"></div><div class="tr-done" id="scDone" style="width:${pct(r.t)}"></div>
      ${P.events.map(a => `<i class="tk k-${a[3]}" style="left:${pct(a[0])}" title="${fmt(a[0])} · ${esc(a[4])}"></i>`).join('')}
      ${P.revisions.filter(v => v.t > 0).map(v => `<span class="fl" style="left:${pct(v.t)}" title="${esc(v.text)}">rev ${v.rev}</span>`).join('')}
      <div class="head" id="scHead" style="left:${pct(r.t)}"></div><span class="hl" id="scLbl" style="left:${pct(r.t)}">${fmt(r.t)}</span></div></div>
      <div class="rp-ctl"><button class="btn sm ${r.playing ? '' : 'primary'}" data-act="rpplay" style="width:74px;justify-content:center">${I(r.playing ? 'pause' : 'play', 11)}${r.playing ? 'Pause' : 'Play'}</button>${seg('rpSpeed', [{ v: 12, label: '0.5×' }, { v: 30, label: '1×' }, { v: 90, label: '3×' }], r.speed, 'xs')}<div class="rp-now truncate" id="rpNow">${rpNow()}</div><span class="chip line num" id="rpT">${fmt(r.t)} / ${fmt(end)}</span><button class="btn sm ghost" data-act="live-back">Exit replay</button></div>`;
  }
  const rpNow = () => { const r = CV.replay; if (!r) return ''; const e = P.events.map(evObj).filter(x => x.t <= r.t).pop(); return e ? `<b style="color:var(--ink);font-weight:580">${esc(nameOf(e.from))} → ${esc(nameOf(e.to))}</b> · ${esc(e.text)}` : 'Run start (00:00)'; };
  function startReplayUI() { CV.dock = true; dockEl.dataset.open = 'true'; refreshReplayState(); renderDock(); renderBanner(); }
  function bindScrub() {
    dockEl.addEventListener('pointerdown', e => {
      const sc = e.target.closest('#scrub'); if (!sc || !CV.replay) return; sc.setPointerCapture(e.pointerId); CV.replay.playing = false;
      const mv = ev => { const r = sc.getBoundingClientRect(), end = Math.max(1, lastT()); CV.replay.t = clamp((ev.clientX - r.left) / r.width, 0, 1) * end; replayRefresh(); };
      mv(e); const up = () => { sc.removeEventListener('pointermove', mv); sc.removeEventListener('pointerup', up); renderDock(); };
      sc.addEventListener('pointermove', mv); sc.addEventListener('pointerup', up);
    });
  }
  function replayRefresh() {
    const r = CV.replay; if (!r) return; const end = Math.max(1, lastT()), pct = clamp(r.t / end * 100, 0, 100) + '%';
    const h = $('#scHead'); if (h) { h.style.left = pct; $('#scLbl').style.left = pct; $('#scLbl').textContent = fmt(r.t); $('#scDone').style.width = pct; $('#rpNow').innerHTML = rpNow(); $('#rpT').textContent = `${fmt(r.t)} / ${fmt(end)}`; }
    refreshReplayState(); renderBanner();
  }
  function refreshReplayState() { relayout(true); renderAllNodes(false); applyFocus(); if (CV.sel && CV.sel.type === 'node' && CV.inspTab === 'live') refreshInsp(); }
  function loopReplay() {
    cancelAnimationFrame(rpRaf); let t0 = performance.now();
    const step = now => { const r = CV.replay; if (!r || !r.playing) return; r.t = Math.min(lastT(), r.t + (now - t0) / 1000 * r.speed); t0 = now; replayRefresh(); if (r.t >= lastT()) { r.playing = false; renderDock(); return; } rpRaf = requestAnimationFrame(step); };
    rpRaf = requestAnimationFrame(step);
  }
})(window.CO);
