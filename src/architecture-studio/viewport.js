"use strict";
// Geometry, Bézier routing, camera, selection and minimap adapted from the approved
// design/architecture-studio/canvas.js. Operations are requests to the project controller.
// Only the viewport (never roles, authority or runtime status) is locally mutable.
window.createStudioViewport = function ({ P, CV, request, savePosition, interaction }) {
  const $ = s => document.querySelector(s);
  const $$ = (s, root) => Array.from(root.querySelectorAll(s));
  const { esc, nodeInner } = P;
  const t = (key, values) => CO.t(key, values);
  const NW = 208, NH = 88, SW = 150, SH = 34, GAPX = 250;
  const ROW = {1:0,2:230,3:460};
  const kindOf = k => t('rel.' + k);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, r) => a + (b - a) * r, ease = r => 1 - Math.pow(1 - r, 3);

  const cvEl = $('#cv'), worldEl = $('#world'), nodesEl = $('#nodes'), edgesEl = $('#edges');
  const lanes = $('#lanes'), miniEl = $('#mini'), legEl = $('#legend');
  let cam = CV.camera || {x:0,y:0,s:1}, pos = Object.create(null), nel = Object.create(null), eel = {};
  let drag = null, hover = null, hoverEdge = null, msgEdge = null;
  let miniPin = CV.mini, autofit = !CV.camera, camTw = 0, tw = 0;
  const node = id => P.nodes.find(n => n.id === id);
  const vis = () => true;
  const nameOf = id => node(id)?.name || id;
  const activeEdges = () => P.active;
  function targets(layout) {
    const tg = Object.create(null), real = P.nodes.filter(n => !n.sub && vis(n));
    if (layout === 'free') real.forEach(n => tg[n.id] = { x: n.fx, y: n.fy });
    else [1, 2, 3].forEach(l => { const a = real.filter(n => n.layer === l); a.forEach((n, i) => tg[n.id] = { x: (i - (a.length - 1) / 2) * GAPX - NW / 2, y: ROW[l] }); });
    P.nodes.filter(n => n.sub && vis(n)).forEach(n => {
      if (layout === 'free') { tg[n.id] = { x: n.fx, y: n.fy }; return; }
      const par = tg[n.sub], sibs = P.nodes.filter(x => x.sub === n.sub), i = sibs.indexOf(n); if (!par) return;
      tg[n.id] = { x: par.x + NW / 2 + (i - (sibs.length - 1) / 2) * (SW + 10) - SW / 2, y: par.y + NH + 42 };
    });
    return tg;
  }
  function seedFree() { const tg = targets('layers'); P.nodes.forEach(n => { if (n.fx == null && tg[n.id]) { n.fx = tg[n.id].x; n.fy = tg[n.id].y; } }); }
  function setPos(tg, animate, dur) {
    Object.keys(tg).forEach(id => { const n = node(id); if (!pos[id]) pos[id] = { x: tg[id].x, y: tg[id].y, w: n.sub ? SW : NW, h: n.sub ? SH : NH }; });
    if (!animate) { Object.keys(tg).forEach(id => { pos[id].x = tg[id].x; pos[id].y = tg[id].y; }); applyPos(); drawEdges(); drawMini(); return; }
    const from = {}; Object.keys(tg).forEach(id => from[id] = { x: pos[id].x, y: pos[id].y }); const t0 = performance.now(); dur = dur || 460; cancelAnimationFrame(tw);
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), e = ease(k);
      Object.keys(tg).forEach(id => { pos[id].x = lerp(from[id].x, tg[id].x, e); pos[id].y = lerp(from[id].y, tg[id].y, e); });
      applyPos(); drawEdges(); if (k < 1) tw = requestAnimationFrame(step); else drawMini();
    };
    tw = requestAnimationFrame(step);
  }
  function relayout(animate) { setPos(targets(CV.layout), animate !== false); }
  function applyPos() { Object.keys(nel).forEach(id => { const p = pos[id]; if (p) nel[id].style.transform = `translate(${p.x}px,${p.y}px)`; }); }

  /* ---------- camera ---------- */
  const cvRect = () => cvEl.getBoundingClientRect();
  function applyCam() {
    CV.camera = autofit ? null : { ...cam };
    worldEl.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`;
    cvEl.style.backgroundSize = `${22*cam.s}px ${22*cam.s}px`;
    cvEl.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
    const width=cvEl.clientWidth;
    const guide=width>=1220?Math.max(290,width*.215):27;
    lanes.style.setProperty('--lane-left',-cam.x/cam.s+'px');
    lanes.style.setProperty('--lane-width',width/cam.s+'px');
    lanes.style.setProperty('--label-x',guide/cam.s+'px');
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
    const top = 133, availH = Math.max(120,r.height-top-93);
    const availW = Math.min(r.width*.9,Math.max(680,r.width-602));
    const s = clamp(Math.min(availW/b.w,availH/b.h),.08,1);
    return {s,x:r.width/2-(b.x+b.w/2)*s,y:top+availH/2-(b.y+b.h/2)*s};
  }
  function camTo(tg, animate) {
    cancelAnimationFrame(camTw);
    if (!animate) { cam = { x: tg.x, y: tg.y, s: tg.s }; applyCam(); return; }
    const f = { ...cam }, t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / 420), e = ease(k); cam = { x: lerp(f.x, tg.x, e), y: lerp(f.y, tg.y, e), s: lerp(f.s, tg.s, e) }; applyCam(); if (k < 1) camTw = requestAnimationFrame(step); };
    camTw = requestAnimationFrame(step);
  }
  const fit = animate => { autofit = true; camTo(fitTarget(true), animate !== false); };
  function zoomAt(cx, cy, f) { const s = clamp(cam.s * f, .08, 1.8), k = s / cam.s; cam = { s, x: cx - (cx - cam.x) * k, y: cy - (cy - cam.y) * k }; applyCam(); }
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
  function applyFocus() {
    if (!cvEl) return;
    const isTransient = !!(hover || hoverEdge || msgEdge);
    const f = hover || (CV.sel && CV.sel.type === 'node' ? CV.sel.id : null);
    const se = hoverEdge || msgEdge || (CV.sel && CV.sel.type === 'edge' ? CV.sel.id : null);
    const act = activeEdges();
    const rel = new Set();
    if (hover) { rel.add(hover); P.edges.forEach(e => { if (e.a === hover) rel.add(e.b); if (e.b === hover) rel.add(e.a); }); }
    else if (se) { const e = P.edges.find(x => x.id === se); if (e) { rel.add(e.a); rel.add(e.b); } }
    else if (f) { rel.add(f); P.edges.forEach(e => { if (e.a === f) rel.add(e.b); if (e.b === f) rel.add(e.a); }); }
    const hasFocus = !!(f || se);

    Object.keys(nel).forEach(id => {
      const out = hasFocus && !rel.has(id);
      nel[id].classList.toggle('dim', out && isTransient);
      nel[id].classList.toggle('soft-dim', out && !isTransient);
      nel[id].classList.toggle('sel', !!CV.sel && CV.sel.type === 'node' && CV.sel.id === id);
      nel[id].classList.toggle('connect-src', !!(CV.connect && CV.connect.from === id));
    });
    P.edges.forEach(e => {
      const o = eel[e.id]; if (!o) return;
      const hl = (hover ? (e.a === hover || e.b === hover) : se ? se === e.id : f ? (e.a === f || e.b === f) : false) || e.ghost;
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
    const e = o.e, a = esc(nameOf(e.a)), b = esc(nameOf(e.b));
    const txt = e.kind === 'delegate' ? t('rel.edgeDelegate', { a, b }) : e.kind === 'comm' ? a+' → '+b : t('rel.edgeOwn', { a, b });
    lb.innerHTML = `<span>${I(e.kind === 'delegate' ? 'arrow' : e.kind === 'comm' ? 'msg' : 'branch', 12)}${txt}</span>`;
    lb.style.left = o.mid[0] + 'px'; lb.style.top = o.mid[1] + 'px'; lb.style.transform = `translate(-50%,-50%) scale(${1 / cam.s})`; lb.classList.add('on');
  }
  const hideEdgeLabel = () => { const lb = $('#edgeLabel'); if (lb) lb.classList.remove('on'); };


  function buildNodes() {
    for (const n of P.nodes) {
      const el = document.createElement('div');
      const status=({running:"working",working:"working",completed:"done",failed:"failed","awaiting-approval":"blocked",pending:"idle"})[n.status];
      const aiCls=n.aiTheme?(' ai-'+n.aiTheme+(n.aiAuto?' ai-is-auto':'')):'';
      el.className = 'node'+aiCls+(status?' st-'+status:'');
      el.style.width=NW+'px';el.style.height=NH+'px';
      if (n.aiTheme==='api' && n.aiHue) el.style.setProperty('--api-hue', n.aiHue);
      if (n.status) el.dataset.status=n.status;
      if (n.aiTheme) el.dataset.aiTheme=n.aiTheme;
      el.dataset.id = n.id;
      el.dataset.arg = n.id;
      el.dataset.action = "node";
      el.tabIndex = 0;
      el.setAttribute('role','button');
      el.setAttribute('aria-label', n.name);
      el.innerHTML = nodeInner(n);
      nodesEl.appendChild(el);
      nel[n.id] = el;
    }
  }
  /* ---------- minimap ---------- */
  function drawMini() {
    if (!miniEl) return; const ids = Object.keys(pos).filter(id => nel[id] && !nel[id].hidden); if (!ids.length) {miniEl.classList.add('off');return;}
    const W = 160, H = 98, b = bbox(false), pad = 54, bw = b.w + pad * 2, bh = b.h + pad * 2, k = Math.min(W / bw, H / bh), ox = (W - bw * k) / 2 - (b.x - pad) * k, oy = (H - bh * k) / 2 - (b.y - pad) * k;
    miniEl._k = { k, ox, oy };
    let h = ids.map(id => { const p = pos[id], n = node(id); return `<i class="${n.driver}" style="left:${p.x * k + ox}px;top:${p.y * k + oy}px;width:${Math.max(3, p.w * k)}px;height:${Math.max(2, p.h * k)}px"></i>`; }).join('');
    const r = cvRect(), vx = -cam.x / cam.s, vy = -cam.y / cam.s, vw = r.width / cam.s, vh = r.height / cam.s;
    const inside = vx <= b.x + 8 && vy <= b.y + 8 && vx + vw >= b.x + b.w - 8 && vy + vh >= b.y + b.h - 8;
    miniEl.classList.toggle('off', inside && !miniPin);
    h += `<div class="vp" style="left:${vx * k + ox}px;top:${vy * k + oy}px;width:${vw * k}px;height:${vh * k}px"></div>`;
    miniEl.innerHTML = h;
  }
  function bindCanvas() {
    cvEl.addEventListener('pointerdown', e => {
      if (e.button || e.target.closest('.askbar,.live-empty,.glass,.flyout,.minimap,.cv-legend,button,input')) return;
      const nd = e.target.closest('.node'), hit = e.target.closest('.edge-hit');
      interaction(true); try { cvEl.setPointerCapture(e.pointerId); } catch {} cancelAnimationFrame(camTw); hideEdgeLabel();
      if (nd && CV.editable && (CV.connect || e.target.closest('.handle'))) {
        const ghost=document.createElementNS('http://www.w3.org/2000/svg','path');
        ghost.setAttribute('class','edge ghost'); edgesEl.appendChild(ghost);
        drag={type:'connect',id:nd.dataset.id,ghost,sx:e.clientX,sy:e.clientY};
      } else if (nd) drag = { type: 'node', id: nd.dataset.id, sx: e.clientX, sy: e.clientY, moved: false, ox: pos[nd.dataset.id].x, oy: pos[nd.dataset.id].y };
      else if (hit) drag = { type: 'edge', id: hit.dataset.eid, sx: e.clientX, sy: e.clientY, moved: false };
      else { autofit = false; drag = { type: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false }; cvEl.classList.add('panning'); }
    });
    cvEl.addEventListener('pointermove', e => {
      if (!drag) return; const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 3) drag.moved = true; if (!drag.moved) return;
      if (drag.type === 'connect') {
        const r=cvRect(), p0=pos[drag.id];
        const tx=(e.clientX-r.left-cam.x)/cam.s, ty=(e.clientY-r.top-cam.y)/cam.s;
        const dx=tx-(p0.x+p0.w/2), dy=ty-(p0.y+p0.h/2);
        let d;
        if (Math.abs(dy) > Math.abs(dx) * 0.45) {
          const [x1,y1]=anchor(p0, dy >= 0 ? 'b' : 't');
          const k=Math.max(36, Math.abs(ty-y1)*0.48) * (ty >= y1 ? 1 : -1);
          d=`M${x1},${y1} C${x1},${y1+k} ${tx},${ty-k} ${tx},${ty}`;
        } else {
          const [x1,y1]=anchor(p0, dx >= 0 ? 'r' : 'l');
          const k=Math.max(34, Math.abs(tx-x1)*0.44) * (tx >= x1 ? 1 : -1);
          d=`M${x1},${y1} C${x1+k},${y1} ${tx-k},${ty} ${tx},${ty}`;
        }
        drag.ghost.setAttribute('d', d);
        const hitNode=document.elementFromPoint(e.clientX,e.clientY)?.closest('.node')?.dataset.id;
        Object.keys(nel).forEach(nid=>nel[nid].classList.toggle('target', nid!==drag.id && nid===hitNode));
        return;
      }
      if (drag.type === 'pan') { cam.x = drag.cx + dx; cam.y = drag.cy + dy; applyCam(); }
      else if (drag.type === 'node') {
        if (CV.connect) return;
        if(CV.layout!=="free"){
          if(!CV.editable)return;
          const dyWorld=dy/cam.s;
          drag.layer=clamp(Math.round((drag.oy+dyWorld)/230)+1,1,3);
          nel[drag.id].style.transform=`translate(${drag.ox}px,${drag.oy+dyWorld}px)`;
          return;
        }
        // Drag changes the graph bounds without moving the camera. Preserve the
        // current transform across the next inspector or snapshot render.
        if (autofit) { autofit = false; CV.camera = { ...cam }; }
        const n = node(drag.id), p = pos[drag.id];
        p.x = n.fx = drag.ox + dx / cam.s; p.y = n.fy = drag.oy + dy / cam.s;
        nel[drag.id].classList.add('dragging'); nel[drag.id].style.transform = `translate(${p.x}px,${p.y}px)`;
        drawEdges(); drawMini();
      }
    });
    const up = event => {
      if (!drag) return; const d = drag; drag = null; cvEl.classList.remove('panning');
      interaction(false);
      if (d.type === 'connect') {
        d.ghost.remove();
        Object.keys(nel).forEach(nid=>nel[nid].classList.remove('target'));
        if (!event) return;
        const other=document.elementFromPoint(event.clientX,event.clientY)?.closest('.node')?.dataset.id;
        if (other && other!==d.id) request("linkNodes",d.id,{to:other,x:event.clientX,y:event.clientY});
        else if (!d.moved) request("node",d.id);
      } else if (d.type === 'node') {
        nel[d.id].classList.remove('dragging');
        if(d.moved && CV.layout!=="free"){
          nel[d.id].style.transform=`translate(${d.ox}px,${d.oy}px)`;
          if(event && d.layer && d.layer!==node(d.id).layer)request("moveLayer",d.id,"L"+d.layer);
        } else if (d.moved) savePosition(d.id, node(d.id));
        else request("node", d.id);
      } else if (!d.moved) request(d.type === 'edge' ? "edge" : "clear", d.id);
    };
    cvEl.addEventListener('pointerup', up); cvEl.addEventListener('lostpointercapture', () => { if (drag) drag.moved = true; up(); });
    cvEl.addEventListener('wheel', e => {
      if (e.target.closest(".flyout,.askbar")) return;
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
      const dt = e.dataTransfer.getData('text/plain'); if (!dt.startsWith('role:')) return; e.preventDefault();
      const r = cvRect(), wx = (e.clientX - r.left - cam.x) / cam.s, wy = (e.clientY - r.top - cam.y) / cam.s;
      if (CV.editable && P.library.some(r => r.id === dt.slice(5))) request('pull', dt.slice(5), CV.layout==="free"?{fx:wx - NW/2, fy:wy - NH/2}:{layer:"L"+clamp(Math.round((wy-NH/2)/230)+1,1,3)});
    });
    miniEl.addEventListener('pointerdown', e => {
      autofit = false;
      const go = ev => { const r = miniEl.getBoundingClientRect(), m = miniEl._k; if (!m) return; const wx = ((ev.clientX - r.left) - m.ox) / m.k, wy = ((ev.clientY - r.top) - m.oy) / m.k, cr = cvRect(); cam.x = cr.width / 2 - wx * cam.s; cam.y = cr.height / 2 - wy * cam.s; applyCam(); };
      miniEl.setPointerCapture(e.pointerId); go(e);
      const mv = ev => go(ev), upm = () => { miniEl.removeEventListener('pointermove', mv); miniEl.removeEventListener('pointerup', upm); };
      miniEl.addEventListener('pointermove', mv); miniEl.addEventListener('pointerup', upm);
    });
  }
  function renderLegend() {
    if (!legEl) return;
    legEl.innerHTML = ['delegate', 'comm', 'own'].map(k => `<button type="button" class="${CV.rel[k] ? '' : 'off'}" data-action="legtoggle" data-arg="${k}" title="${esc(t('rel.legTip', { k: kindOf(k) }))}"><span class="lg">${miniGlyph(k)}</span>${esc(kindOf(k))}</button>`).join('');
  }
  function miniGlyph(k) {
    const c = { delegate: 'var(--e-delegate)', comm: 'var(--e-comm)', own: 'var(--e-own)' }[k];
    if (k === 'delegate') return `<svg viewBox="0 0 22 10"><path d="M1 5H16" stroke="${c}" stroke-width="1.6"/><path d="M15 1.8 21 5l-6 3.2z" fill="${c}"/></svg>`;
    if (k === 'comm') return `<svg viewBox="0 0 22 10"><path d="M3 5H19" stroke="${c}" stroke-width="1.6" stroke-dasharray="3.2 2.4"/><path d="M16 2l3.5 3L16 8" stroke="${c}" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return `<svg viewBox="0 0 22 10"><circle cx="3.2" cy="5" r="2.3" fill="${c}"/><path d="M7.5 5H20" stroke="${c}" stroke-width="1.9" stroke-dasharray="1.3 3.4" stroke-linecap="round"/></svg>`;
  }

  seedFree();
  setPos(targets(CV.layout), false);
  buildNodes(); buildEdges(); applyPos(); bindCanvas(); renderLegend();
  cvEl.classList.toggle("connecting", !!CV.connect);
  const resize = () => autofit ? fit(false) : applyCam();
  const observer = new ResizeObserver(resize);
  observer.observe(cvEl);
  resize();
  return {
    fit, zoomBtn,
    trace(id) { if (id!==msgEdge) {msgEdge=id;applyFocus();} },
    arrange() {
      if (CV.layout==='free') P.nodes.forEach((n,i)=>{
        const a=i*2*Math.PI/P.nodes.length, radius=Math.max(1,P.nodes.length/5);
        n.fx=Math.round(Math.sin(a)*240*radius-NW/2);
        n.fy=Math.round(230-Math.cos(a)*154*radius);
      });
      relayout(false); fit(false);
    },
    mini() { CV.mini = miniPin = !miniPin; drawMini(); },
    filter(kind) { CV.rel[kind] = !CV.rel[kind]; drawEdges(); renderLegend(); },
    layout(value) {
      CV.layout = cvEl.dataset.layout = value;
      relayout(true); fit(true);
    },
    destroy() { observer.disconnect(); cancelAnimationFrame(tw); cancelAnimationFrame(camTw); interaction(false); }
  };
};
