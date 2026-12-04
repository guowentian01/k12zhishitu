(function (global) {
  'use strict';

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  const ARM_ORDER = [
    'politics', 'morality', 'chinese', 'english', 'math',
    'physics', 'science', 'chemistry', 'biology', 'geography', 'history'
  ];

  const SUBJECT_COLORS = {
    chinese: '#F4C76A',
    english: '#FF9D6B',
    math: '#63B4FF',
    physics: '#79E4F2',
    science: '#38BDF8',
    chemistry: '#86F0BF',
    biology: '#AEE57A',
    geography: '#45C9A2',
    history: '#E5B3FF',
    politics: '#FF86AA',
    morality: '#FF6F6F'
  };

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  class StarMapEngine {
    constructor(canvas, tooltipEl, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.tooltipEl = tooltipEl;
      this.callbacks = callbacks || {};

      this.mode = 'galaxy'; // 'galaxy' | '3d'
      this.spinning = true;
      this.rotAngle = 0;
      this.subjectNames = {};

      this.nodes = [];
      this.nodeMap = new Map();
      this.edges = [];
      this.armLabels = [];
      this.orbits = [
        { r: 205, label: '小学', angle: -0.52 },
        { r: 380, label: '初中', angle: -0.52 },
        { r: 560, label: '高中', angle: -0.52 }
      ];

      this.filter = { subject: 'all', grade: 'all', domain: 'all' };
      this.selectedId = null;
      this.hoveredId = null;
      this.statusMap = new Map();

      // 2D Camera
      this.cam = { x: 0, y: 0, zoom: 0.42 };
      this.targetCam = null;

      // 3D Camera
      this.cam3d = { yaw: 0.25, pitch: 0.5, dist: 1450 };
      this.target3d = null;
      this.projected = [];

      // Interaction
      this.isDragging = false;
      this.dragMoved = false;
      this.dragStart = { x: 0, y: 0 };
      this.camStart = { x: 0, y: 0, yaw: 0, pitch: 0 };

      // Subtle distant background stardust
      this.bgStars = Array.from({ length: 180 }, (_, i) => ({
        x: hashStr('bx' + i),
        y: hashStr('by' + i),
        r: 0.4 + hashStr('br' + i) * 0.9,
        phase: hashStr('bp' + i) * Math.PI * 2,
        speed: 0.35 + hashStr('bs' + i) * 1.1
      }));

      this._bindEvents();
      this._resize();
      this._startLoop();
    }

    setMode(mode) {
      if (this.mode === mode) return;
      this.mode = mode;
      this.fitView(false);
    }

    setSpinning(val) {
      this.spinning = !!val;
    }

    loadUniverse(allTopics, allDeps, subjectNames) {
      this.subjectNames = subjectNames || {};
      this.nodes = [];
      this.nodeMap.clear();
      this.edges = [];
      this.armLabels = [];

      const bySubj = new Map();
      for (const s of ARM_ORDER) bySubj.set(s, []);
      for (const t of allTopics) {
        const s = t.subject || 'math';
        if (!bySubj.has(s)) bySubj.set(s, []);
        bySubj.get(s).push(t);
      }

      const activeArms = [...bySubj.entries()].filter(([, list]) => list.length > 0);
      const weights = activeArms.map(([, list]) => Math.max(175, list.length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);

      const SPIRAL_TWIST = 0.0021;
      let cursorAng = -Math.PI / 2;

      activeArms.forEach(([subj, list], idx) => {
        const span = (weights[idx] / totalWeight) * Math.PI * 2;
        const startAng = cursorAng;
        const midAng = startAng + span / 2;
        cursorAng += span;

        const color = SUBJECT_COLORS[subj] || '#63B4FF';

        // Perimeter subject label (rotates with the galaxy)
        const labelR = 602;
        const labelAng = midAng + labelR * SPIRAL_TWIST;
        this.armLabels.push({
          bx: Math.cos(labelAng) * labelR,
          by: Math.sin(labelAng) * labelR,
          color,
          subject: subj,
          label: this.subjectNames[subj] || subj
        });

        // Sort by grade so inner -> outer smoothly maps 小学 -> 初中 -> 高中
        const sorted = [...list].sort((a, b) => a.grade - b.grade || (a.domain || '').localeCompare(b.domain || ''));
        const domains = [...new Set(sorted.map(t => t.domain || '综合'))];
        const domIndexMap = new Map(domains.map((d, i) => [d, i]));

        sorted.forEach(t => {
          const g = t.grade || 1;
          let rBase;
          if (g <= 6) {
            rBase = 52 + ((g - 1) / 5.4) * 140; // inside 小学 ring (205)
          } else if (g <= 9) {
            rBase = 222 + ((g - 7) / 2.55) * 142; // inside 初中 ring (380)
          } else {
            rBase = 398 + (Math.min(6, g - 10) / 6.1) * 148; // inside 高中 ring (560)
          }

          const domIdx = domIndexMap.get(t.domain || '综合') || 0;
          const domFrac = domains.length <= 1 ? 0.5 : (domIdx + 0.5) / domains.length;

          // Tighter organic scatter so the spiral arms look dense, luminous and cohesive
          const u1 = hashStr(t.id + 'a1') + hashStr(t.id + 'a2') - 1;
          const u2 = hashStr(t.id + 'r1') + hashStr(t.id + 'r2') - 1;
          const r = Math.max(44, rBase + u2 * 22);
          const localAng = startAng + span * (0.16 + 0.68 * domFrac) + u1 * (span * 0.28);
          const ang = localAng + r * SPIRAL_TWIST;

          const bx = Math.cos(ang) * r;
          const by = Math.sin(ang) * r;
          const thickness = 78 * Math.exp(-r / 340) + 16;
          const bz = (hashStr(t.id + 'z') - 0.5) * thickness * 2;

          const node = {
            id: t.id,
            topic: t,
            bx, by, bz, // base coordinates before galaxy rotation
            x: bx, y: by, z: bz,
            r: 1.6,
            color,
            inDeg: 0,
            outDeg: 0
          };
          this.nodes.push(node);
          this.nodeMap.set(t.id, node);
        });
      });

      // Prerequisite edges
      for (const e of allDeps) {
        const src = this.nodeMap.get(e.prerequisiteId);
        const dst = this.nodeMap.get(e.topicId);
        if (src && dst) {
          this.edges.push({
            src, dst,
            strength: e.strength || 'hard',
            cross: src.topic.subject !== dst.topic.subject,
            reason: e.reason || ''
          });
          src.outDeg++;
          dst.inDeg++;
        }
      }

      // Cross-subject mathLinks bridges
      for (const t of allTopics) {
        if (!t.mathLinks || !t.mathLinks.length) continue;
        const dst = this.nodeMap.get(t.id);
        if (!dst) continue;
        for (const ml of t.mathLinks) {
          const src = this.nodeMap.get(ml.id);
          if (src) {
            this.edges.push({ src, dst, strength: 'bridge', cross: true, reason: ml.reason || '跨学科关联' });
            src.outDeg++;
            dst.inDeg++;
          }
        }
      }

      // Fine, delicate star radii (1.25px .. 3.4px) like an authentic deep-space starfield
      for (const n of this.nodes) {
        const deg = n.inDeg + n.outDeg;
        n.r = Math.min(3.4, 1.25 + Math.sqrt(deg) * 0.42);
      }

      this._applyRotation();
      this.fitView(true);
    }

    _applyRotation() {
      const c = Math.cos(this.rotAngle);
      const s = Math.sin(this.rotAngle);
      for (const n of this.nodes) {
        n.x = n.bx * c - n.by * s;
        n.y = n.bx * s + n.by * c;
        n.z = n.bz;
      }
      for (const lbl of this.armLabels) {
        lbl.x = lbl.bx * c - lbl.by * s;
        lbl.y = lbl.bx * s + lbl.by * c;
      }
    }

    setFilter(filter, shouldFit = false) {
      this.filter = {
        subject: filter.subject || 'all',
        grade: filter.grade || 'all',
        domain: filter.domain || 'all'
      };
      if (shouldFit) this.fitView(false);
    }

    _matchesFilter(node) {
      const f = this.filter;
      if (f.subject !== 'all' && node.topic.subject !== f.subject) return false;
      if (f.grade !== 'all' && String(node.topic.grade) !== String(f.grade)) return false;
      if (f.domain !== 'all' && node.topic.domain !== f.domain) return false;
      return true;
    }

    _hasActiveFilter() {
      return this.filter.subject !== 'all' || this.filter.grade !== 'all' || this.filter.domain !== 'all';
    }

    setSelected(id, fly = false) {
      this.selectedId = id;
      if (fly && id && this.nodeMap.has(id)) {
        this.flyTo(id);
      }
    }

    setStatus(id, status) {
      if (!status) this.statusMap.delete(id);
      else this.statusMap.set(id, status);
    }

    clearStatuses() {
      this.statusMap.clear();
    }

    flyTo(id) {
      const node = this.nodeMap.get(id);
      if (!node) return;
      if (this.mode === '3d') {
        const targetYaw = Math.atan2(node.x, node.y || 1);
        this.target3d = { yaw: -targetYaw, pitch: 0.42, dist: 680 };
        return;
      }
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      const targetZoom = Math.max(this.cam.zoom, 1.55);
      // Offset left so right 356px panel never covers the selected star
      const offsetX = w > 900 ? -175 : 0;
      this.targetCam = {
        x: w / 2 + offsetX - node.x * targetZoom,
        y: h / 2 - node.y * targetZoom,
        zoom: targetZoom
      };
    }

    fitView(immediate = false) {
      if (this.mode === '3d') {
        const target = { yaw: 0.25, pitch: 0.5, dist: 1020 };
        if (immediate) {
          this.cam3d = { ...target };
          this.target3d = null;
        } else {
          this.target3d = target;
        }
        return;
      }

      const w = this.canvas.clientWidth || 1200;
      const h = this.canvas.clientHeight || 720;
      const zoom = Math.min(w, h) / 1320;
      const next = { x: w / 2, y: h / 2, zoom: Math.max(0.38, Math.min(0.95, zoom)) };
      if (immediate) {
        this.cam = next;
        this.targetCam = null;
      } else {
        this.targetCam = next;
      }
    }

    zoomBy(factor) {
      if (this.mode === '3d') {
        this.target3d = null;
        this.cam3d.dist = Math.min(2800, Math.max(260, this.cam3d.dist / factor));
        return;
      }
      this._zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, factor);
    }

    _zoomAt(sx, sy, factor) {
      this.targetCam = null;
      const oldZoom = this.cam.zoom;
      const newZoom = Math.min(5.0, Math.max(0.22, oldZoom * factor));
      const wx = (sx - this.cam.x) / oldZoom;
      const wy = (sy - this.cam.y) / oldZoom;
      this.cam.zoom = newZoom;
      this.cam.x = sx - wx * newZoom;
      this.cam.y = sy - wy * newZoom;
    }

    _hitTest(sx, sy) {
      if (this.mode === '3d') {
        let best = null, bestDist = Infinity;
        for (const p of this.projected) {
          const d = Math.hypot(p.sx - sx, p.sy - sy);
          if (d <= p.sr + 8 && d < bestDist) { best = p.node; bestDist = d; }
        }
        return best;
      }
      const wx = (sx - this.cam.x) / this.cam.zoom;
      const wy = (sy - this.cam.y) / this.cam.zoom;
      const hitPad = 9 / this.cam.zoom;
      let best = null, bestDist = Infinity;
      for (const n of this.nodes) {
        const d = Math.hypot(n.x - wx, n.y - wy);
        if (d <= n.r + hitPad && d < bestDist) { best = n; bestDist = d; }
      }
      return best;
    }

    _getNeighborInfo(centerId) {
      const preSet = new Set();
      const leadSet = new Set();
      if (!centerId) return { preSet, leadSet };
      for (const e of this.edges) {
        if (e.dst.id === centerId) preSet.add(e.src.id);
        if (e.src.id === centerId) leadSet.add(e.dst.id);
      }
      return { preSet, leadSet };
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (w === 0 || h === 0) return;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    _bindEvents() {
      window.addEventListener('resize', () => this._resize());

      this.canvas.addEventListener('mousedown', e => {
        this.isDragging = true;
        this.dragMoved = false;
        this.targetCam = null;
        this.target3d = null;
        this.dragStart = { x: e.clientX, y: e.clientY };
        this.camStart = { x: this.cam.x, y: this.cam.y, yaw: this.cam3d.yaw, pitch: this.cam3d.pitch };
      });

      window.addEventListener('mousemove', e => {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;

        if (this.isDragging) {
          const dx = e.clientX - this.dragStart.x;
          const dy = e.clientY - this.dragStart.y;
          if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
          if (this.mode === '3d') {
            this.cam3d.yaw = this.camStart.yaw + dx * 0.0052;
            this.cam3d.pitch = Math.max(-1.25, Math.min(1.25, this.camStart.pitch + dy * 0.0052));
          } else {
            this.cam.x = this.camStart.x + dx;
            this.cam.y = this.camStart.y + dy;
          }
          this.tooltipEl.classList.add('hidden');
          return;
        }

        // Don't hit-test if pointer is over UI overlay panels
        if (e.target !== this.canvas) {
          this.hoveredId = null;
          this.tooltipEl.classList.add('hidden');
          return;
        }

        const hit = this._hitTest(sx, sy);
        if (hit) {
          this.hoveredId = hit.id;
          this.canvas.style.cursor = 'pointer';
          const stage = hit.topic.grade <= 6 ? '小学' : hit.topic.grade <= 9 ? '初中' : '高中';
          const subj = this.subjectNames[hit.topic.subject] || hit.topic.subject;
          const rels = hit.inDeg + hit.outDeg;
          this.tooltipEl.innerHTML = `
            <div class="tip-name">${hit.topic.name}</div>
            <div class="tip-sub">${stage}${subj} · ${rels} 条关系</div>
          `;
          this.tooltipEl.style.left = Math.min(window.innerWidth - 275, e.clientX + 16) + 'px';
          this.tooltipEl.style.top = Math.min(window.innerHeight - 75, e.clientY + 14) + 'px';
          this.tooltipEl.classList.remove('hidden');
        } else {
          this.hoveredId = null;
          this.canvas.style.cursor = 'grab';
          this.tooltipEl.classList.add('hidden');
        }
      });

      window.addEventListener('mouseup', e => {
        if (!this.isDragging) return;
        this.isDragging = false;
        if (!this.dragMoved && e.target === this.canvas) {
          const rect = this.canvas.getBoundingClientRect();
          const hit = this._hitTest(e.clientX - rect.left, e.clientY - rect.top);
          if (hit) {
            this.selectedId = hit.id;
            if (this.callbacks.onSelect) this.callbacks.onSelect(hit.topic);
          } else {
            this.selectedId = null;
            if (this.callbacks.onClear) this.callbacks.onClear();
          }
        }
      });

      this.canvas.addEventListener('wheel', e => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.15 : 0.87;
        if (this.mode === '3d') {
          this.target3d = null;
          this.cam3d.dist = Math.min(2800, Math.max(260, this.cam3d.dist / factor));
        } else {
          this._zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
        }
      }, { passive: false });
    }

    _startLoop() {
      const render = (ts) => {
        const t = ts * 0.001;
        // Slow graceful rotation when enabled & no node is selected/dragged
        if (this.spinning && !this.isDragging && !this.selectedId && !this.hoveredId) {
          if (this.mode === '3d') {
            this.cam3d.yaw += 0.0012;
          } else {
            this.rotAngle += 0.00038;
            this._applyRotation();
          }
        }
        if (this.mode === '3d') this._draw3D(t);
        else this._draw2D(t);
        requestAnimationFrame(render);
      };
      requestAnimationFrame(render);
    }

    _drawVoid(ctx, w, h, t) {
      ctx.fillStyle = '#05070D';
      ctx.fillRect(0, 0, w, h);

      // Subtle warm dark-space galactic center luminance
      const cx = this.mode === '3d' ? w / 2 : this.cam.x;
      const cy = this.mode === '3d' ? h / 2 : this.cam.y;
      const glowR = this.mode === '3d' ? Math.min(w, h) * 0.45 : Math.max(220, 420 * this.cam.zoom);
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
      grad.addColorStop(0, 'rgba(255, 231, 168, 0.065)');
      grad.addColorStop(0.45, 'rgba(65, 85, 145, 0.04)');
      grad.addColorStop(1, 'rgba(5, 7, 13, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Faint background dust stars
      for (const s of this.bgStars) {
        const a = 0.1 + 0.25 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
        ctx.fillStyle = `rgba(210, 222, 250, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawPillLabel(ctx, text, x, y, zoom) {
      ctx.save();
      const fs = Math.max(10, 11 / Math.sqrt(zoom));
      ctx.font = `500 ${fs}px "Noto Sans SC", "PingFang SC", sans-serif`;
      const tw = ctx.measureText(text).width;
      const padX = 7 / Math.sqrt(zoom);
      const padY = 3.5 / Math.sqrt(zoom);
      const bw = tw + padX * 2;
      const bh = fs + padY * 2;
      ctx.fillStyle = 'rgba(14, 18, 30, 0.88)';
      ctx.strokeStyle = 'rgba(140, 155, 190, 0.32)';
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      ctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, 4 / Math.sqrt(zoom));
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#9aa6c2';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y);
      ctx.restore();
    }

    /* ==================== 2D EDITORIAL GALAXY ==================== */
    _draw2D(t) {
      const ctx = this.ctx;
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (w === 0 || h === 0) return;

      if (this.targetCam) {
        const ease = 0.13;
        this.cam.x += (this.targetCam.x - this.cam.x) * ease;
        this.cam.y += (this.targetCam.y - this.cam.y) * ease;
        this.cam.zoom += (this.targetCam.zoom - this.cam.zoom) * ease;
        if (
          Math.abs(this.targetCam.x - this.cam.x) < 0.4 &&
          Math.abs(this.targetCam.y - this.cam.y) < 0.4 &&
          Math.abs(this.targetCam.zoom - this.cam.zoom) < 0.003
        ) {
          this.cam = { ...this.targetCam };
          this.targetCam = null;
        }
      }

      // Toggle body.zoomed so top-left .sub & .hint fade smoothly when zoomed in
      document.body.classList.toggle('zoomed', this.cam.zoom > 1.1 || !!this.selectedId);

      this._drawVoid(ctx, w, h, t);

      ctx.save();
      ctx.translate(this.cam.x, this.cam.y);
      ctx.scale(this.cam.zoom, this.cam.zoom);

      // 1. Concentric dashed orbital rings (小学 / 初中 / 高中)
      for (const orb of this.orbits) {
        ctx.save();
        ctx.strokeStyle = 'rgba(140, 155, 190, 0.14)';
        ctx.lineWidth = 1 / this.cam.zoom;
        ctx.setLineDash([4 / this.cam.zoom, 6 / this.cam.zoom]);
        ctx.beginPath();
        ctx.arc(0, 0, orb.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        const lx = Math.cos(orb.angle) * orb.r;
        const ly = Math.sin(orb.angle) * orb.r;
        this._drawPillLabel(ctx, orb.label, lx, ly, this.cam.zoom);
      }

      // 2. Perimeter Subject Labels
      const hasFilter = this._hasActiveFilter();
      for (const lbl of this.armLabels) {
        const activeArm = this.filter.subject === 'all' || this.filter.subject === lbl.subject;
        ctx.save();
        ctx.globalAlpha = this.selectedId ? 0.25 : (activeArm ? 0.92 : 0.18);
        ctx.fillStyle = lbl.color;
        ctx.font = `600 ${Math.max(12, 14 / Math.sqrt(this.cam.zoom))}px "Noto Sans SC", "PingFang SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl.label, lbl.x, lbl.y);
        ctx.restore();
      }

      const selId = this.selectedId;
      const { preSet, leadSet } = this._getNeighborInfo(selId);

      // 3. Edges (panoramic fine filaments + sharp highlighted selection edges)
      for (const e of this.edges) {
        const isPre = selId && e.dst.id === selId;
        const isLead = selId && e.src.id === selId;
        const bothDiag = this.statusMap.has(e.src.id) && this.statusMap.has(e.dst.id);

        if (selId && !isPre && !isLead && !bothDiag) continue;
        if (!selId && hasFilter && (!this._matchesFilter(e.src) || !this._matchesFilter(e.dst))) continue;
        if (!selId && !hasFilter && e.strength === 'soft' && this.cam.zoom < 0.9) continue;

        ctx.save();
        if (bothDiag) {
          ctx.strokeStyle = 'rgba(255, 231, 168, 0.85)';
          ctx.lineWidth = 1.6 / Math.sqrt(this.cam.zoom);
        } else if (isPre) {
          ctx.strokeStyle = 'rgba(142, 162, 255, 0.88)'; // periwinkle 前置
          ctx.lineWidth = 1.5 / Math.sqrt(this.cam.zoom);
        } else if (isLead) {
          ctx.strokeStyle = 'rgba(127, 224, 168, 0.85)'; // mint 导向
          ctx.lineWidth = 1.5 / Math.sqrt(this.cam.zoom);
        } else {
          ctx.strokeStyle = hexToRgba(e.dst.color, hasFilter ? 0.16 : 0.08);
          ctx.lineWidth = 0.7 / Math.sqrt(this.cam.zoom);
        }
        ctx.beginPath();
        ctx.moveTo(e.src.x, e.src.y);
        ctx.lineTo(e.dst.x, e.dst.y);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Stars (crisp delicate stardust, golden selected star, pure white neighbors)
      const showNearbyLabels = this.cam.zoom >= 1.35;

      for (const n of this.nodes) {
        const isSel = n.id === selId;
        const isHov = n.id === this.hoveredId;
        const isNeighbor = preSet.has(n.id) || leadSet.has(n.id);
        const st = this.statusMap.get(n.id);
        const match = this._matchesFilter(n);

        let alpha = 1;
        if (selId && !isSel && !isNeighbor && !st) alpha = 0.13;
        else if (!selId && hasFilter && !match && !st) alpha = 0.12;

        ctx.save();
        ctx.globalAlpha = alpha;

        if (isSel || st === 'root') {
          // Warm luminous gold glow + crisp ring
          const gr = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r * 7);
          gr.addColorStop(0, 'rgba(255, 231, 168, 0.95)');
          gr.addColorStop(0.32, 'rgba(255, 231, 168, 0.28)');
          gr.addColorStop(1, 'rgba(255, 231, 168, 0)');
          ctx.fillStyle = gr;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 7, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = 'rgba(255, 231, 168, 0.9)';
          ctx.lineWidth = 1.2 / Math.sqrt(this.cam.zoom);
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 2.2, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = '#FFE7A8';
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 1.4, 0, Math.PI * 2);
          ctx.fill();
        } else if (isNeighbor) {
          // Connected neighbors shine bright pure white
          const gr = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r * 4.2);
          gr.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
          gr.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = gr;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 4.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * 1.25, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const col = st === 'mastered' ? '#7FE0A8' : st === 'weak' ? '#FF6F6F' : n.color;
          // Fine glowing star dot
          if (alpha > 0.3 && (n.r > 2.2 || isHov || st)) {
            const gr = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r * 3.2);
            gr.addColorStop(0, hexToRgba(col, 0.65));
            gr.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = gr;
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r * 3.2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
          ctx.fill();

          // Crisp hover reticle ring
          if (isHov) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = 1.1 / Math.sqrt(this.cam.zoom);
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 5 / Math.sqrt(this.cam.zoom), 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // Labels
        if (isSel || st === 'root') {
          ctx.font = `600 ${12 / Math.sqrt(this.cam.zoom)}px "Noto Sans SC", sans-serif`;
          ctx.fillStyle = '#FFE7A8';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(n.topic.name, n.x + n.r * 2.8 + 4, n.y);
        } else if (isNeighbor) {
          ctx.font = `500 ${11 / Math.sqrt(this.cam.zoom)}px "Noto Sans SC", sans-serif`;
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.fillText(n.topic.name, n.x, n.y + n.r + 12 / Math.sqrt(this.cam.zoom));
        } else if (showNearbyLabels && alpha > 0.5) {
          ctx.font = `400 ${10 / Math.sqrt(this.cam.zoom)}px "Noto Sans SC", sans-serif`;
          ctx.fillStyle = 'rgba(140, 155, 190, 0.78)';
          ctx.textAlign = 'center';
          const short = n.topic.name.length > 9 ? n.topic.name.slice(0, 8) + '…' : n.topic.name;
          ctx.fillText(short, n.x, n.y + n.r + 10 / Math.sqrt(this.cam.zoom));
        }

        ctx.restore();
      }

      ctx.restore();
    }

    /* ==================== 3D ROTATING GALAXY ==================== */
    _draw3D(t) {
      const ctx = this.ctx;
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (w === 0 || h === 0) return;

      if (this.target3d) {
        const ease = 0.12;
        this.cam3d.yaw += (this.target3d.yaw - this.cam3d.yaw) * ease;
        this.cam3d.pitch += (this.target3d.pitch - this.cam3d.pitch) * ease;
        this.cam3d.dist += (this.target3d.dist - this.cam3d.dist) * ease;
        if (Math.abs(this.target3d.dist - this.cam3d.dist) < 1) this.target3d = null;
      }

      this._drawVoid(ctx, w, h, t);

      const cosY = Math.cos(this.cam3d.yaw), sinY = Math.sin(this.cam3d.yaw);
      const cosP = Math.cos(this.cam3d.pitch), sinP = Math.sin(this.cam3d.pitch);
      const fov = 760;

      const project = (x, y, z) => {
        const x1 = x * cosY - y * sinY;
        const y1 = x * sinY + y * cosY;
        const z2 = z * cosP - y1 * sinP;
        const y2 = z * sinP + y1 * cosP;
        const depth = this.cam3d.dist + y2;
        if (depth < 60) return null;
        const scale = fov / depth;
        return { sx: w / 2 + x1 * scale, sy: h / 2 - z2 * scale, scale, depth };
      };

      const projMap = new Map();
      this.projected = [];
      for (const n of this.nodes) {
        const p = project(n.bx, n.by, n.bz);
        if (!p) continue;
        const sr = Math.max(0.9, n.r * p.scale * 1.1);
        const item = { node: n, sx: p.sx, sy: p.sy, sr, scale: p.scale, depth: p.depth };
        projMap.set(n.id, item);
        this.projected.push(item);
      }
      this.projected.sort((a, b) => b.depth - a.depth);

      const selId = this.selectedId;
      const { preSet, leadSet } = this._getNeighborInfo(selId);
      const hasFilter = this._hasActiveFilter();

      for (const e of this.edges) {
        const isPre = selId && e.dst.id === selId;
        const isLead = selId && e.src.id === selId;
        if (!isPre && !isLead && !e.cross) continue;
        const p1 = projMap.get(e.src.id);
        const p2 = projMap.get(e.dst.id);
        if (!p1 || !p2) continue;
        ctx.strokeStyle = isPre ? 'rgba(142,162,255,0.85)' : isLead ? 'rgba(127,224,168,0.85)' : 'rgba(255,231,168,0.12)';
        ctx.lineWidth = isPre || isLead ? 1.5 : 0.7;
        ctx.beginPath();
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.stroke();
      }

      for (const p of this.projected) {
        const n = p.node;
        const isSel = n.id === selId;
        const isNeighbor = preSet.has(n.id) || leadSet.has(n.id);
        const match = this._matchesFilter(n);
        const depthFade = Math.max(0.2, Math.min(1, 1.3 - p.depth / (this.cam3d.dist * 1.9)));
        let alpha = depthFade;
        if (selId && !isSel && !isNeighbor) alpha = 0.08;
        else if (!selId && hasFilter && !match) alpha = 0.1;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = isSel ? '#FFE7A8' : isNeighbor ? '#FFFFFF' : n.color;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, isSel ? p.sr * 2.2 : p.sr, 0, Math.PI * 2);
        ctx.fill();
        if (isSel || isNeighbor) {
          ctx.font = `500 11px "Noto Sans SC", sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(n.topic.name, p.sx, p.sy + p.sr + 12);
        }
        ctx.restore();
      }

      for (const lbl of this.armLabels) {
        const p = project(lbl.bx, lbl.by, 0);
        if (!p) continue;
        ctx.save();
        ctx.globalAlpha = this.filter.subject === 'all' || this.filter.subject === lbl.subject ? 0.85 : 0.16;
        ctx.fillStyle = lbl.color;
        ctx.font = `600 12px "Noto Sans SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(lbl.label, p.sx, p.sy);
        ctx.restore();
      }
    }
  }

  global.StarMapEngine = StarMapEngine;
})(window);
