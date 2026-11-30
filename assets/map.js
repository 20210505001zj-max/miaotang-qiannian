(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const KIND_ZH = { core: '政权', neighbor: '周边政权', protectorate: '羁縻／都护（示意）', activity: '活动范围（示意）' };
  const PLACE_ZH = { capital: '都城', city: '城市', pass: '关隘', site: '遗址／都邑' };
  const MUTED = ['#6d7a74', '#7a7064', '#5e6b62', '#6b5e56', '#5a6570'];

  const layers = { divisions: true, rivers: true, places: true, neighbors: true };
  let svg, gRoot, gLand, gLakes, gUnits, gDiv, gRivers, gExtras, gPlaces, gLabels;
  let projection, pathGen, zoom, currentId = 'qin', width = 800, height = 520;
  let hoverId = null, selected = null;

  function MD() { return window.MAPDATA; }
  function eraColor(pid) {
    const maps = (window.DATA && window.DATA.maps) || [];
    const m = maps.find(x => x.id === pid);
    const eras = (window.DATA && window.DATA.eras) || [];
    const e = eras.find(x => x.id === ((m && m.era) || pid));
    return (e && e.color) || '#7a6a55';
  }

  function unitFill(u, pid, i) {
    if (u.color) return u.color;
    if (u.kind === 'core' || u.kind === 'activity') return eraColor(pid);
    return MUTED[i % MUTED.length];
  }

  const TWO_PI = Math.PI * 2;
  // d3-geo treats clockwise exteriors as the filled interior. Counterclockwise
  // rings invert (geoArea > 2π) and paint the clip extent. Rewind as needed.
  function rewindGeom(geom) {
    if (!geom) return geom;
    const polys = geom.type === 'Polygon' ? [geom.coordinates]
      : geom.type === 'MultiPolygon' ? geom.coordinates
      : null;
    if (!polys) return geom;
    const fixed = polys.map(rings => {
      if (!rings || !rings.length) return rings;
      return rings.map((ring, i) => {
        const a = d3.geoArea({ type: 'Polygon', coordinates: [ring] });
        const ok = i === 0 ? a < TWO_PI : a > TWO_PI;
        return ok ? ring : ring.slice().reverse();
      });
    });
    return geom.type === 'Polygon'
      ? { type: 'Polygon', coordinates: fixed[0] }
      : { type: 'MultiPolygon', coordinates: fixed };
  }
  function saneGeom(geom) {
    if (!geom) return null;
    const g = rewindGeom(geom);
    try {
      if (d3.geoArea({ type: 'Feature', geometry: g }) > TWO_PI) return null;
    } catch (e) {
      return null;
    }
    return g;
  }

  function size() {
    const el = $('#mapView');
    if (!el) return;
    const r = el.getBoundingClientRect();
    width = Math.max(320, Math.floor(r.width));
    height = Math.max(360, Math.floor(r.height));
    if (svg) {
      svg.attr('viewBox', `0 0 ${width} ${height}`);
      svg.attr('width', width).attr('height', height);
    }
  }

  function fitView(view) {
    // Use a grid of points, not a geographic polygon: d3 interpolates polygon
    // edges as geodesics, which bow out wildly under a conic projection and
    // make fitExtent shrink China to a tiny patch.
    const [x0, y0, x1, y1] = view;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      for (let j = 0; j <= 8; j++) {
        pts.push([x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * j / 8]);
      }
    }
    projection.clipExtent([[0, 0], [width, height]]);
    projection.fitExtent([[20, 28], [width - 20, height - 40]], { type: 'MultiPoint', coordinates: pts });
    pathGen = d3.geoPath(projection);
  }

  function showTip(ev, html) {
    const tip = $('#mapTip');
    if (!tip) return;
    tip.innerHTML = html;
    tip.hidden = false;
    const box = $('#mapView').getBoundingClientRect();
    const x = ev.clientX - box.left, y = ev.clientY - box.top;
    const tw = tip.offsetWidth || 160, th = tip.offsetHeight || 40;
    tip.style.left = Math.min(box.width - tw - 8, Math.max(8, x + 14)) + 'px';
    tip.style.top = Math.min(box.height - th - 8, Math.max(8, y - 12)) + 'px';
  }
  function hideTip() { const tip = $('#mapTip'); if (tip) tip.hidden = true; }

  function openInfo(title, rows) {
    const panel = $('#mapInfo');
    if (!panel) return;
    panel.hidden = false;
    panel.innerHTML = `<button type="button" class="map-info-close" id="mapInfoClose" aria-label="关闭说明">×</button>
      <h4>${esc(title)}</h4>
      ${rows.map(r => `<div class="kv"><b>${esc(r[0])}：</b>${esc(r[1])}</div>`).join('')}
      <p class="hint">本图为据史料绘制的示意图，边界与位置均为约略示意。</p>`;
    $('#mapInfoClose').onclick = () => { panel.hidden = true; selected = null; drawHighlight(); };
  }

  function drawHighlight() {
    if (!gUnits) return;
    gUnits.selectAll('path').classed('is-on', d => selected && selected.type === 'unit' && selected.id === d.id);
    if (gDiv) gDiv.selectAll('path').classed('is-on', d => selected && selected.type === 'div' && selected.id === d.id);
    if (gPlaces) gPlaces.selectAll('.map-place').classed('is-on', d => selected && selected.type === 'place' && selected.name === d.name);
  }

  function scaleBar() {
    const el = $('#mapScale');
    if (!el || !projection) return;
    const cx = width * 0.18, cy = height * 0.82;
    const inv = projection.invert([cx, cy]);
    if (!inv) { el.innerHTML = ''; return; }
    const targets = [200, 500, 1000];
    // choose a length that is 50–120 px
    let km = 500, px = 0;
    for (const t of targets) {
      const dlon = t / (111.32 * Math.cos(inv[1] * Math.PI / 180));
      const p2 = projection([inv[0] + dlon, inv[1]]);
      if (!p2) continue;
      const w = Math.abs(p2[0] - cx);
      if (w >= 48 && w <= 140) { km = t; px = w; break; }
      km = t; px = w;
    }
    if (!px || !isFinite(px)) { el.innerHTML = ''; return; }
    el.innerHTML = `<svg width="${Math.round(px) + 8}" height="22" aria-hidden="true">
      <line x1="4" y1="8" x2="${4 + px}" y2="8" stroke="currentColor" stroke-width="2"/>
      <line x1="4" y1="4" x2="4" y2="12" stroke="currentColor" stroke-width="2"/>
      <line x1="${4 + px}" y1="4" x2="${4 + px}" y2="12" stroke="currentColor" stroke-width="2"/>
      <text x="${4 + px / 2}" y="21" text-anchor="middle" font-size="11">约 ${km} 千米</text>
    </svg>`;
  }

  function legend(period) {
    const el = $('#mapLegend');
    if (!el) return;
    const items = [];
    period.units.forEach((u, i) => {
      if (u.kind === 'neighbor' && !layers.neighbors) return;
      items.push(`<span class="lg"><i style="background:${unitFill(u, currentId, i)};opacity:${u.kind === 'core' || u.kind === 'activity' ? 0.85 : 0.5}"></i>${esc(u.name)}</span>`);
    });
    el.innerHTML = items.join('');
  }

  function render(keepZoom) {
    const data = MD();
    const period = data.periods[currentId];
    if (!period) return;
    size();
    if (!keepZoom) {
      fitView(period.view);
      svg.call(zoom.transform, d3.zoomIdentity);
    }
    pathGen = d3.geoPath(projection);

    gLand.selectAll('*').remove();
    const land = saneGeom(data.land);
    if (land) {
      gLand.append('path').datum(land).attr('d', pathGen).attr('class', 'map-land');
    }

    gLakes.selectAll('*').remove();
    const lakes = (data.lakes || []).concat(data.lakesOther ? [{ name: '', geometry: data.lakesOther }] : []);
    lakes.forEach(lk => {
      const g = saneGeom(lk.geometry);
      if (!g) return;
      const p = gLakes.append('path').datum(g).attr('d', pathGen).attr('class', 'map-lake');
      if (lk.name) {
        p.append('title').text(lk.name);
        const c = d3.geoCentroid(g);
        const xy = projection(c);
        if (xy) {
          gLakes.append('text').attr('class', 'map-lake-label').attr('x', xy[0]).attr('y', xy[1]).text(lk.name);
        }
      }
    });

    gUnits.selectAll('*').remove();
    const units = period.units || [];
    units.forEach((u, i) => {
      if (u.kind === 'neighbor' && !layers.neighbors) return;
      const fill = unitFill(u, currentId, i);
      const cls = 'map-unit kind-' + u.kind + (hoverId === 'u:' + u.id ? ' is-hover' : '');
      const ug = saneGeom(u.geometry);
      if (!ug) return;
      const node = gUnits.append('path')
        .datum(Object.assign({}, u, { geometry: ug }))
        .attr('d', pathGen(ug))
        .attr('class', cls)
        .attr('fill', fill)
        .attr('data-id', u.id);
      node.on('pointerenter', function (ev) {
        hoverId = 'u:' + u.id;
        d3.select(this).classed('is-hover', true);
        showTip(ev, `<b>${esc(u.name)}</b><small>${KIND_ZH[u.kind] || ''}</small>`);
      }).on('pointermove', function (ev) {
        showTip(ev, `<b>${esc(u.name)}</b><small>${KIND_ZH[u.kind] || ''}</small>`);
      }).on('pointerleave', function () {
        hoverId = null; d3.select(this).classed('is-hover', false); hideTip();
      }).on('click', function (ev) {
        ev.stopPropagation();
        selected = { type: 'unit', id: u.id };
        drawHighlight();
        openInfo(u.name, [
          ['类型', KIND_ZH[u.kind] || u.kind],
          ['说明', u.info || '据史料绘制的示意图。']
        ]);
      });
    });

    gDiv.selectAll('*').remove();
    if (layers.divisions && period.divisions) {
      period.divisions.forEach(d => {
        const dg = saneGeom(d.geometry);
        if (!dg) return;
        gDiv.append('path').datum(Object.assign({}, d, { geometry: dg }))
          .attr('d', pathGen(dg))
          .attr('class', 'map-div')
          .on('pointerenter', function (ev) {
            d3.select(this).classed('is-hover', true);
            showTip(ev, `<b>${esc(d.name)}</b>${d.seat ? `<small>治所：${esc(d.seat)}</small>` : ''}`);
          }).on('pointermove', function (ev) {
            showTip(ev, `<b>${esc(d.name)}</b>${d.seat ? `<small>治所：${esc(d.seat)}</small>` : ''}`);
          }).on('pointerleave', function () {
            d3.select(this).classed('is-hover', false); hideTip();
          }).on('click', function (ev) {
            ev.stopPropagation();
            selected = { type: 'div', id: d.id };
            drawHighlight();
            const rows = [['类型', '地方政区（示意）']];
            if (d.seat) rows.push(['治所', d.seat]);
            rows.push(['说明', d.info || '政区范围为据史料绘出的示意图，不是精确复原。']);
            openInfo(d.name, rows);
          });
      });
    }

    gRivers.selectAll('*').remove();
    if (layers.rivers) {
      (data.rivers || []).forEach(rv => {
        gRivers.append('path').datum(rv.geometry).attr('d', pathGen).attr('class', 'map-river')
          .append('title').text(rv.name);
        // label at a mid point
        const geom = rv.geometry;
        let mid = null;
        if (geom.type === 'LineString') mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
        else if (geom.type === 'MultiLineString') {
          const longest = geom.coordinates.reduce((a, b) => a.length > b.length ? a : b);
          mid = longest[Math.floor(longest.length / 2)];
        }
        if (mid) {
          const xy = projection(mid);
          if (xy) gRivers.append('text').attr('class', 'map-river-label').attr('x', xy[0]).attr('y', xy[1] - 3).text(rv.name);
        }
      });
    }

    gExtras.selectAll('*').remove();
    (period.extras || []).forEach(ex => {
      gExtras.append('path').datum(ex.geometry).attr('d', pathGen)
        .attr('class', 'map-extra kind-' + (ex.kind || 'line'))
        .append('title').text(ex.name);
    });

    gPlaces.selectAll('*').remove();
    gLabels.selectAll('*').remove();
    if (layers.places) {
      const capitals = (period.places || []).filter(p => p.kind === 'capital' || p.kind === 'site');
      const others = (period.places || []).filter(p => p.kind !== 'capital' && p.kind !== 'site');
      function drawPlace(p, primary) {
        const xy = projection([p.lon, p.lat]);
        if (!xy) return;
        const wrap = gPlaces.append('g').datum(p).attr('class', 'map-place kind-' + p.kind + (primary ? ' primary' : ''))
          .attr('transform', `translate(${xy[0]},${xy[1]})`);
        if (p.kind === 'capital') {
          wrap.append('path').attr('d', 'M0,-6 L1.8,-2 H6 L3,1 L4,6 L0,3.2 L-4,6 L-3,1 L-6,-2 H-1.8 Z');
        } else if (p.kind === 'pass') {
          wrap.append('path').attr('d', 'M0,-5 L5,5 H-5 Z');
        } else if (p.kind === 'site') {
          wrap.append('rect').attr('x', -4).attr('y', -4).attr('width', 8).attr('height', 8).attr('transform', 'rotate(45)');
        } else {
          wrap.append('circle').attr('r', 3.2);
        }
        wrap.append('text').attr('class', 'map-place-label').attr('x', 7).attr('y', 4).text(p.name);
        wrap.on('pointerenter', function (ev) {
          d3.select(this).classed('is-hover', true);
          showTip(ev, `<b>${esc(p.name)}</b><small>${PLACE_ZH[p.kind] || ''}</small>`);
        }).on('pointermove', ev => showTip(ev, `<b>${esc(p.name)}</b><small>${PLACE_ZH[p.kind] || ''}</small>`))
          .on('pointerleave', function () { d3.select(this).classed('is-hover', false); hideTip(); })
          .on('click', function (ev) {
            ev.stopPropagation();
            selected = { type: 'place', name: p.name };
            drawHighlight();
            openInfo(p.name, [
              ['类型', PLACE_ZH[p.kind] || p.kind],
              ['说明', p.info || '位置为示意。']
            ]);
          });
      }
      others.forEach(p => drawPlace(p, false));
      capitals.forEach(p => drawPlace(p, true));
    }

    // unit labels at centroid; skip a core name when internal divisions are already labeled
    const hasDiv = !!(layers.divisions && period.divisions && period.divisions.length);
    units.forEach((u, i) => {
      if (u.kind === 'neighbor' && !layers.neighbors) return;
      if (hasDiv && u.kind === 'core') return;
      const c = d3.geoCentroid(u.geometry);
      const xy = projection(c);
      if (!xy || !isFinite(xy[0])) return;
      const cls = 'map-unit-label' + (u.kind === 'core' || u.kind === 'activity' ? ' major' : ' minor');
      const label = u.name.replace(/（[^）]*）/g, '');
      gLabels.append('text').attr('class', cls).attr('x', xy[0]).attr('y', xy[1]).text(label);
    });
    if (layers.divisions && period.divisions) {
      period.divisions.forEach(d => {
        const pt = d.label || d3.geoCentroid(d.geometry);
        const xy = projection(pt);
        if (!xy) return;
        gLabels.append('text').attr('class', 'map-div-label').attr('x', xy[0]).attr('y', xy[1]).text(d.name);
      });
    }

    legend(period);
    scaleBar();
    drawHighlight();

    const badge = $('#mapBadge');
    const m = ((window.DATA && window.DATA.maps) || []).find(x => x.id === currentId);
    if (badge) badge.textContent = (m && (m.yearLabel || m.refYearLabel)) ? (m.name + ' · ' + (m.yearLabel || m.refYearLabel) + '（示意）') : ((m ? m.name : '') + '（示意）');
  }

  function show(id) {
    if (!MD() || !MD().periods[id]) return;
    currentId = id;
    selected = null;
    const panel = $('#mapInfo');
    if (panel) panel.hidden = true;
    hideTip();
    render(false);
  }

  function resetView() {
    if (!svg) return;
    svg.transition().duration(350).call(zoom.transform, d3.zoomIdentity);
  }

  function setLayer(name, on) {
    layers[name] = on;
    render(true);
  }

  function toggleFs() {
    const wrap = $('#mapStage');
    if (!wrap) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      wrap.requestFullscreen ? wrap.requestFullscreen() : wrap.classList.add('is-fs');
    }
  }

  function init() {
    if (!window.d3 || !MD()) {
      const el = $('#mapView');
      if (el) el.innerHTML = '<p class="hint" style="padding:1.5rem">地图数据未能加载。请确认 assets/geo/mapdata.js 与 assets/vendor/d3.min.js 已随页面一并打开。</p>';
      return;
    }
    const host = $('#mapSvg');
    if (!host) return;
    size();
    svg = d3.select(host);
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'img').attr('aria-label', '互动疆域地图');
    svg.selectAll('*').remove();
    // sea already in CSS background
    gRoot = svg.append('g').attr('class', 'map-root');
    gLand = gRoot.append('g').attr('class', 'l-land');
    gUnits = gRoot.append('g').attr('class', 'l-units');
    gDiv = gRoot.append('g').attr('class', 'l-div');
    gLakes = gRoot.append('g').attr('class', 'l-lakes');
    gRivers = gRoot.append('g').attr('class', 'l-rivers');
    gExtras = gRoot.append('g').attr('class', 'l-extras');
    gPlaces = gRoot.append('g').attr('class', 'l-places');
    gLabels = gRoot.append('g').attr('class', 'l-labels');

    projection = d3.geoConicEqualArea().rotate([-105, 0]).center([0, 36]).parallels([27, 45]);
    pathGen = d3.geoPath(projection);
    zoom = d3.zoom().scaleExtent([1, 14]).on('zoom', ev => {
      gRoot.attr('transform', ev.transform);
      gRoot.classed('is-zoomed', ev.transform.k >= 1.35);
    });
    svg.call(zoom);
    svg.on('click', () => { selected = null; drawHighlight(); hideTip(); const p = $('#mapInfo'); if (p) p.hidden = true; });
    svg.on('dblclick.zoom', null);
    svg.on('dblclick', () => resetView());

    const layerBox = $('#mapLayers');
    if (layerBox) {
      layerBox.innerHTML = [
        ['divisions', '政区'],
        ['rivers', '河流'],
        ['places', '城市'],
        ['neighbors', '周边政权']
      ].map(([k, n]) => `<label><input type="checkbox" data-layer="${k}" ${layers[k] ? 'checked' : ''}> ${n}</label>`).join('');
      layerBox.addEventListener('change', e => {
        const t = e.target.closest('[data-layer]');
        if (t) setLayer(t.dataset.layer, t.checked);
      });
    }
    const zi = $('#mapZoomIn'), zo = $('#mapZoomOut'), zr = $('#mapZoomReset'), fs = $('#mapFs');
    if (zi) zi.onclick = () => svg.transition().duration(200).call(zoom.scaleBy, 1.4);
    if (zo) zo.onclick = () => svg.transition().duration(200).call(zoom.scaleBy, 1 / 1.4);
    if (zr) zr.onclick = () => resetView();
    if (fs) fs.onclick = () => toggleFs();
    document.addEventListener('fullscreenchange', () => {
      setTimeout(() => { size(); render(true); }, 80);
    });
    window.addEventListener('resize', () => {
      clearTimeout(init._rt);
      init._rt = setTimeout(() => { size(); render(true); }, 120);
    });
  }

  window.MapEngine = { init, show, resetView, setLayer, current: () => currentId };
})();
