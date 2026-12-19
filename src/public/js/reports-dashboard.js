/* =========================================================
   แดชบอร์ดรายงานสรุป (/board/reports)
   ข้อมูลจาก <script id="rpData" type="application/json">
   ทุกข้อความจากข้อมูลใส่ด้วย textContent (ชื่อทีมเป็นข้อมูลที่ผู้ใช้พิมพ์)
   ========================================================= */
(function () {
  var dataEl = document.getElementById('rpData');
  if (!dataEl) return;
  var D = JSON.parse(dataEl.textContent);

  var COLOR = { beginner: '#16A34A', intermediate: '#2563EB', advance: '#EA580C' };
  var INK = '#1E293B', INK2 = '#64748B', GRID = '#EEF2F6', TRACK = '#EEF2F6';
  var SVGNS = 'http://www.w3.org/2000/svg';

  function fmt(n, d) {
    if (n === null || n === undefined) return '—';
    return Number(n).toLocaleString('th-TH', { maximumFractionDigits: d === undefined ? 2 : d });
  }

  function svg(tag, attrs, parent) {
    var el = document.createElementNS(SVGNS, tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }

  function text(parent, x, y, str, attrs) {
    var t = svg('text', Object.assign({ x: x, y: y }, attrs || {}), parent);
    t.textContent = str;
    return t;
  }

  // ---------------- tooltip (ค่ามาก่อน ชื่อตามหลัง) ----------------
  var tip = document.getElementById('rpTip');

  function showTip(rows, x, y) {
    tip.textContent = '';
    rows.forEach(function (r, i) {
      var line = document.createElement(i === 0 ? 'b' : 'div');
      if (r.color) {
        var k = document.createElement('span');
        k.className = 'k';
        k.style.background = r.color;
        line.appendChild(k);
      }
      line.appendChild(document.createTextNode(r.text));
      tip.appendChild(line);
    });
    tip.style.display = 'block';
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var left = Math.min(x + 14, window.innerWidth - w - 8);
    var top = y + 14 + h > window.innerHeight ? y - h - 10 : y + 14;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }

  function hideTip() { tip.style.display = 'none'; }

  // hover + keyboard focus บน mark เดียวกัน
  function bindTip(el, rowsFn) {
    el.setAttribute('tabindex', '0');
    el.addEventListener('pointermove', function (e) { showTip(rowsFn(), e.clientX, e.clientY); });
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('focus', function () {
      var r = el.getBoundingClientRect();
      showTip(rowsFn(), r.left + r.width / 2, r.top + r.height / 2);
    });
    el.addEventListener('blur', hideTip);
  }

  function niceMax(v) {
    if (v <= 5) return 5;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * p >= v) return steps[i] * p;
    return 10 * p;
  }

  // ---------------- 1. ทีมแยกรุ่น (segmented bar) ----------------
  (function () {
    var box = document.getElementById('chartTiers');
    if (!box) return;
    var total = D.overview.reduce(function (a, o) { return a + o.teams; }, 0);
    if (!total) { box.textContent = 'ยังไม่มีทีม'; return; }
    D.overview.forEach(function (o) {
      if (!o.teams) return;
      var share = o.teams / total;
      var seg = document.createElement('div');
      seg.style.flex = String(o.teams);
      seg.style.background = COLOR[o.tier];
      seg.setAttribute('aria-label', o.label + ' ' + o.teams + ' ทีม (' + Math.round(share * 100) + '%)');
      box.appendChild(seg);
      // ตัวเลขใน block เฉพาะเมื่อพอดี — ไม่พอก็ไปอยู่ใน tooltip/ตาราง
      var label = document.createElement('span');
      label.textContent = o.teams + ' ทีม';
      seg.appendChild(label);
      if (label.offsetWidth + 16 > seg.offsetWidth) seg.removeChild(label);
      bindTip(seg, function () {
        return [
          { text: o.teams + ' ทีม · ' + Math.round(share * 100) + '%' },
          { text: o.label, color: COLOR[o.tier] },
        ];
      });
    });
  })();

  // ---------------- 2. การสมัครสะสม (line + crosshair) ----------------
  (function () {
    var box = document.getElementById('chartRegs');
    var rows = D.registrations;
    if (!box) return;
    if (!rows.length) { box.textContent = 'ยังไม่มีข้อมูลการสมัคร'; return; }

    var W = 560, H = 220, L = 34, R = 34, T = 14, B = 26;
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'จำนวนทีมที่สมัครสะสมตามวัน' }, box);
    var t0 = Date.parse(rows[0].date), t1 = Date.parse(rows[rows.length - 1].date);
    var span = Math.max(t1 - t0, 1);
    var ymax = niceMax(rows[rows.length - 1].cumulative);
    function X(d) { return rows.length === 1 ? (L + W - R) / 2 : L + ((Date.parse(d) - t0) / span) * (W - L - R); }
    function Y(v) { return T + (1 - v / ymax) * (H - T - B); }

    // ขีดแกนเป็นเลขกลม: แบ่ง 5 ช่องถ้าลงตัว ไม่งั้น 4 ช่อง
    var nTicks = ymax % 5 === 0 ? 5 : 4;
    for (var i = 0; i <= nTicks; i++) {
      var v = (ymax / nTicks) * i;
      svg('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: GRID, 'stroke-width': 1 }, s);
      text(s, L - 6, Y(v) + 4, fmt(v, 0), { 'text-anchor': 'end' });
    }
    var thai = function (d) {
      var p = d.split('-');
      return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
    };
    text(s, X(rows[0].date), H - 6, thai(rows[0].date), { 'text-anchor': 'start' });
    if (rows.length > 1) text(s, X(rows[rows.length - 1].date), H - 6, thai(rows[rows.length - 1].date), { 'text-anchor': 'end' });

    var pts = rows.map(function (r) { return [X(r.date), Y(r.cumulative)]; });
    // ขั้นบันได: ยอดสะสมคงที่จนถึงวันถัดไปที่มีคนสมัคร
    var d = 'M' + pts[0][0] + ' ' + pts[0][1];
    for (var j = 1; j < pts.length; j++) d += ' H' + pts[j][0] + ' V' + pts[j][1];
    svg('path', { d: d + ' V' + Y(0) + ' H' + pts[0][0] + ' Z', fill: '#2563EB', 'fill-opacity': 0.1 }, s);
    svg('path', { d: d, fill: 'none', stroke: '#2563EB', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, s);
    var last = pts[pts.length - 1];
    svg('circle', { cx: last[0], cy: last[1], r: 4, fill: '#2563EB', stroke: '#fff', 'stroke-width': 2 }, s);
    text(s, last[0] + 8, last[1] + 4, fmt(rows[rows.length - 1].cumulative, 0) + ' ทีม', { class: 'rp-strong' });

    var cross = svg('line', { y1: T, y2: H - B, stroke: INK2, 'stroke-width': 1, visibility: 'hidden' }, s);
    var dot = svg('circle', { r: 4, fill: '#2563EB', stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' }, s);
    var hit = svg('rect', { x: L, y: T, width: W - L - R, height: H - T - B, fill: 'transparent', tabindex: 0, 'aria-label': 'เลื่อนเพื่อดูยอดสะสมแต่ละวัน' }, s);

    function at(idx, cx, cy) {
      var r = rows[idx];
      cross.setAttribute('x1', pts[idx][0]); cross.setAttribute('x2', pts[idx][0]);
      cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', pts[idx][0]); dot.setAttribute('cy', pts[idx][1]);
      dot.setAttribute('visibility', 'visible');
      showTip([
        { text: 'สะสม ' + r.cumulative + ' ทีม' },
        { text: thai(r.date) + ' · สมัครวันนั้น ' + r.total + ' ทีม' },
        { text: 'Beginner ' + r.beginner, color: COLOR.beginner },
        { text: 'Intermediate ' + r.intermediate, color: COLOR.intermediate },
        { text: 'Advance ' + r.advance, color: COLOR.advance },
      ], cx, cy);
    }
    function nearest(clientX) {
      var b = s.getBoundingClientRect();
      var x = ((clientX - b.left) / b.width) * W;
      var best = 0;
      pts.forEach(function (p, k) { if (Math.abs(p[0] - x) < Math.abs(pts[best][0] - x)) best = k; });
      return best;
    }
    var cur = rows.length - 1;
    hit.addEventListener('pointermove', function (e) { cur = nearest(e.clientX); at(cur, e.clientX, e.clientY); });
    hit.addEventListener('pointerleave', function () { hideTip(); cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
    hit.addEventListener('focus', function () { var b = s.getBoundingClientRect(); at(cur, b.left + b.width / 2, b.top + 20); });
    hit.addEventListener('blur', function () { hideTip(); cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
    hit.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      cur = Math.max(0, Math.min(rows.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)));
      var b = s.getBoundingClientRect();
      at(cur, b.left + (pts[cur][0] / W) * b.width, b.top + 20);
    });
  })();

  // ---------------- 3. คะแนนรายทีม (strip plot แยกแถวต่อรุ่น) ----------------
  (function () {
    var box = document.getElementById('chartScores');
    if (!box) return;
    var W = 1100, L = 130, R = 80, rowH = 92, T = 4;
    var H = T + rowH * D.tiers.length + 4;
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'คะแนนที่ดีที่สุดของแต่ละทีม แยกตามรุ่น' }, box);

    D.tiers.forEach(function (tier, i) {
      var o = D.overview[i];
      var list = D.scores[tier] || [];
      var max = o.maxScore || Math.max.apply(null, list.map(function (x) { return x.best; }).concat([1]));
      var y = T + i * rowH + rowH / 2;
      function X(v) { return L + (Math.max(0, Math.min(v, max)) / max) * (W - L - R); }

      svg('circle', { cx: 6, cy: y - 4, r: 4, fill: COLOR[tier] }, s);
      text(s, 16, y, o.label, { class: 'rp-strong' });
      text(s, 16, y + 15, list.length + ' ทีม');

      svg('line', { x1: L, x2: W - R, y1: y, y2: y, stroke: TRACK, 'stroke-width': 1 }, s);
      // ปลายแถบ: 0 ทางซ้าย, คะแนนเต็มทางขวา — อยู่นอกพื้นที่จุด จึงไม่ทับกัน
      text(s, L - 10, y + 4, '0', { 'text-anchor': 'end' });
      text(s, W - R + 10, y + 4, 'เต็ม ' + fmt(max), { 'text-anchor': 'start' });

      if (o.avg !== null && list.length) {
        svg('line', { x1: X(o.avg), x2: X(o.avg), y1: y - 30, y2: y + 28, stroke: INK2, 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, s);
        text(s, X(o.avg), y + 41, 'เฉลี่ย ' + fmt(o.avg), { 'text-anchor': 'middle' });
      }

      // จุดที่ทับกัน → เลื่อนขึ้น/ลงสลับกัน (คะแนนอ่านจากแกนนอนเท่านั้น)
      var placed = [];
      list.slice().sort(function (a, b) { return a.best - b.best; }).forEach(function (x) {
        var cx = X(x.best), off = 0, k = 0;
        var clash = function (dy) {
          return placed.some(function (p) { return Math.abs(p[0] - cx) < 11 && Math.abs(p[1] - dy) < 11; });
        };
        while (clash(off) && k < 8) { k++; off = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 9; }
        placed.push([cx, off]);
        var g = svg('g', { class: 'rp-mark', 'aria-label': x.name + ' ' + x.best + ' คะแนน อันดับ ' + x.rank }, s);
        svg('circle', { cx: cx, cy: y + off, r: 12, fill: 'transparent' }, g);
        svg('circle', { cx: cx, cy: y + off, r: 5, fill: COLOR[tier], stroke: '#fff', 'stroke-width': 2 }, g);
        bindTip(g, function () {
          return [
            { text: fmt(x.best) + ' คะแนน' },
            { text: 'อันดับ ' + x.rank + ' · ' + x.name, color: COLOR[tier] },
            { text: (x.institution || '') + (x.time ? ' · เวลา ' + x.time : '') },
          ];
        });
      });
      if (!list.length) text(s, (L + W - R) / 2, y - 8, 'ยังไม่มีคะแนน', { 'text-anchor': 'middle' });
    });
  })();

  // ---------------- 4. ผลแต่ละภารกิจ (แถบแนวนอน) ----------------
  document.querySelectorAll('[data-missions]').forEach(function (box) {
    var tier = box.getAttribute('data-missions');
    var list = D.missions[tier] || [];
    if (!list.length || !list[0].rounds) { box.textContent = 'ยังไม่มีคะแนนในรุ่นนี้'; return; }
    var wrap = document.createElement('div');
    wrap.style.cssText = 'display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) 48px;gap:6px 12px;align-items:center';
    list.forEach(function (m) {
      var lbl = document.createElement('div');
      lbl.style.cssText = 'font-size:12px;color:' + INK + ';line-height:1.35';
      lbl.textContent = m.mission + '. ' + m.name;
      var track = document.createElement('div');
      track.className = 'rp-mark';
      track.style.cssText = 'position:relative;height:24px;display:flex;align-items:center';
      var bar = document.createElement('div');
      var pct = Math.max(0, Math.min(100, m.avgPct || 0));
      bar.style.cssText = 'height:14px;border-radius:0 4px 4px 0;background:' + COLOR[tier] + ';width:' + pct + '%';
      var bg = document.createElement('div');
      bg.style.cssText = 'position:absolute;left:0;right:0;top:5px;height:14px;background:' + TRACK + ';border-radius:0 4px 4px 0;z-index:-1';
      track.appendChild(bg);
      track.appendChild(bar);
      track.style.zIndex = '0';
      var val = document.createElement('div');
      val.style.cssText = 'font-size:12px;font-weight:700;color:' + INK + ';text-align:right;font-variant-numeric:tabular-nums';
      val.textContent = fmt(m.avgPct, 0) + '%';
      bindTip(track, function () {
        return [
          { text: 'เฉลี่ย ' + fmt(m.avg) + ' / ' + fmt(m.max) + ' คะแนน (' + fmt(m.avgPct, 1) + '%)' },
          { text: m.mission + '. ' + m.name, color: COLOR[tier] },
          { text: 'ได้คะแนนเต็ม ' + m.fullCount + ' จาก ' + m.rounds + ' รอบ' },
        ];
      });
      wrap.appendChild(lbl);
      wrap.appendChild(track);
      wrap.appendChild(val);
    });
    box.appendChild(wrap);
  });

  // ---------------- แท็บ (ภารกิจ / อันดับ) ----------------
  document.querySelectorAll('[data-tabs]').forEach(function (bar) {
    var tabs = Array.prototype.slice.call(bar.querySelectorAll('[role="tab"]'));
    function activate(tab) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', String(on));
        var p = document.getElementById(t.getAttribute('data-target'));
        if (p) p.hidden = !on;
      });
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { activate(t); });
      t.addEventListener('keydown', function (e) {
        var n = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length] : null;
        if (n) { e.preventDefault(); n.focus(); activate(n); }
      });
    });
  });
})();
