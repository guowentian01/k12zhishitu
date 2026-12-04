(function (global) {
  'use strict';

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    // Mix the final bits so adjacent topic IDs and salts spread independently.
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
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

  const TAU = Math.PI * 2;
  const FIELD_SIZE = 1240;
  const REVEAL_MS = 2350;
  const HIGH_SCHOOL_BAND = { first: 10, count: 7, inner: 393, outer: 563, light: 0.95, label: '高中' };
  const HIGH_SCHOOL_LABELS = new Map([['politics', '思想政治'], ['biology', '生物学']]);
  const BANDS = [
    { first: 1, count: 6, inner: 42, outer: 202, light: 1.16, label: '小学' },
    { first: 7, count: 3, inner: 222, outer: 376, light: 0.98, label: '初中' },
    HIGH_SCHOOL_BAND
  ];

  function smoothstep(start, end, value) {
    const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
    return t * t * (3 - 2 * t);
  }

  function spiral(radius) {
    return 0.00226 * radius + 0.24 * Math.sin(radius / 345);
  }

  function makeLayer(resolution) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = resolution;
    return canvas;
  }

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
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.spinning = !this.reducedMotion;
      this.revealStartedAt = null;
      this.rotAngle = 0;
      this.subjectNames = {};

      this.nodes = [];
      this.nodeMap = new Map();
      this.edges = [];
      this.armLabels = [];
      this.galaxyLayer = null;
      this.revealLayer = null;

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
      this.revealStartedAt = null;
      this.fitView(false);
    }

    setSpinning(val) {
      this.spinning = !!val;
      if (!val) this.revealStartedAt = null;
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

      const activeArms = [...bySubj].filter(([, topics]) => topics.length);
      const armMass = activeArms.map(([, topics]) => Math.sqrt(topics.length));
      const totalArmMass = armMass.reduce((sum, weight) => sum + weight, 0);
      const coreAngle = -Math.PI * 0.89;

      // Keep the subject order across bands and give extra room to the subjects in each stage.
      for (const band of BANDS) {
        const groups = activeArms.map(([, topics]) =>
          topics.filter(topic => topic.grade >= band.first && (band === HIGH_SCHOOL_BAND || topic.grade < band.first + band.count))
        );
        const masses = groups.map(group => Math.sqrt(group.length));
        const totalMass = masses.reduce((sum, weight) => sum + weight, 0);
        if (!totalMass) continue;

        let angle = coreAngle;
        groups.forEach((group, index) => {
          const [subject] = activeArms[index];
          const share = 0.44 * armMass[index] / totalArmMass + 0.56 * masses[index] / totalMass;
          const span = TAU * share;
          const center = angle + span / 2;
          angle += span;
          if (!group.length) return;

          const color = SUBJECT_COLORS[subject] || '#63B4FF';
          if (band === HIGH_SCHOOL_BAND) {
            const azimuth = center + spiral(band.outer - 23);
            const labelRadius = band.outer + 28;
            this.armLabels.push({
              bx: Math.cos(azimuth) * labelRadius,
              by: Math.sin(azimuth) * labelRadius,
              color,
              subject,
              label: HIGH_SCHOOL_LABELS.get(subject) || this.subjectNames[subject] || subject
            });
          }

          const colorPhase = index * 2.37;
          for (const topic of group) {
            const grade = Math.min(band.count - 1, topic.grade - band.first);
            const sample = hashStr(topic.id + ':radius');
            const fraction = (grade + sample) / band.count;
            const across = hashStr(topic.id + ':angle') * 2 - 1;
            const seam = 0.045 + 0.032 * Math.sin(colorPhase + fraction * 5);
            const curve = Math.sin(fraction * 5.4 + colorPhase) * span * 0.11;
            const radialScallop = (Math.sin(center * 3.0 + across * 1.4) * 12
              + Math.cos(across * 3.4 + colorPhase) * 7);
            const radius = band.inner + (band.outer - band.inner) * fraction
              + radialScallop * smoothstep(0.35, 1, fraction);
            const azimuth = center + spiral(radius) + curve + across * span * (0.5 - seam);
            const bx = Math.cos(azimuth) * radius;
            const by = Math.sin(azimuth) * radius;
            const thickness = 78 * Math.exp(-radius / 340) + 16;
            const bz = (hashStr(topic.id + ':depth') - 0.5) * thickness * 2;
            const cloud = 0.55 + 0.45 * Math.sin(fraction * 10 + across * 3.3 + colorPhase);
            const fade = 1 - 0.37 * smoothstep(0.78, 1.05, fraction);
            const luminosity = hashStr(topic.id + ':luminosity');
            const light = band.light * fade * (0.46 + 0.54 * cloud);

            const node = {
              id: topic.id, topic, bx, by, bz, x: bx, y: by, z: bz, r: 1.6,
              galacticRadius: radius, spread: 12 + 21 * Math.abs(across) + 13 * cloud,
              band, color, light, luminosity, inDeg: 0, outDeg: 0
            };
            this.nodes.push(node);
            this.nodeMap.set(topic.id, node);
          }
        });
      }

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

      this._paintGalaxy();
      this._applyRotation();
      this.fitView(true);
      this.revealStartedAt = this.reducedMotion ? null : performance.now();
    }

    _paintGalaxy() {
      const haze = makeLayer(620);
      const mist = haze.getContext('2d');
      mist.setTransform(0.5, 0, 0, 0.5, haze.width / 2, haze.height / 2);

      const stamps = new Map();
      for (const star of this.nodes) {
        if (stamps.has(star.color)) continue;
        const stamp = makeLayer(64);
        const ctx = stamp.getContext('2d');
        const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        glow.addColorStop(0, hexToRgba(star.color, 0.82));
        glow.addColorStop(0.3, hexToRgba(star.color, 0.4));
        glow.addColorStop(1, hexToRgba(star.color, 0));
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, 64, 64);
        stamps.set(star.color, stamp);
      }

      for (const star of this.nodes) {
        const size = 38 + star.spread;
        mist.globalAlpha = 0.028 * star.light;
        mist.drawImage(stamps.get(star.color), star.bx - size / 2, star.by - size / 2, size, size);
      }

      const layer = makeLayer(FIELD_SIZE * 2);
      const paint = layer.getContext('2d');
      paint.drawImage(haze, 0, 0, layer.width, layer.height);
      paint.setTransform(2, 0, 0, 2, layer.width / 2, layer.height / 2);

      for (const star of this.nodes) {
        const { band, galacticRadius, bx, by } = star;
        const radialX = bx / galacticRadius;
        const radialY = by / galacticRadius;
        const speckCount = 8 + Math.floor(star.luminosity * 5);
        paint.fillStyle = star.color;

        for (let i = 0; i < speckCount; i++) {
          const angle = hashStr(star.id + ':angle:' + i) * TAU;
          const scatter = Math.sqrt(hashStr(star.id + ':scatter:' + i));
          const along = Math.cos(angle) * scatter * star.spread;
          const across = Math.sin(angle) * scatter * star.spread * 0.63;
          const sampleRadius = galacticRadius + across;
          const margin = smoothstep(band.inner - 4, band.inner + 13, sampleRadius)
            * (1 - smoothstep(band.outer - 13, band.outer + 15, sampleRadius));
          const light = hashStr(star.id + ':spark:' + i);
          const size = 0.42 + 1.16 * light * light;
          const x = bx + across * radialX - along * radialY;
          const y = by + across * radialY + along * radialX;
          paint.globalAlpha = margin * star.light * (0.25 + 0.67 * light * light);
          paint.fillRect(x - size / 2, y - size / 2, size, size);
        }
      }

      for (const star of this.nodes) {
        const { bx, by, luminosity, light } = star;
        const radius = 0.65 + Math.min(star.r, 3) * luminosity * 0.53;
        paint.globalAlpha = Math.min(1, 0.34 + 0.44 * light + 0.2 * luminosity);
        paint.fillStyle = star.color;
        paint.beginPath();
        paint.arc(bx, by, radius, 0, TAU);
        paint.fill();

        if (luminosity > 0.996) {
          const size = 12.4 + 6.6 * light;
          paint.globalAlpha = 0.57;
          paint.drawImage(stamps.get(star.color), bx - size / 2, by - size / 2, size, size);
          paint.fillStyle = '#fff8e8';
          paint.fillRect(bx - size * 0.26, by - 0.34, size * 0.52, 0.68);
          paint.fillRect(bx - 0.34, by - size * 0.20, 0.68, size * 0.40);
          paint.globalAlpha = 0.9;
          paint.fillRect(bx - 0.67, by - 0.67, 1.34, 1.34);
        }
      }
      this.galaxyLayer = layer;
    }

    _drawGalaxy(ctx, reveal, opacity) {
      if (!this.galaxyLayer || opacity <= 0) return;
      let layer = this.galaxyLayer;
      if (reveal < 1) {
        this.revealLayer ??= makeLayer(FIELD_SIZE);
        const mask = this.revealLayer.getContext('2d');
        mask.clearRect(0, 0, FIELD_SIZE, FIELD_SIZE);
        mask.drawImage(layer, 0, 0, FIELD_SIZE, FIELD_SIZE);

        const center = FIELD_SIZE / 2;
        const wave = 38 + 640 * Math.pow(reveal, 1.12);
        const gradient = mask.createRadialGradient(center, center, Math.max(0, wave - 112), center, center, wave);
        gradient.addColorStop(0, '#fff');
        gradient.addColorStop(0.52, 'rgba(255,255,255,0.78)');
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        mask.globalCompositeOperation = 'destination-in';
        mask.fillStyle = gradient;
        mask.fillRect(0, 0, FIELD_SIZE, FIELD_SIZE);
        mask.globalCompositeOperation = 'source-over';
        layer = this.revealLayer;
      } else if (this.revealLayer) {
        this.revealLayer = null;
      }

      ctx.save();
      ctx.rotate(this.rotAngle);
      ctx.globalAlpha = opacity;
      ctx.drawImage(layer, -FIELD_SIZE / 2, -FIELD_SIZE / 2, FIELD_SIZE, FIELD_SIZE);
      ctx.restore();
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
      this.revealStartedAt = null;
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
      this.revealStartedAt = null;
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
      this.revealStartedAt = null;
      immediate ||= this.reducedMotion;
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
      const compact = w <= 700;
      const top = compact ? document.getElementById('subject-pills').getBoundingClientRect().bottom + 16 : 64;
      const bottom = compact ? document.querySelector('.zoom-bar').getBoundingClientRect().top - 14 : h - 36;
      const diameter = Math.min(w - (compact ? 22 : 75), bottom - top);
      const next = {
        x: w / 2,
        y: (top + bottom) / 2,
        zoom: Math.max(0.11, Math.min(0.95, diameter / 1212))
      };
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
      this.revealStartedAt = null;
      this.targetCam = null;
      const oldZoom = this.cam.zoom;
      const newZoom = Math.min(5.0, Math.max(0.11, oldZoom * factor));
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
      if (this.revealStartedAt !== null) return null;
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

      this.canvas.addEventListener('pointerdown', () => { this.revealStartedAt = null; });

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
      let previousFrame;
      const render = (ts) => {
        const t = ts * 0.001;
        const elapsed = Math.min(50, ts - (previousFrame ?? ts));
        previousFrame = ts;
        const reveal = this.revealStartedAt === null ? 1 : Math.max(0, Math.min(1, (ts - this.revealStartedAt) / REVEAL_MS));
        if (reveal === 1) this.revealStartedAt = null;
        // Slow graceful rotation when enabled & no node is selected/dragged
        if (this.spinning && !this.isDragging && !this.selectedId && !this.hoveredId) {
          if (this.mode === '3d') {
            this.cam3d.yaw += elapsed * 0.000072;
          } else {
            this.rotAngle += elapsed * (reveal < 1 ? 0.000047 : 0.000021);
            this._applyRotation();
          }
        }
        if (this.mode === '3d') this._draw3D(t);
        else this._draw2D(t, reveal);
        requestAnimationFrame(render);
      };
      requestAnimationFrame(render);
    }

    _drawVoid(ctx, w, h, t, reveal = 1) {
      ctx.fillStyle = '#05070D';
      ctx.fillRect(0, 0, w, h);

      // Subtle warm dark-space galactic center luminance
      const cx = this.mode === '3d' ? w / 2 : this.cam.x;
      const cy = this.mode === '3d' ? h / 2 : this.cam.y;
      const glowR = this.mode === '3d' ? Math.min(w, h) * 0.45 : Math.max(156, 590 * this.cam.zoom);
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
      grad.addColorStop(0, 'rgba(208, 167, 130, 0.12)');
      grad.addColorStop(0.19, 'rgba(111, 100, 167, 0.07)');
      grad.addColorStop(0.65, 'rgba(36, 54, 104, 0.037)');
      grad.addColorStop(1, 'rgba(21, 27, 62, 0)');
      ctx.fillStyle = grad;
      ctx.globalAlpha = 0.24 + 0.76 * smoothstep(0, 0.4, reveal);
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;

      // Faint background dust stars
      for (const s of this.bgStars) {
        const a = this.reducedMotion ? 0.09 : 0.045 + 0.105 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
        ctx.fillStyle = `rgba(210, 222, 250, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawStageGuide(ctx, band, alpha) {
      const { zoom } = this.cam;
      const angle = -0.92;
      const radius = band.outer + 8;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 0.7 / zoom;
      ctx.strokeStyle = 'rgba(188, 203, 235, 0.15)';
      ctx.beginPath();
      ctx.arc(0, 0, radius, angle - 0.24, angle - 0.075);
      ctx.moveTo(Math.cos(angle + 0.075) * radius, Math.sin(angle + 0.075) * radius);
      ctx.arc(0, 0, radius, angle + 0.075, angle + 0.23);
      ctx.stroke();

      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const overlapsSubject = this.armLabels.some(label =>
        Math.abs(label.x - x) * zoom < 34 && Math.abs(label.y - y) * zoom < 15
      );
      if (!overlapsSubject) {
        ctx.font = `400 ${9 / zoom}px "Noto Sans SC", "PingFang SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(184, 198, 220, 0.57)';
        ctx.fillText(band.label, x, y);
      }
      ctx.restore();
    }

    _drawEdgePhoton(ctx, x1, y1, x2, y2, t, zoom, color) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const distance = Math.hypot(dx, dy);
      if (distance * zoom < 16) return;
      const phase = (Math.abs(x1 * 0.011 + y2 * 0.017) % 1 + t * 0.48) % 1;
      const progress = this.reducedMotion ? 0.64 : 0.12 + 0.76 * phase;
      const head = 5 / zoom;

      ctx.save();
      ctx.translate(x1 + dx * progress, y1 + dy * progress);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.globalAlpha *= this.reducedMotion ? 0.72 : 0.38 + 0.58 * Math.sin(Math.PI * phase);
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 6;
      ctx.lineWidth = 1.35 / zoom;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-2.4 * head, 0);
      ctx.lineTo(head * 0.28, 0);
      ctx.moveTo(-head * 0.55, -head * 0.65);
      ctx.lineTo(head * 0.28, 0);
      ctx.lineTo(-head * 0.55, head * 0.65);
      ctx.stroke();
      ctx.restore();
    }

    /* ==================== 2D EDITORIAL GALAXY ==================== */
    _draw2D(t, reveal) {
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

      this._drawVoid(ctx, w, h, t, reveal);

      ctx.save();
      ctx.translate(this.cam.x, this.cam.y);
      ctx.scale(this.cam.zoom, this.cam.zoom);

      const hasFilter = this._hasActiveFilter();
      const overview = !this.selectedId && !hasFilter;
      const fieldOpacity = overview ? 1 - smoothstep(0.73, 1.04, this.cam.zoom) : 0;
      this._drawGalaxy(ctx, reveal, fieldOpacity);

      const labelAlpha = smoothstep(0.59, 0.98, reveal);
      if (labelAlpha > 0 && !this.selectedId) {
        for (const band of BANDS) {
          this._drawStageGuide(ctx, band, labelAlpha);
        }
        for (const lbl of this.armLabels) {
          const active = this.filter.subject === 'all' || this.filter.subject === lbl.subject;
          ctx.save();
          ctx.globalAlpha = labelAlpha * (active ? 0.8 : 0.24);
          ctx.fillStyle = lbl.color;
          ctx.font = `550 ${(w <= 700 ? 10 : 12) / this.cam.zoom}px "Noto Sans SC", "PingFang SC", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl.label, lbl.x, lbl.y);
          ctx.restore();
        }
      }

      const selId = this.selectedId;
      const { preSet, leadSet } = this._getNeighborInfo(selId);

      // Fine local filaments appear behind the stars during the end of the reveal.
      const edgeAlpha = smoothstep(0.74, 1, reveal);
      const panorama = fieldOpacity > 0.5;
      const wave = 38 + 640 * Math.pow(reveal, 1.12);
      for (const e of edgeAlpha > 0 ? this.edges : []) {
        if (reveal < 1 && Math.max(e.src.galacticRadius, e.dst.galacticRadius) > wave - 75) continue;
        const isPre = selId && e.dst.id === selId;
        const isLead = selId && e.src.id === selId;
        const bothDiag = this.statusMap.has(e.src.id) && this.statusMap.has(e.dst.id);

        if (selId && !isPre && !isLead && !bothDiag) continue;
        if (!selId && hasFilter && (!this._matchesFilter(e.src) || !this._matchesFilter(e.dst))) continue;
        if (panorama && !bothDiag && (e.cross || e.strength === 'soft' || Math.abs(e.src.galacticRadius - e.dst.galacticRadius) > 95)) continue;

        ctx.save();
        ctx.globalAlpha = edgeAlpha;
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
          ctx.strokeStyle = hexToRgba(e.dst.color, hasFilter ? 0.16 : panorama ? 0.028 : 0.08);
          ctx.lineWidth = 0.7 / Math.sqrt(this.cam.zoom);
        }
        ctx.beginPath();
        ctx.moveTo(e.src.x, e.src.y);
        ctx.lineTo(e.dst.x, e.dst.y);
        ctx.stroke();
        if (isPre || isLead) {
          this._drawEdgePhoton(ctx, e.src.x, e.src.y, e.dst.x, e.dst.y, t, this.cam.zoom,
            isPre ? '#d8e0ff' : '#c8ffeb');
        }
        ctx.restore();
      }

      // 4. Stars (crisp delicate stardust, golden selected star, pure white neighbors)
      const showNearbyLabels = this.cam.zoom >= 1.35;

      for (const n of this.nodes) {
        const isSel = n.id === selId;
        const isHov = n.id === this.hoveredId;
        const isNeighbor = preSet.has(n.id) || leadSet.has(n.id);
        const st = this.statusMap.get(n.id);
        if (fieldOpacity === 1 && !isHov && !st) continue;
        const match = this._matchesFilter(n);

        const appeared = reveal === 1 ? 1 : 1 - smoothstep(wave - 112, wave, n.galacticRadius);
        if (appeared === 0) continue;
        let alpha = isHov || st ? 1 : appeared * (1 - fieldOpacity);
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
        if (!isPre && !isLead && (selId || !e.cross)) continue;
        const p1 = projMap.get(e.src.id);
        const p2 = projMap.get(e.dst.id);
        if (!p1 || !p2) continue;
        ctx.strokeStyle = isPre ? 'rgba(142,162,255,0.85)' : isLead ? 'rgba(127,224,168,0.85)' : 'rgba(255,231,168,0.12)';
        ctx.lineWidth = isPre || isLead ? 1.5 : 0.7;
        ctx.beginPath();
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.stroke();
        if (isPre || isLead) {
          this._drawEdgePhoton(ctx, p1.sx, p1.sy, p2.sx, p2.sy, t, 1, isPre ? '#d8e0ff' : '#c8ffeb');
        }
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

      for (const lbl of selId ? [] : this.armLabels) {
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
