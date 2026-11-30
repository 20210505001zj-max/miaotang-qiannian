(function () {
  'use strict';
  const D = window.DATA;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fy = y => (y < 0 ? '前' + (-y) : String(y)) + '年';
  const SYS = Object.fromEntries(D.systems.map(s => [s.id, s]));
  const SRC = Object.fromEntries(D.sources.map(s => [s.id, s]));
  const NS = 'http://www.w3.org/2000/svg';
  const store = {
    get(k, d) { try { const v = localStorage.getItem('mtqn:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('mtqn:' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800); }

  /* ---------- theme / nav ---------- */
  const root = document.documentElement;
  root.dataset.theme = store.get('theme', window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  $('#themeBtn').addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    store.set('theme', root.dataset.theme);
    toast(root.dataset.theme === 'dark' ? '已切换：墨夜' : '已切换：宣纸');
  });
  const menuBtn = $('#menuBtn');
  const navlinks = $('#navlinks');
  function setMenu(open) {
    navlinks.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  menuBtn.addEventListener('click', () => setMenu(!navlinks.classList.contains('open')));
  $$('#navlinks a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  document.addEventListener('click', e => {
    if (navlinks.classList.contains('open') && !e.target.closest('#nav')) setMenu(false);
  });
  // OS-aware shortcut badge
  const mac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '') || (navigator.userAgentData && navigator.userAgentData.platform === 'macOS');
  const kbd = $('#searchKbd');
  if (kbd) kbd.textContent = mac ? '⌘K' : 'Ctrl K';
  $('#searchBtn').title = mac ? '搜索（⌘K）' : '搜索（Ctrl K）';
  // scroll-spy: only one active section
  const secs = $$('section.sec');
  const nlinks = $$('#navlinks a');
  let spyRaf = 0;
  function spy() {
    spyRaf = 0;
    let cur = secs[0];
    secs.forEach(s => { if (s.getBoundingClientRect().top <= innerHeight * 0.32) cur = s; });
    nlinks.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + (cur && cur.id)));
  }
  document.addEventListener('scroll', () => { if (!spyRaf) spyRaf = requestAnimationFrame(spy); }, { passive: true });
  spy();
  if ('IntersectionObserver' in window) {
    const rv = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); rv.unobserve(e.target); } }), { threshold: .08 });
    $$('.sec-head, .card').forEach(el => { el.classList.add('reveal'); rv.observe(el); });
  }

  /* ---------- stats ---------- */
  $('#stats').innerHTML = [
    [D.eras.length, '个历史时期'], [D.maps.length, '幅疆域地图'], [D.systems.length, '项制度与改革'], [D.events.length, '个关键事件'], [D.figures.length, '位关键人物'], [D.quiz.length, '道测验题']
  ].map(([n, t]) => `<div class="stat"><b data-n="${n}">${n}</b><span>${t}</span></div>`).join('');
  $$('.stat b').forEach(b => {
    const n = +b.dataset.n; if (!n) return; let i = 0;
    const step = () => { i += Math.max(1, Math.ceil(n / 24)); b.textContent = Math.min(i, n); if (i < n) requestAnimationFrame(step); };
    b.textContent = '0'; requestAnimationFrame(step);
  });

  /* ---------- org chart renderer ---------- */
  function wrap(text, max) {
    if (!text) return [];
    const parts = text.split(/(?<=·)|(?<=，)|(?<=、)/);
    const lines = []; let cur = '';
    parts.forEach(p => { if ((cur + p).length > max && cur) { lines.push(cur); cur = p; } else cur += p; });
    if (cur) lines.push(cur);
    return lines.map(l => l.replace(/[·，、]$/, ''));
  }
  function orgChart(tree, flow, mini) {
    const CW = 13.5, PAD = 16, GAP = mini ? 14 : 16, VG = mini ? 30 : 38, maxC = 11;
    let idc = 0;
    function prep(n, depth) {
      n._id = n.id || ('n' + (idc++)); n._depth = depth;
      n._lines = mini ? [] : wrap(n.d, maxC);
      const longest = Math.max(n.n.length * 1.05, ...n._lines.map(l => l.length * 0.8), 2);
      n._w = Math.max(mini ? 56 : 64, longest * CW + PAD);
      n._h = 30 + n._lines.length * 15;
      (n.c || []).forEach(c => prep(c, depth + 1));
      const cw = (n.c || []).reduce((s, c) => s + c._sw, 0) + Math.max(0, (n.c || []).length - 1) * GAP;
      n._sw = Math.max(n._w, cw);
    }
    prep(tree, 0);
    const levelH = [];
    (function lh(n) { levelH[n._depth] = Math.max(levelH[n._depth] || 0, n._h); (n.c || []).forEach(lh); })(tree);
    const levelY = []; let acc = flow && !mini ? 26 : 4;
    levelH.forEach((h, i) => { levelY[i] = acc; acc += h + VG; });
    const nodes = [];
    (function place(n, x0) {
      n._x = x0 + n._sw / 2; n._y = levelY[n._depth]; nodes.push(n);
      const cs = n.c || []; if (!cs.length) return;
      const cw = cs.reduce((s, c) => s + c._sw, 0) + (cs.length - 1) * GAP;
      let x = x0 + (n._sw - cw) / 2;
      cs.forEach(c => { place(c, x); x += c._sw + GAP; });
    })(tree, 4);
    const W = tree._sw + 8, H = acc - VG + 6;
    let s = `<svg class="org" viewBox="0 0 ${W} ${H}" width="${mini ? '100%' : Math.min(W, 920)}" ${mini ? 'preserveAspectRatio="xMidYMid meet"' : ''} xmlns="${NS}">`;
    nodes.forEach(n => (n.c || []).forEach(c => {
      const y1 = n._y + n._h, y2 = c._y, my = (y1 + y2) / 2;
      s += `<path class="edge" d="M${n._x},${y1} V${my} H${c._x} V${y2}"/>`;
    }));
    if (flow && !mini) {
      const byId = Object.fromEntries(nodes.map(n => [n._id, n]));
      flow.forEach(([a, b]) => {
        const A = byId[a], B = byId[b]; if (!A || !B) return;
        const x1 = A._x + A._w / 2 - 6, x2 = B._x - B._w / 2 + 6, y = A._y;
        s += `<path class="flow" marker-end="url(#arrow)" d="M${x1},${y} C${x1 + 20},${y - 24} ${x2 - 20},${y - 24} ${x2},${y}"/>`;
      });
    }
    nodes.forEach((n, i) => {
      const cls = 'node' + (n._depth === 0 ? ' root' : '') + (n.hl ? ' hl' : '');
      s += `<g class="${cls}" style="animation-delay:${(n._depth * 0.12 + i * 0.02).toFixed(2)}s"><rect x="${n._x - n._w / 2}" y="${n._y}" width="${n._w}" height="${n._h}" rx="8"/>`;
      s += `<text x="${n._x}" y="${n._y + 19}" text-anchor="middle">${esc(n.n)}</text>`;
      n._lines.forEach((l, k) => { s += `<text class="d" x="${n._x}" y="${n._y + 34 + k * 15}" text-anchor="middle">${esc(l)}</text>`; });
      s += '</g>';
    });
    return s + '</svg>';
  }

  /* ---------- timeline ---------- */
  const DOM = [-2070, -1046, -221, 1912], RNG = [0, 0.11, 0.27, 1];
  const toF = y => { for (let i = 0; i < 3; i++) if (y <= DOM[i + 1]) return RNG[i] + (y - DOM[i]) / (DOM[i + 1] - DOM[i]) * (RNG[i + 1] - RNG[i]); return 1; };
  const fromF = f => { for (let i = 0; i < 3; i++) if (f <= RNG[i + 1]) return Math.round(DOM[i] + (f - RNG[i]) / (RNG[i + 1] - RNG[i]) * (DOM[i + 1] - DOM[i])); return DOM[3]; };
  const TW = 1180, LX = 78, PX = TW - LX - 14, ERA_Y = 26, ERA_H = 34, LANE_Y = 92, LANE_H = 40;
  const xOf = y => LX + toF(y) * PX;
  const svg = $('#lanes');
  const EV_Y = LANE_Y + D.lanes.length * LANE_H + 14;
  const TH = EV_Y + 26;
  svg.setAttribute('viewBox', `0 0 ${TW} ${TH}`);
  let h = '';
  [-2000, -1500, -1046, -771, -500, -221, 0, 220, 500, 618, 907, 1127, 1368, 1644, 1912].forEach(y => {
    const x = xOf(y);
    h += `<g class="axis"><line x1="${x}" y1="${ERA_Y + ERA_H + 2}" x2="${x}" y2="${TH - 6}" stroke-dasharray="2 4"/><text x="${x}" y="${ERA_Y + ERA_H + 16}" text-anchor="middle">${y < 0 ? '前' + (-y) : y}</text></g>`;
  });
  D.eras.forEach(e => {
    const x1 = xOf(e.start), x2 = xOf(e.end), w = Math.max(2, x2 - x1 - 1);
    const label = w > 40 ? e.name : (w > 16 ? e.name[0] : '');
    h += `<g class="era" data-era="${e.id}"><title>${e.name}（${fy(e.start)}—${fy(e.end)}）</title><rect x="${x1}" y="${ERA_Y}" width="${w}" height="${ERA_H}" rx="4" fill="${e.color}"/><text x="${x1 + w / 2}" y="${ERA_Y + 23}" text-anchor="middle" style="font-size:${w > 40 ? 15 : 12}px">${label}</text></g>`;
  });
  (function axisBreak() {
    const xb = xOf(-221), y1 = ERA_Y - 4, y2 = TH - 6;
    let d1 = `M${xb - 7} ${y1}`, d2 = `M${xb + 7} ${y1}`;
    for (let y = y1; y < y2; y += 9) { d1 += ` l8 4.5 l-8 4.5`; d2 += ` l8 4.5 l-8 4.5`; }
    h += `<g class="axis-break" aria-label="前221年以前的时间段已压缩显示">
      <path d="${d1}"/><path d="${d2}"/>
      <text x="${xb + 16}" y="${ERA_Y + ERA_H + 30}" >前221年以前已压缩</text>
    </g>`;
  })();
  h += `<text class="lane-label" x="6" y="${ERA_Y + 22}">朝代</text>`;
  D.lanes.forEach((l, i) => {
    const y = LANE_Y + i * LANE_H;
    h += `<rect class="lane-bg" x="${LX}" y="${y}" width="${PX}" height="${LANE_H - 6}" rx="6"/><text class="lane-label" x="6" y="${y + 22}">${l.name}</text>`;
  });
  D.laneItems.forEach((it, i) => {
    const li = D.lanes.findIndex(l => l.id === it.lane), y = LANE_Y + li * LANE_H;
    const x1 = xOf(it.a), x2 = xOf(it.b), w = Math.max(4, x2 - x1 - 2);
    const lbl = it.label.length * 12.5 + 8 < w ? it.label : (it.label.length * 12.5 * 0.5 < w ? it.label.slice(0, Math.max(1, Math.floor(w / 13))) : '');
    h += `<g class="item${it.sys ? ' sys' : ''}" data-i="${i}" ${it.sys ? `data-sys="${it.sys}"` : ''}><title>${it.label}（${fy(it.a)}—${fy(it.b)}）${it.sys ? ' · 点击查看' : ''}</title><rect x="${x1 + 1}" y="${y + 3}" width="${w}" height="${LANE_H - 12}" rx="6"/><text x="${x1 + 1 + w / 2}" y="${y + 23}" text-anchor="middle">${lbl}</text>${!lbl && it.sys ? `<text class="out" x="${x1 + w + 6}" y="${y + 22}" text-anchor="start">${it.label}</text>` : ''}</g>`;
  });
  h += `<text class="lane-label" x="6" y="${EV_Y + 4}">事件</text><line x1="${LX}" y1="${EV_Y}" x2="${LX + PX}" y2="${EV_Y}" stroke="var(--line)"/>`;
  D.events.forEach((e, i) => { h += `<circle class="ev-dot" data-ev="${i}" cx="${xOf(e.y)}" cy="${EV_Y}" r="4"><title>${fy(e.y)}：${e.t}</title></circle>`; });
  h += `<g class="cursor" id="cursor"><line x1="0" y1="${ERA_Y - 6}" x2="0" y2="${TH - 4}"/><rect x="-26" y="2" width="52" height="18" rx="9"/><text id="curTxt" x="0" y="15" text-anchor="middle"></text></g>`;
  svg.innerHTML = h;

  const eraAt = y => { let best = null; D.eras.forEach(e => { if (y >= e.start && y < e.end + (e.id === 'qing' ? 1 : 0)) if (!best || e.start > best.start) best = e; }); return best; };
  let year = -221, curEra = null, playing = false;
  $('#evList').innerHTML = D.events.map((e, i) => `<li data-ev="${i}"><b>${fy(e.y)}</b><span>${esc(e.t)}</span></li>`).join('');

  function renderEra(e, y) {
    const c = $('#eraCard');
    if (!e) {
      c.innerHTML = `<div class="fade-in"><div class="era-h"><h3>过渡时期</h3><span class="yrs">${fy(y)}</span></div><p>此时处于朝代更替之间（如秦亡至汉立、新莽至东汉）。可拖动游标查看前后朝代。</p></div>`;
      return;
    }
    const eraMaps = D.maps.filter(m => m.era === e.id);
    const mapBtns = eraMaps.length ? '<div class="era-maps">' + eraMaps.map(m =>
      `<button type="button" class="map-mini" data-map="${m.id}"><img src="${m.thumb}" alt="${esc(m.name)}疆域图"><span>看${esc(m.name)}地图</span></button>`
    ).join('') + '</div>' : '';
    c.innerHTML = `<div class="fade-in"><div class="era-h"><h3 style="color:${e.color}">${e.name}</h3><span class="yrs">${e.approx ? '约' : ''}${fy(e.start)} — ${fy(e.end)}</span></div>
      <div class="cap">都城：<b>${esc(e.capital)}</b></div><p>${esc(e.summary)}</p>
      ${e.systems.length ? '<div class="tags">' + e.systems.map(s => `<button class="tag" data-sys="${s}">${SYS[s].name}</button>`).join('') + '</div>' : ''}
      ${mapBtns}</div>`;
  }
  function setYear(y, opts = {}) {
    year = Math.max(DOM[0], Math.min(DOM[3], Math.round(y)));
    const x = xOf(year);
    $('#cursor').setAttribute('transform', `translate(${x},0)`);
    $('#curTxt').textContent = year < 0 ? '前' + (-year) : year;
    $('#tlYear').textContent = fy(year);
    const e = eraAt(year);
    $('#tlEraName').textContent = e ? e.name : '更替之际';
    if (e !== curEra || opts.force) { curEra = e; renderEra(e, year); }
    $$('#lanes .item').forEach(g => { const it = D.laneItems[+g.dataset.i]; g.classList.toggle('on', year >= it.a && year < it.b + (it.b === 1912 ? 1 : 0)); });
    let evi = -1; D.events.forEach((ev, i) => { if (ev.y <= year) evi = i; });
    $$('#evList li').forEach((li, i) => li.classList.toggle('on', i === evi));
    $$('#lanes .ev-dot').forEach((d, i) => d.classList.toggle('on', i === evi));
    if (evi >= 0 && !opts.noScroll) { const li = $$('#evList li')[evi], ol = $('#evList'); ol.scrollTop = li.offsetTop - ol.offsetTop - ol.clientHeight / 2 + li.clientHeight / 2; }
    if (!opts.fromRange) $('#tlRange').value = Math.round(toF(year) * 1000);
    // keep cursor visible in horizontal scroll on mobile
    const sc = $('.lanes-scroll'); if (sc.scrollWidth > sc.clientWidth && !opts.noPan) { const px = x / TW * sc.scrollWidth; if (px < sc.scrollLeft + 40 || px > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = px - sc.clientWidth / 2; }
  }
  $('#tlRange').addEventListener('input', e => { stopPlay(); setYear(fromF(e.target.value / 1000), { fromRange: true }); });
  function svgYear(ev) { const r = svg.getBoundingClientRect(); const vx = (ev.clientX - r.left) / r.width * TW; return fromF(Math.max(0, Math.min(1, (vx - LX) / PX))); }
  let dragging = false;
  svg.addEventListener('pointerdown', ev => {
    const g = ev.target.closest('.item.sys, .ev-dot, .era');
    if (g && g.classList.contains('item')) { const it = D.laneItems[+g.dataset.i]; setYear(it.a); openSystem(g.dataset.sys); return; }
    if (g && g.classList.contains('ev-dot')) { stopPlay(); setYear(D.events[+g.dataset.ev].y); return; }
    if (g && g.classList.contains('era')) { stopPlay(); const e = D.eras.find(x => x.id === g.dataset.era); setYear(e.start); return; }
    stopPlay(); dragging = true; svg.setPointerCapture(ev.pointerId); setYear(svgYear(ev), { noPan: true });
  });
  svg.addEventListener('pointermove', ev => { if (dragging) setYear(svgYear(ev), { noPan: true }); });
  svg.addEventListener('pointerup', () => { dragging = false; });
  $('#evList').addEventListener('click', e => { const li = e.target.closest('li'); if (li) { stopPlay(); setYear(D.events[+li.dataset.ev].y, { noScroll: true }); } });
  function stepEvent(dir) {
    stopPlay();
    const ys = D.events.map(e => e.y);
    const t = dir > 0 ? ys.find(y => y > year) : ys.slice().reverse().find(y => y < year);
    if (t != null) setYear(t);
  }
  $('#tlPrev').addEventListener('click', () => stepEvent(-1));
  $('#tlNext').addEventListener('click', () => stepEvent(1));
  let raf = 0, last = 0;
  function tick(t) {
    if (!playing) return;
    const dt = Math.min(64, t - (last || t)); last = t;
    const f = toF(year) + dt / 1000 * 0.028;
    if (f >= 1) { setYear(DOM[3]); stopPlay(); return; }
    setYear(fromF(f));
    raf = requestAnimationFrame(tick);
  }
  function startPlay() { if (year >= DOM[3]) setYear(DOM[0]); playing = true; last = 0; $('#playIcon').innerHTML = '<path d="M7 5h3v14H7zM14 5h3v14h-3z"/>'; raf = requestAnimationFrame(tick); }
  function stopPlay() { playing = false; cancelAnimationFrame(raf); $('#playIcon').innerHTML = '<path d="M8 5l11 7-11 7z"/>'; }
  $('#tlPlay').addEventListener('click', () => (playing ? stopPlay() : startPlay()));
  function isTypingTarget(el) {
    if (!el || el === document.body) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable || (el.closest && el.closest('[contenteditable="true"]'))) return true;
    return false;
  }
  function searchOpen() { return $('#search') && !$('#search').hidden; }
  const tlWrap = $('#tlWrap');
  if (tlWrap) tlWrap.addEventListener('mousedown', e => { if (!isTypingTarget(e.target)) tlWrap.focus({ preventScroll: true }); });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); return; }
    if (e.key === 'Escape') { closeModal(); closeSearch(); closeMapLb(); return; }
    if (isTypingTarget(e.target) || searchOpen() || ($('#modal') && !$('#modal').hidden)) return;
    if (e.key === '/') { e.preventDefault(); openSearch(); return; }
    const r = $('#timeline').getBoundingClientRect();
    const inView = r.top < innerHeight * 0.6 && r.bottom > innerHeight * 0.3;
    const rm = $('#maps') && $('#maps').getBoundingClientRect();
    const mapsInView = rm && rm.top < innerHeight * 0.65 && rm.bottom > innerHeight * 0.25;
    if (mapsInView && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) return;
    if (e.key === 'ArrowRight' && inView) { e.preventDefault(); stepEvent(1); }
    if (e.key === 'ArrowLeft' && inView) { e.preventDefault(); stepEvent(-1); }
    // 空格只在时间轴容器真正聚焦时播放，避免打断页面滚动或输入
    if ((e.key === ' ' || e.code === 'Space') && e.target !== document.body) {
      const wrap = $('#tlWrap') || $('#timeline');
      if (wrap && wrap.contains(e.target) && (e.target.tagName || '').toLowerCase() !== 'button' && (e.target.tagName || '').toLowerCase() !== 'input') {
        e.preventDefault();
        playing ? stopPlay() : startPlay();
      }
    }
  });
  setYear(-221, { noScroll: true, force: true });


  /* ---------- 疆域地图 ---------- */
  const MAPS = D.maps;
  const CMP_MAP = { '西周': 'xizhou', '战国': 'zhanguo', '秦': 'qin', '西汉': 'xihan', '东汉': 'donghan', '魏晋南北朝': 'nanbei', '隋': 'sui', '唐': 'tang', '北宋': 'beisong', '南宋': 'nansong', '元': 'yuan', '明': 'ming', '清': 'qing' };
  let mapIdx = MAPS.findIndex(m => m.id === 'qin');
  if (mapIdx < 0) mapIdx = 0;
  $('#mapRange').max = String(MAPS.length - 1);
  $('#mapChips').innerHTML = MAPS.map((m, i) => `<button type="button" role="tab" data-mi="${i}" aria-selected="false">${esc(m.name)}</button>`).join('');

  function mapCaptionHTML(m, { heading } = {}) {
    return `${heading ? `<h4>${esc(m.name)}疆域示意图</h4>` : ''}
      <div class="kv"><b>示意年代：</b>${esc(m.yearLabel || m.years)}</div>
      <div class="kv"><b>起止：</b>${esc(m.years)}</div>
      <div class="kv"><b>都城：</b>${esc(m.capital)}</div>
      <div class="kv"><b>疆域要点：</b>${esc(m.extent)}</div>
      <div class="kv"><b>地方行政：</b>${esc(m.admin)}</div>
      <div class="maps-src">本图为据公开史料自行绘制的互动示意图，边界、政区与地点均为约略示意，并非精确复原。海岸线、河流、湖泊依据 Natural Earth 公有领域数据简化绘制。文字上参考谭其骧主编《中国历史地图集》的年代与政区设置，但没有描摹或翻绘该图集原图。</div>`;
  }
  function renderMap() {
    const m = MAPS[mapIdx]; if (!m) return;
    $('#mapName').textContent = m.name;
    $('#mapYears').textContent = m.years;
    if (window.MapEngine) MapEngine.show(m.id);
    $('#mapCap').innerHTML = mapCaptionHTML(m, { heading: true });
    $('#mapRange').value = String(mapIdx);
    $$('#mapChips button').forEach((b, i) => {
      const on = i === mapIdx;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const chip = $$('#mapChips button')[mapIdx];
    if (chip && chip.scrollIntoView) chip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }
  function showMap(id, opts = {}) {
    const i = typeof id === 'number' ? id : MAPS.findIndex(m => m.id === id);
    if (i < 0) return;
    mapIdx = i;
    renderMap();
    if (opts.scroll !== false) {
      const el = $('#maps');
      if (el) el.scrollIntoView({ behavior: opts.instant ? 'auto' : 'smooth', block: 'start' });
    }
    if (opts.hash !== false) {
      const h = '#map-' + MAPS[mapIdx].id;
      if (location.hash !== h) history.replaceState(null, '', h);
    }
  }
  function closeMapLb() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  if (window.MapEngine) MapEngine.init();
  window.showMap = showMap;
  $('#mapChips').addEventListener('click', e => {
    const b = e.target.closest('[data-mi]'); if (!b) return;
    showMap(+b.dataset.mi, { scroll: false });
  });
  $('#mapRange').addEventListener('input', e => showMap(+e.target.value, { scroll: false }));
  $('#mapPrev').addEventListener('click', () => showMap((mapIdx + MAPS.length - 1) % MAPS.length, { scroll: false }));
  $('#mapNext').addEventListener('click', () => showMap((mapIdx + 1) % MAPS.length, { scroll: false }));
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-map]');
    if (!b) return;
    e.preventDefault();
    showMap(b.dataset.map);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (isTypingTarget(e.target) || searchOpen() || ($('#modal') && !$('#modal').hidden)) return;
    const fs = document.fullscreenElement;
    const r = $('#maps') && $('#maps').getBoundingClientRect();
    const inView = r && r.top < innerHeight * 0.65 && r.bottom > innerHeight * 0.25;
    if (!fs && !inView) return;
    e.preventDefault();
    showMap(e.key === 'ArrowRight' ? (mapIdx + 1) % MAPS.length : (mapIdx + MAPS.length - 1) % MAPS.length, { scroll: false });
  });
  if (location.hash.startsWith('#map-')) {
    const id = location.hash.slice(5);
    const hit = MAPS.findIndex(m => m.id === id);
    showMap(hit >= 0 ? hit : mapIdx, { scroll: false, hash: false, instant: true });
    setTimeout(() => $('#maps').scrollIntoView({ behavior: 'auto', block: 'start' }), 80);
  } else {
    renderMap();
  }

  /* ---------- systems grid ---------- */
  const cats = ['全部', ...new Set(D.systems.map(s => s.cat))];
  let curCat = '全部';
  $('#filters').innerHTML = cats.map(c => `<button data-cat="${c}" class="${c === curCat ? 'on' : ''}">${c}</button>`).join('');
  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    curCat = b.dataset.cat; $$('#filters button').forEach(x => x.classList.toggle('on', x === b)); renderGrid();
  });
  function renderGrid() {
    $('#sysGrid').innerHTML = D.systems.filter(s => curCat === '全部' || s.cat === curCat).map((s, i) => `
      <button class="card sys fade-in" style="animation-delay:${i * 0.04}s" data-sys="${s.id}">
        <span class="s-seal">${s.seal}</span><div class="s-cat">${s.cat}</div><h3>${s.name}</h3><div class="s-dyn">${s.dyn}</div>
        <p>${esc(s.what)}</p><div class="mini">${orgChart(s.tree, null, true)}</div></button>`).join('');
  }
  renderGrid();

  /* ---------- modal ---------- */
  let lastFocus = null;
  function openSystem(id) {
    const s = SYS[id]; if (!s) return;
    stopPlay(); lastFocus = document.activeElement;
    $('#modalBody').innerHTML = `
      <div class="m-head"><div class="m-seal">${s.seal}</div><div><h2 id="mTitle">${s.name}</h2><div class="meta">${s.cat} · ${s.dyn} · ${fy(s.span[0])}—${(s.span[1] >= 1905 || s.exact) ? fy(s.span[1]) : fy(s.span[1]) + '前后'}</div></div></div>
      <div class="m-grid">
        <div class="m-block"><h4>它是什么</h4><p>${esc(s.what)}</p></div>
        <div class="m-block g"><h4>设立目的</h4><p>${esc(s.purpose)}</p></div>
        <div class="m-block j"><h4>运作与补充</h4><p>${esc(s.duty)}</p></div>
        <div class="m-block b"><h4>历史影响</h4><ul>${s.effects.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
      </div>
      <div class="m-diagram"><h4>结构示意图</h4>${orgChart(s.tree, s.flow, false)}<p class="hint swipe">结构图较宽时可左右滑动查看</p>${s.flow ? '<p class="hint" style="text-align:center">金色虚线箭头表示政令流转：中书起草 → 门下审议 → 尚书执行</p>' : ''}</div>
      <div class="m-foot"><b>相关制度：</b>${s.related.map(r => `<button class="tag" data-sys="${r}">${SYS[r].name}</button>`).join('')}</div>
      <div class="m-foot"><button class="btn" id="mGoTl">在时间轴上定位</button><button class="btn" id="mAsk">问 AI 史官</button></div>
      <div class="m-foot"><b>参考：</b>${s.src.map(k => `<a href="${SRC[k].u}" target="_blank" rel="noopener">${esc(SRC[k].t)} ↗</a>`).join(' · ')}</div>`;
    $('#modal').hidden = false; document.body.style.overflow = 'hidden';
    $('.modal-card').scrollTop = 0; $('.modal-card .close').focus();
    $('#mGoTl').onclick = () => { closeModal(); setYear(s.span[0]); $('#timeline').scrollIntoView({ behavior: 'smooth' }); };
    $('#mAsk').onclick = () => { closeModal(); $('#ai').scrollIntoView({ behavior: 'smooth' }); ask(s.name + '是什么？'); };
    if (location.hash !== '#sys-' + id) history.replaceState(null, '', '#sys-' + id);
  }
  function closeModal() {
    if ($('#modal').hidden) return;
    $('#modal').hidden = true; document.body.style.overflow = '';
    if (location.hash.startsWith('#sys-')) history.replaceState(null, '', location.pathname + location.search);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  $('#modal').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-sys]');
    if (b && !b.closest('#lanes')) { e.preventDefault(); openSystem(b.dataset.sys); }
  });
  if (location.hash.startsWith('#sys-')) setTimeout(() => openSystem(location.hash.slice(5)), 100);

  /* ---------- compare ---------- */
  const dyns = Object.keys(D.compare.rows);
  ['#cmpA', '#cmpB'].forEach((sel, k) => { $(sel).innerHTML = dyns.map(d => `<option ${d === (k ? '明' : '秦') ? 'selected' : ''}>${d}</option>`).join(''); });
  function renderCmp() {
    const a = $('#cmpA').value, b = $('#cmpB').value, A = D.compare.rows[a], B = D.compare.rows[b];
    const mapLink = name => CMP_MAP[name] ? ` <button type="button" class="map-link" data-map="${CMP_MAP[name]}">看地图</button>` : '';
    let s = `<div class="h">维度</div><div class="h">${a}${mapLink(a)}</div><div class="h">${b}${mapLink(b)}</div>`;
    D.compare.dims.forEach((d, i) => {
      const same = A[i] === B[i];
      s += `<div class="dim">${d}</div><div class="${same ? 'same' : 'diff'} fade-in">${esc(A[i])}</div><div class="${same ? 'same' : 'diff'} fade-in">${esc(B[i])}</div>`;
    });
    $('#cmpTable').innerHTML = s;
  }
  $('#cmpA').addEventListener('change', renderCmp); $('#cmpB').addEventListener('change', renderCmp);
  $('#cmpSwap').addEventListener('click', () => { const t = $('#cmpA').value; $('#cmpA').value = $('#cmpB').value; $('#cmpB').value = t; renderCmp(); });
  const presets = $('#cmpPresets');
  if (presets) {
    const mark = () => $$('#cmpPresets button').forEach(b => b.classList.toggle('on', b.dataset.ca === $('#cmpA').value && b.dataset.cb === $('#cmpB').value));
    presets.addEventListener('click', e => {
      const b = e.target.closest('[data-ca]'); if (!b) return;
      $('#cmpA').value = b.dataset.ca; $('#cmpB').value = b.dataset.cb; renderCmp(); mark();
    });
    const _rc = renderCmp;
    // mark after each render
    mark();
    $('#cmpA').addEventListener('change', mark); $('#cmpB').addEventListener('change', mark);
  }
  renderCmp();

  /* ---------- evolve lines ---------- */
  const lines = [
    { el: '#lineA', t: '主线一 · 中央与地方', sub: '趋势：中央集权不断加强', steps: [
      ['西周', '分封制：诸侯在封国内权力很大', 'fenfeng'], ['秦', '郡县制：官员由皇帝任免', 'junxian'], ['西汉', '郡国并行 → 推恩令削弱王国', 'junxian'],
      ['唐后期', '藩镇割据，中央失控', null], ['北宋', '收兵权、财权，知州+通判', 'ersong'], ['元', '行省制，开省制先河', 'xingsheng'], ['明清', '三司分权；督抚掌省，统一于中央', 'neige', 1]] },
    { el: '#lineB', t: '主线二 · 皇权与相权', sub: '趋势：相权削弱，君主专制强化', steps: [
      ['秦', '三公九卿，丞相总揽政务', 'sangong'], ['汉', '中朝、尚书台分割相权', 'sangong'], ['隋唐', '三省六部，一相变多相', 'sansheng'],
      ['北宋', '二府三司，政军财分立', 'ersong'], ['明', '1380年废丞相；内阁票拟', 'neige'], ['清', '军机处：君主专制顶峰', 'junjichu', 1]] },
    { el: '#lineC', t: '辅线 · 选官制度', sub: '趋势：从血缘世袭到考试选拔', steps: [
      ['先秦', '世卿世禄：按血缘做官', null], ['战国·秦', '军功爵制：按军功授爵', null], ['汉', '察举制：地方推荐', 'chaju'],
      ['魏晋南北朝', '九品中正制：重门第', 'jiupin'], ['隋唐—明清', '科举制：考试选官', 'keju'], ['1905', '废除科举', 'keju', 1]] }
  ];
  lines.forEach(L => {
    $(L.el).innerHTML = `<h3>${L.t}</h3><div class="sub">${L.sub}</div><ol class="steps">${L.steps.map(([a, b, s, peak]) => `<li class="${peak ? 'peak' : ''}" ${s ? `data-sys="${s}"` : ''}><b>${a}</b><span>${b}</span></li>`).join('')}</ol>`;
  });

  /* ---------- 人物志 ---------- */
  const figGrid = $('#figGrid');
  if (figGrid) {
    figGrid.innerHTML = D.figures.map(f => `
      <article class="card fig fade-in">
        <div class="f-top"><span class="f-name">${esc(f.name)}</span><span class="f-dyn">${esc(f.dyn)}</span></div>
        <div class="f-years">${esc(f.years)}</div>
        <div class="f-role">${esc(f.role)}</div>
        <p>${esc(f.deeds)}</p>
        <button class="tag" data-sys="${f.s}">相关：${esc(SYS[f.s].name)}</button>
      </article>`).join('');
  }

  /* ---------- AI 史官：本地检索 ---------- */
  const ALIAS = { '三省': 'sansheng', '六部': 'sansheng', '中书省': 'sansheng', '门下省': 'sansheng', '尚书省': 'sansheng', '科举': 'keju', '考试': 'keju', '进士': 'keju', '九品': 'jiupin', '中正': 'jiupin', '孝廉': 'chaju', '察举': 'chaju', '郡县': 'junxian', '分封': 'fenfeng', '诸侯': 'fenfeng', '宗法': 'zongfa', '嫡长子': 'zongfa', '大宗': 'zongfa', '三公': 'sangong', '九卿': 'sangong', '丞相': 'sangong', '御史': 'jiancha', '都察院': 'jiancha', '御史台': 'jiancha', '监察': 'jiancha', '行省': 'xingsheng', '腹里': 'xingsheng', '内阁': 'neige', '大学士': 'neige', '军机': 'junjichu', '军机大臣': 'junjichu', '二府': 'ersong', '三司使': 'ersong', '枢密院': 'ersong', '中书门下': 'ersong', '君主专制': 'jiquan', '中央集权': 'jiquan', '专制': 'jiquan', '集权': 'jiquan', '商鞅': 'shangyang', '军功爵': 'shangyang', '皇帝制度': 'huangdi', '郡国并行': 'junguo', '推恩令': 'junguo', '七国之乱': 'junguo', '中朝': 'zhongchao', '尚书台': 'zhongchao', '孝文帝': 'xiaowendi', '均田制': 'xiaowendi', '节度使': 'fanzhen', '藩镇': 'fanzhen', '通判': 'songdifang', '知州': 'songdifang', '王安石': 'wanganshi', '熙宁变法': 'wanganshi', '青苗法': 'wanganshi', '土司': 'tusi', '改土归流': 'tusi', '锦衣卫': 'changwei', '东厂': 'changwei', '厂卫': 'changwei', '张居正': 'zhangjuzheng', '一条鞭法': 'zhangjuzheng', '考成法': 'zhangjuzheng', '密折': 'zouzhe', '奏折': 'zouzhe', '廷寄': 'zouzhe', '总督': 'dufu', '巡抚': 'dufu', '督抚': 'dufu' };
  const STOP = /(请问|请|告诉我|一下|关于|的|了|吗|呢|吧|啊|呀|是什么|什么是|什么|怎么样|怎么|如何|为什么|为何|哪些|哪个|哪位|哪年|有没有|有哪些|介绍|讲讲|说说|解释|简单|主要|内容|一个|这个|那个|和|与|跟|及|还有|是|有|在|对|中国|古代|我|你|？|\?|，|。|！|、|\s)/g;
  const SYN = {
    '嬴政': ['秦始皇', '秦王政'], '秦始皇': ['嬴政', '秦王政'], '秦王政': ['秦始皇', '嬴政'],
    '刘彻': ['汉武帝'], '汉武帝': ['刘彻'],
    '刘邦': ['汉高祖', '汉高帝'], '汉高祖': ['刘邦'], '汉高帝': ['刘邦'],
    '刘秀': ['汉光武帝', '光武帝'], '汉光武帝': ['刘秀'], '光武帝': ['刘秀'],
    '李世民': ['唐太宗'], '唐太宗': ['李世民'],
    '武则天': ['武曌', '武后'], '武曌': ['武则天'], '武后': ['武则天'],
    '赵匡胤': ['宋太祖'], '宋太祖': ['赵匡胤'],
    '朱元璋': ['明太祖', '洪武帝'], '明太祖': ['朱元璋'],
    '朱棣': ['明成祖', '永乐帝'], '明成祖': ['朱棣'],
    '胤禛': ['雍正帝', '雍正', '清世宗'], '雍正': ['胤禛', '雍正帝'], '雍正帝': ['胤禛'],
    '玄烨': ['康熙帝', '康熙', '清圣祖'], '康熙': ['玄烨', '康熙帝'], '康熙帝': ['玄烨'],
    '弘历': ['乾隆帝', '乾隆', '清高宗'], '乾隆': ['弘历', '乾隆帝'],
    '忽必烈': ['元世祖'], '元世祖': ['忽必烈'],
    '铁木真': ['成吉思汗'], '成吉思汗': ['铁木真'],
    '杨坚': ['隋文帝'], '隋文帝': ['杨坚'],
    '元宏': ['孝文帝', '北魏孝文帝'], '孝文帝': ['元宏', '北魏孝文帝'],
    '察举': ['科举', '孝廉', '乡举里选'], '科举': ['察举', '进士科', '贡举'],
    '郡县制': ['分封制'], '分封制': ['郡县制']
  };
  function expandQuery(q) {
    let s = q;
    Object.keys(SYN).forEach(k => {
      if (s.includes(k)) SYN[k].forEach(x => { if (!s.includes(x)) s += ' ' + x; });
    });
    return s;
  }
  const docs = [];
  D.systems.forEach(s => {
    const base = s.name.replace(/（.*?）/g, '');
    const keys = [s.name, base, ...Object.keys(ALIAS).filter(k => ALIAS[k] === s.id)];
    docs.push({ sys: s.id, f: 'what', title: `${s.name}是什么？`, text: `${s.what}（时期：${s.dyn}）`, keys });
    docs.push({ sys: s.id, f: 'purpose', title: `为什么实行${s.name}？`, text: s.purpose, keys });
    docs.push({ sys: s.id, f: 'duty', title: `${s.name}怎样运作？`, text: s.duty, keys });
    docs.push({ sys: s.id, f: 'effects', title: `${s.name}有什么影响？`, text: s.effects.map((e, i) => `${'①②③④'[i]}${e}`).join('；') + '。', keys });
  });
  D.faq.forEach(q => docs.push({ sys: q.s, f: 'faq', title: q.q, text: q.a, keys: q.k }));
  D.figures.forEach(f => {
    const base = f.name.replace(/（.*?）/g, ''), inner = (f.name.match(/（(.*?)）/) || [])[1];
    const keys = [base, ...(inner ? [inner] : []), ...(f.k || [])].filter(k => k.length >= 2);
    docs.push({ sys: f.s, f: 'person', title: `${base}是谁？`, text: `${base}（${f.years}，${f.dyn}）：${f.role}。${f.deeds}`, keys });
  });
  D.eras.forEach(e => docs.push({ era: e.id, f: 'era', title: `${e.name}的政治制度`, text: `${e.name}（${e.approx ? '约' : ''}${fy(e.start)}—${fy(e.end)}，都城：${e.capital}）：${e.summary}`, keys: [e.name + '朝', e.name + '代', e.name] }));
  D.events.forEach(e => docs.push({ sys: e.s[0], f: 'event', title: `${fy(e.y)}发生了什么？`, text: `${fy(e.y)}：${e.t}。`, keys: [String(Math.abs(e.y)) + '年'] }));
  $('#kbSize').textContent = docs.length;
  const bigrams = t => { const s = t.replace(/[^\u4e00-\u9fa5a-z0-9]/gi, ''); const o = []; for (let i = 0; i < s.length - 1; i++) o.push(s.slice(i, i + 2)); return o; };
  docs.forEach(d => { d.bg = new Set(bigrams(d.title + d.title + d.text)); d.full = d.title + d.text; });
  const df = {}; docs.forEach(d => d.bg.forEach(b => { df[b] = (df[b] || 0) + 1; }));
  const idf = b => Math.log(1 + docs.length / (1 + (df[b] || 0)));
  const allKeys = [...new Set(docs.flatMap(d => d.keys))].sort((a, b) => b.length - a.length);
  const dynNames = Object.keys(D.compare.rows).concat(['汉朝', '宋朝', '唐朝', '明朝', '清朝', '秦朝', '元朝', '隋朝']);

  function retrieve(q) {
    const raw = expandQuery(q.trim());
    let rest = raw; const terms = [];
    allKeys.forEach(k => { if (k.length >= 2 && rest.includes(k)) { terms.push(k); rest = rest.split(k).join(' '); } });
    const residue = rest.replace(STOP, ' ');
    const bgs = bigrams(residue);
    const intent = /为什么|为何|目的|原因|为了/.test(raw) ? 'purpose' : /影响|作用|意义|评价|好处|坏处|弊端|积极|消极|后果/.test(raw) ? 'effects' : /怎么运作|如何运作|职责|流程|怎么选|怎样/.test(raw) ? 'duty' : /是什么|什么是|介绍|含义|定义|何时|什么时候|哪个朝代|谁/.test(raw) ? 'what' : null;
    const sysHits = new Set(terms.map(t => ALIAS[t] || (D.systems.find(s => s.name === t || s.name.replace(/（.*?）/g, '') === t) || {}).id).filter(Boolean));
    const sysTermSet = new Set(Object.keys(ALIAS).concat(D.systems.flatMap(s => [s.name, s.name.replace(/（.*?）/g, '')])));
    const specific = terms.filter(t => !sysTermSet.has(t));
    const dynChars = [];
    [['秦', '秦'], ['汉', '汉'], ['魏晋', '晋'], ['隋', '隋'], ['唐', '唐'], ['宋', '宋'], ['元', '元'], ['明', '明'], ['清', '清'], ['西周', '周']].forEach(([k, c]) => { if (raw.includes(k)) dynChars.push(c); });
    const scored = docs.map(d => {
      let sc = 0;
      terms.forEach(t => { if (d.keys.includes(t)) sc += d.f === 'era' ? 4 : (sysTermSet.has(t) ? 6 : 7.5); else if (d.full.includes(t)) sc += 2.2; });
      dynChars.forEach(c => { if (d.title.includes(c)) sc += 3; else if (d.f !== 'era' && (d.text.slice(0, 40).includes(c))) sc += 1; });
      bgs.forEach(b => { if (d.bg.has(b)) sc += idf(b); });
      if (intent && d.f === intent && sysHits.has(d.sys)) sc *= 1.7;
      if (!intent && !specific.length && d.f === 'what' && sysHits.has(d.sys)) sc *= 1.3;
      if (d.f === 'person' && /谁|人物|是哪位|生平|简介/.test(raw) && terms.some(t => d.keys.includes(t))) sc *= 2.6;
      if (d.f === 'faq') sc *= 1.15;
      if (d.f === 'event') sc *= 0.7;
      if (d.f === 'era' && terms.some(t => !d.keys.includes(t))) sc *= 0.7;
      return { d, sc };
    }).filter(x => x.sc > 0).sort((a, b) => b.sc - a.sc);
    return { terms, bgs, intent, scored, sysHits: [...sysHits] };
  }
  function answer(q) {
    const r = retrieve(q);
    const cmpWord = /区别|不同|比较|对比|异同|差别|vs|VS/.test(q);
    // two systems compare
    if (cmpWord && r.sysHits.length >= 2) {
      const [a, b] = r.sysHits.slice(0, 2).map(id => SYS[id]);
      return { title: `${a.name} vs ${b.name}`, html: `<p><b>${a.name}</b>（${a.dyn}）：${esc(a.what)}</p><p><b>${b.name}</b>（${b.dyn}）：${esc(b.what)}</p><p><b>目的对比：</b>${esc(a.purpose)} ／ ${esc(b.purpose)}</p>`, r, conf: 0.9, open: [a.id, b.id] };
    }
    const dh = dynNames.filter(n => q.includes(n)).map(n => n.replace(/朝$/, '')).map(n => n === '汉' ? '西汉' : n === '宋' ? '北宋' : n).filter((v, i, a) => a.indexOf(v) === i && D.compare.rows[v]);
    if (cmpWord && dh.length >= 2) {
      const [a, b] = dh, A = D.compare.rows[a], B = D.compare.rows[b];
      return { title: `${a}与${b}的政治制度对比`, html: '<ul>' + D.compare.dims.map((d, i) => `<li><b>${d}</b>：${esc(A[i])} ／ ${esc(B[i])}</li>`).join('') + '</ul><p>也可以在上方“朝代对比器”里查看完整表格。</p>', r, conf: 0.85, open: [] };
    }
    const top = r.scored[0];
    const mb = top ? r.bgs.filter(b => top.d.bg.has(b)).length : 0;
    // 防止“凭一两个泛词硬凑答案”：没有命中专有词时，要求覆盖大部分关键词；只命中朝代名而剩余词全不匹配时也不作答
    const weak = top && ((!r.terms.length && r.bgs.length >= 2 && mb < Math.ceil(r.bgs.length * 0.6)) || (top.d.f === 'era' && r.bgs.length >= 1 && mb === 0));
    if (!top || top.sc < 3.2 || weak) return { title: null, r, conf: 0, open: [] };
    const conf = Math.min(0.98, top.sc / (top.sc + 6));
    return { title: top.d.title, html: `<p>${esc(top.d.text)}</p>`, r, conf, open: top.d.sys ? [top.d.sys] : [], era: top.d.era, alt: r.scored.slice(1).filter(x => x.d.title !== top.d.title && x.sc > top.sc * 0.45).slice(0, 3).map(x => x.d.title) };
  }
  const log = $('#chatLog');
  function addMsg(cls, html) { const m = document.createElement('div'); m.className = 'msg ' + cls; m.innerHTML = html; log.appendChild(m); log.scrollTop = log.scrollHeight; return m; }
  function ask(q) {
    q = (q || '').trim(); if (!q) return;
    addMsg('user', esc(q));
    const typing = addMsg('bot', '<div class="typing"><span></span><span></span><span></span></div>');
    const a = answer(q);
    setTimeout(() => {
      let html;
      if (!a.title) {
        html = `<div class="q">知识库里没有找到可靠答案</div><p>这个问题超出了本站内置知识库的范围（本助手只做本地检索，不联网、也不会编造）。可以换个说法，或试试下面这些问题：</p><div class="more">${['三省六部制是什么？', '朱元璋为什么废丞相？', '军机处有什么影响？', '宋朝如何加强中央集权？'].map(x => `<button class="tag" data-ask="${x}">${x}</button>`).join('')}</div>`;
      } else {
        html = `<div class="q">${esc(a.title)}</div><div class="body"></div>
          ${a.open.length ? `<div class="more">${a.open.map(id => `<button class="tag" data-sys="${id}">打开「${SYS[id].name}」卡片</button>`).join('')}${a.era ? `<button class="tag" data-era-go="${a.era}">在时间轴上查看</button>` : ''}</div>` : (a.era ? `<div class="more"><button class="tag" data-era-go="${a.era}">在时间轴上查看</button></div>` : '')}
          ${a.alt && a.alt.length ? `<div class="more">${a.alt.map(x => `<button class="tag" data-ask="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}`;
      }
      const tok = [...a.r.terms.map(t => `<span class="tok">${esc(t)}</span>`), ...a.r.bgs.slice(0, 6).map(t => `<span class="tok">${esc(t)}</span>`)].join('');
      html += `<div class="trace">检索过程：分词 ${tok || '（无有效词）'} · 意图：${({ purpose: '目的', effects: '影响', duty: '运作', what: '定义' })[a.r.intent] || '通用'} · 候选 ${a.r.scored.length} 条 · 匹配度 ${Math.round(a.conf * 100)}%</div>`;
      typing.innerHTML = html;
      const body = $('.body', typing);
      if (body) { // streaming effect
        const tmp = document.createElement('div'); tmp.innerHTML = a.html; const full = tmp.innerHTML; const text = tmp.textContent; let i = 0;
        const step = () => { i += 4; if (i >= text.length) { body.innerHTML = full; log.scrollTop = log.scrollHeight; return; } body.textContent = text.slice(0, i); log.scrollTop = log.scrollHeight; requestAnimationFrame(step); };
        step();
      }
      log.scrollTop = log.scrollHeight;
    }, 450 + Math.random() * 350);
  }
  addMsg('bot', '<div class="q">你好，我是 AI 史官</div><p>我会在本站内置的知识库里检索答案：制度是什么、为什么设立、有什么影响、两种制度或两个朝代有何区别，都可以问。我是本地检索助手，不是联网大模型，答不上来的会直接告诉你。</p>');
  const sugg = ['三省六部制怎么分权？', '分封制和郡县制的区别', '军机处为何标志君主专制顶峰', '科举制和九品中正制有什么区别？', '推恩令是什么？', '秦始皇和汉武帝'];
  $('#chips').innerHTML = sugg.map(s => `<button type="button" data-ask="${s}">${s}</button>`).join('');
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ask]'); if (b) { ask(b.dataset.ask); return; }
    const g = e.target.closest('[data-era-go]');
    if (g) { const er = D.eras.find(x => x.id === g.dataset.eraGo); setYear(er.start); $('#timeline').scrollIntoView({ behavior: 'smooth' }); }
  });
  $('#chatForm').addEventListener('submit', e => { e.preventDefault(); const v = $('#chatInput').value; $('#chatInput').value = ''; ask(v); });

  /* ---------- quiz ---------- */
  let Q = null, lastMissed = [];
  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function deal(list) { return list.map(q => { const order = shuffle(q.o.map((_, i) => i)); return { ...q, order }; }); }
  function newQuiz(fromWrong) {
    const source = fromWrong && lastMissed.length ? lastMissed : shuffle(D.quiz).slice(0, 10);
    Q = { list: deal(source), i: 0, score: 0, answered: false, wrong: [], missed: [], retry: !!(fromWrong && lastMissed.length) };
    renderQ();
  }
  function renderQ() {
    const box = $('#quizBox');
    const total = Q.list.length;
    if (Q.i >= total) {
      if (!Q.retry) { const best = Math.max(store.get('best', 0), Q.score); store.set('best', best); }
      const best = store.get('best', 0);
      const ratio = total ? Q.score / total : 0;
      const verdict = ratio >= 0.9 ? '状元及第' : ratio >= 0.7 ? '金榜题名' : ratio >= 0.5 ? '中举有望' : '再接再厉';
      lastMissed = Q.missed.slice();
      box.innerHTML = `<div class="q-result fade-in"><div class="score">${Q.score}<small style="font-size:1.5rem"> / ${total}</small></div><div class="stamp">${verdict}</div><p>本机最高分：${best} / 10</p>
        ${Q.wrong.length ? `<p>建议复习：${[...new Set(Q.wrong)].map(s => `<button class="tag" data-sys="${s}">${SYS[s].name}</button>`).join(' ')}</p>` : '<p>全部答对，厉害！</p>'}
        <div class="q-actions" style="justify-content:center;flex-wrap:wrap;gap:.5rem">
          <button class="btn primary" id="qAgain">再来一轮</button>
          ${lastMissed.length ? '<button class="btn" id="qRetry">重练错题</button>' : ''}
        </div></div>`;
      $('#qAgain').onclick = () => newQuiz(false);
      const rq = $('#qRetry'); if (rq) rq.onclick = () => newQuiz(true);
      return;
    }
    const q = Q.list[Q.i];
    box.innerHTML = `<div class="fade-in"><div class="q-prog"><i style="width:${(Q.i / total) * 100}%"></i></div>
      <div class="q-meta"><span>第 ${Q.i + 1} / ${total} 题${Q.retry ? '（错题重练）' : ''}</span><span>得分 ${Q.score}</span></div>
      <div class="q-text">${esc(q.q)}</div>
      <div class="q-opts">${q.order.map(k => `<button data-k="${k}">${'ABCD'[q.order.indexOf(k)]}. ${esc(q.o[k])}</button>`).join('')}</div>
      <div id="qExp"></div></div>`;
    Q.answered = false;
    $$('.q-opts button', box).forEach(b => b.addEventListener('click', () => {
      if (Q.answered) return; Q.answered = true;
      const k = +b.dataset.k, ok = k === q.a;
      if (ok) Q.score++; else { Q.wrong.push(q.s); Q.missed.push(q); }
      $$('.q-opts button', box).forEach(x => { x.disabled = true; if (+x.dataset.k === q.a) x.classList.add('ok'); });
      if (!ok) b.classList.add('bad');
      $('#qExp').innerHTML = `<div class="q-exp fade-in"><b>${ok ? '✓ 回答正确' : '✗ 回答错误'}</b>　${esc(q.e)}</div>
        <div class="q-actions"><button class="btn primary" id="qNext">${Q.i === total - 1 ? '查看成绩' : '下一题 →'}</button><button class="btn" data-sys="${q.s}">查看相关制度</button></div>`;
      $('#qNext').onclick = () => { Q.i++; renderQ(); };
    }));
  }
  newQuiz();

  $('#quizTotal').textContent = D.quiz.length;

  /* ---------- sources ---------- */
  $('#srcList').innerHTML = D.sources.map(s => `<a href="${s.u}" target="_blank" rel="noopener">${esc(s.t)} ↗</a>`).join('');

  /* ---------- search ---------- */
  const SI = [
    ...D.systems.map(s => ({ k: '制度', t: s.name, d: s.what, go: () => openSystem(s.id) })),
    ...D.eras.map(e => ({ k: '朝代', t: e.name, d: e.summary, go: () => { setYear(e.start); $('#timeline').scrollIntoView({ behavior: 'smooth' }); } })),
    ...D.events.map(e => ({ k: '事件', t: fy(e.y), d: e.t, go: () => { setYear(e.y); $('#timeline').scrollIntoView({ behavior: 'smooth' }); } })),
    ...D.figures.map(f => ({ k: '人物', t: f.name, d: `${f.years}，${f.dyn}。${f.role}。${f.deeds}`, go: () => openSystem(f.s) })),
    ...D.faq.map(f => ({ k: '问答', t: f.q, d: f.a, go: () => { $('#ai').scrollIntoView({ behavior: 'smooth' }); ask(f.q); } })),
    ...D.maps.map(m => ({ k: '地图', t: m.name + '疆域图', d: m.years + '。都城：' + m.capital + '。' + m.extent + m.admin, go: () => showMap(m.id) }))
  ];
  let sres = [], ssel = 0;
  function openSearch() { $('#search').hidden = false; $('#searchInput').value = ''; doSearch(); setTimeout(() => $('#searchInput').focus(), 20); }
  function closeSearch() { $('#search').hidden = true; }
  function hl(text, q) { if (!q) return esc(text); const i = text.indexOf(q); return i < 0 ? esc(text) : esc(text.slice(0, i)) + '<mark>' + esc(q) + '</mark>' + esc(text.slice(i + q.length)); }
  function snippet(d, q) { const i = q ? d.indexOf(q) : -1; const s = Math.max(0, i - 14); return (s ? '…' : '') + d.slice(s, s + 46) + (d.length > s + 46 ? '…' : ''); }
  function doSearch() {
    const q = $('#searchInput').value.trim();
    if (!q) sres = SI.filter(x => x.k === '制度');
    else {
      const chars = [...q.replace(/\s/g, '')];
      sres = SI.map(x => { const s = x.t + x.d; let sc = 0; if (x.t.includes(q)) sc += 10; if (x.d.includes(q)) sc += 5; chars.forEach(c => { if (s.includes(c)) sc += 0.6; }); if (sc < chars.length * 0.6 + 0.1 && sc < 5) sc = 0; return { x, sc }; })
        .filter(o => o.sc > 0).sort((a, b) => b.sc - a.sc).slice(0, 20).map(o => o.x);
    }
    ssel = 0; renderSearch(q);
  }
  function renderSearch(q) {
    $('#searchRes').innerHTML = sres.length ? sres.map((x, i) => `<button class="${i === ssel ? 'on' : ''}" data-si="${i}"><span class="k">${x.k}</span><span><b>${hl(x.t, q)}</b><br><small>${hl(snippet(x.d, q), q)}</small></span></button>`).join('') : '<div class="empty">没有找到相关内容，试试问问 AI 史官？</div>';
  }
  $('#searchBtn').addEventListener('click', openSearch);
  $('#searchInput').addEventListener('input', doSearch);
  $('#searchInput').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); ssel = Math.min(sres.length - 1, ssel + 1); renderSearch($('#searchInput').value.trim()); }
    if (e.key === 'ArrowUp') { e.preventDefault(); ssel = Math.max(0, ssel - 1); renderSearch($('#searchInput').value.trim()); }
    if (e.key === 'Enter' && sres[ssel]) { e.preventDefault(); const x = sres[ssel]; closeSearch(); setTimeout(() => x.go(), 0); }
  });
  $('#searchRes').addEventListener('click', e => { const b = e.target.closest('[data-si]'); if (b) { const x = sres[+b.dataset.si]; closeSearch(); x.go(); } });
  $('#search').addEventListener('click', e => { if (e.target.closest('[data-sclose]')) closeSearch(); });

  window.__app = { setYear, openSystem, ask, answer, retrieve, showMap };
})();
