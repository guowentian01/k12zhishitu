(function () {
  'use strict';

  const SUBJECT_META = [
    { id: 'chinese', name: '语文', color: '#F4C76A', stem: false },
    { id: 'english', name: '英语', color: '#FF9D6B', stem: false },
    { id: 'math', name: '数学', color: '#63B4FF', stem: true },
    { id: 'physics', name: '物理', color: '#79E4F2', stem: true },
    { id: 'chemistry', name: '化学', color: '#86F0BF', stem: true },
    { id: 'biology', name: '生物', color: '#AEE57A', stem: true },
    { id: 'geography', name: '地理', color: '#45C9A2', stem: true },
    { id: 'history', name: '历史', color: '#E5B3FF', stem: false },
    { id: 'politics', name: '思政', color: '#FF86AA', stem: false },
    { id: 'morality', name: '道法', color: '#FF6F6F', stem: false },
    { id: 'science', name: '科学', color: '#38BDF8', stem: true }
  ];

  const SUBJECT_MAP = Object.fromEntries(SUBJECT_META.map(s => [s.id, s]));
  const AI_CFG_KEY = 'k12_starmap_ai_cfg_v1';

  let allTopics = [];
  let allDeps = [];
  let topicMap = new Map();
  let prereqMap = new Map();
  let downstreamMap = new Map();
  let questionCache = new Map();

  let state = {
    subject: 'all',
    selectedId: null,
    bookSubject: 'math',
    bookGrade: 'all',
    bookDomain: 'all'
  };

  let starMap = null;
  let diagnoseFlow = null;

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getSubjectName(id) {
    return SUBJECT_MAP[id]?.name || id;
  }

  function getStageName(g) {
    if (g <= 6) return '小学';
    if (g <= 9) return '初中';
    return '高中';
  }

  function getGradeLabel(g) {
    if (g <= 6) return `小学 ${g}年级`;
    if (g <= 9) return `初中 ${g}年级`;
    return `高中 第${g - 9}册`;
  }

  async function loadQuestions(subject) {
    if (questionCache.has(subject)) return questionCache.get(subject);
    try {
      const res = await fetch(`./data/questions/${subject}.json`);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const list = await res.json();
      const map = new Map();
      for (const q of list) {
        if (!map.has(q.topicId)) map.set(q.topicId, []);
        map.get(q.topicId).push(q);
      }
      questionCache.set(subject, map);
      return map;
    } catch {
      return new Map();
    }
  }

  function getAIConfig() {
    try { return JSON.parse(localStorage.getItem(AI_CFG_KEY) || '{}'); }
    catch { return {}; }
  }
  function saveAIConfig(cfg) {
    localStorage.setItem(AI_CFG_KEY, JSON.stringify(cfg));
  }

  /* ==================== SUBJECT LEGEND PILLS ==================== */
  function renderSubjectPills() {
    const el = document.getElementById('subject-pills');
    const allPill = `
      <button class="subj-pill ${state.subject === 'all' ? 'active' : ''}" data-subj="all" style="color:${state.subject === 'all' ? '#FFE7A8' : ''};">
        <span class="pill-dot pill-dot-all"></span>
        <span>全部</span>
      </button>
    `;
    el.innerHTML = allPill + SUBJECT_META.map(s => `
      <button class="subj-pill ${state.subject === s.id ? 'active' : ''}" data-subj="${s.id}" style="color:${state.subject === s.id ? s.color : ''};">
        <span class="pill-dot" style="background:${s.color};"></span>
        <span>${s.name}</span>
      </button>
    `).join('');

    el.querySelectorAll('.subj-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        state.subject = btn.dataset.subj;
        renderSubjectPills();
        starMap.setFilter({ subject: state.subject, grade: 'all', domain: 'all' }, false);
      });
    });
  }

  /* ==================== RIGHT EDITORIAL DETAIL PANEL ==================== */
  function openDrawer(topic) {
    state.selectedId = topic.id;
    document.body.classList.add('panel-open', 'topic-selected');

    const drawer = document.getElementById('detail-drawer');
    const badges = document.getElementById('drawer-badges');
    const body = document.getElementById('drawer-body');
    const meta = SUBJECT_MAP[topic.subject] || { name: topic.subject, color: '#63B4FF', stem: true };

    badges.innerHTML = `
      <span class="pill-dot" style="width:7px;height:7px;border-radius:50%;background:${meta.color};display:inline-block;"></span>
      <span>${getStageName(topic.grade)} · ${meta.name}</span>
    `;

    const prereqs = prereqMap.get(topic.id) || [];
    const downs = downstreamMap.get(topic.id) || [];

    body.innerHTML = `
      <h2 class="p-name">${esc(topic.name)}</h2>

      <button id="drawer-diag-btn" class="btn-primary" style="width:100%;margin-bottom:6px;">
        🎯 考测此知识点 · 自动溯源找卡点
      </button>

      <div class="chain-header">
        <span class="chain-title">知识链路</span>
        <a class="mini-btn mini-btn-accent" href="?relations=${encodeURIComponent(topic.id)}">专项分析</a>
      </div>

      <div class="chain-dir">
        <span>▲ 往上追溯：学它之前要先会</span>
        <span>${prereqs.length} 个直接前置</span>
      </div>
      <div class="chain-tree">
        ${prereqs.length === 0
          ? `<div class="muted" style="font-size:12px;padding:4px 6px;">没有前置，可能是这一块的起点</div>`
          : prereqs.map(d => {
              const pt = topicMap.get(d.prerequisiteId);
              return `
                <button class="chain-node" data-jump="${d.prerequisiteId}">
                  <span class="chain-node-left">
                    <span class="chain-dot"></span>
                    <span>${esc(pt ? pt.name : d.prerequisiteId)}</span>
                  </span>
                  <span class="chain-tag">${d.strength === 'hard' ? '前置' : '相关'}</span>
                </button>
              `;
            }).join('')
        }
      </div>

      <div class="chain-me">
        <span class="chain-me-dot"></span>
        <span>${esc(topic.name)}</span>
      </div>

      <div class="chain-tree">
        ${downs.length === 0
          ? `<div class="muted" style="font-size:12px;padding:4px 6px;">暂无后续延伸节点</div>`
          : downs.slice(0, 8).map(d => {
              const dt = topicMap.get(d.topicId);
              return `
                <button class="chain-node" data-jump="${d.topicId}">
                  <span class="chain-node-left">
                    <span class="chain-dot chain-dot-lead"></span>
                    <span>${esc(dt ? dt.name : d.topicId)}</span>
                  </span>
                  <span class="chain-tag">导向</span>
                </button>
              `;
            }).join('')
        }
      </div>
      <div class="chain-dir">
        <span>▼ 往下延伸：学完它之后接着学</span>
        <span>${downs.length} 个直接后续</span>
      </div>

      <div style="font-size:12px;color:var(--muted);margin-top:12px;">
        ${esc(topic.chapter || getGradeLabel(topic.grade))} · ${esc(topic.domain || '')}
      </div>

      <div class="p-meta">
        <span>类型<strong>${esc(topic.type || '概念')}</strong></span>
        <span>编号<strong>${topic.id}</strong></span>
      </div>

      <div class="p-sec">
        <div class="p-sec-lbl">知识点说明</div>
        <div style="font-size:12.5px;color:var(--ink);">${esc(topic.description || '暂无说明')}</div>
      </div>

      ${topic.mastery_criteria && topic.mastery_criteria.length ? `
        <div class="p-sec">
          <div class="p-sec-lbl">学习目标（掌握标准）</div>
          <ul>${topic.mastery_criteria.map(c => `<li>${esc(c)}</li>`).join('')}</ul>
        </div>
      ` : ''}

      ${topic.diagnostic_question ? `
        <div class="p-sec">
          <div class="p-sec-lbl">快速自检题</div>
          <div style="font-size:12.5px;margin-bottom:4px;">问：${esc(topic.diagnostic_question.question)}</div>
          <div style="font-size:12px;color:var(--green);">答：${esc(topic.diagnostic_question.answer)}</div>
        </div>
      ` : ''}
    `;

    drawer.classList.remove('hidden');

    document.getElementById('drawer-diag-btn').addEventListener('click', () => diagnoseFlow.open(topic.id));
    body.querySelectorAll('[data-jump]').forEach(btn => {
      btn.addEventListener('click', () => locateTopicOnStarMap(btn.dataset.jump));
    });
  }

  function closeDrawer() {
    document.getElementById('detail-drawer').classList.add('hidden');
    state.selectedId = null;
    document.body.classList.remove('panel-open', 'topic-selected');
  }

  function locateTopicOnStarMap(topicId) {
    const t = topicMap.get(topicId);
    if (!t) return;
    document.getElementById('book-modal').classList.add('hidden');
    starMap.setSelected(t.id, true);
    openDrawer(t);
  }

  function drawRelationStars(graph) {
    if (graph.hidden) return;
    const canvas = graph.querySelector('canvas');
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(bounds.width * scale);
    const height = Math.round(bounds.height * scale);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, bounds.width, bounds.height);

    const position = dot => {
      const box = dot.getBoundingClientRect();
      return [box.left - bounds.left + box.width / 2, box.top - bounds.top + box.height / 2];
    };
    const [cx, cy] = position(graph.querySelector('.relation-star-center .relation-star-dot'));
    const active = graph.querySelector('.relation-star-dragging');
    for (const dot of graph.querySelectorAll('[data-star-direction] .relation-star-dot')) {
      const [x, y] = position(dot);
      const before = dot.closest('[data-star-direction]').dataset.starDirection === 'before';
      const color = before ? '142,162,255' : '127,224,168';
      const [startX, startY, endX, endY] = before ? [x, y, cx, cy] : [cx, cy, x, y];
      const dx = endX - startX;
      const dy = endY - startY;
      if (Math.hypot(dx, dy) < 12) continue;

      const bend = Math.max(-22, Math.min(22, dy * 0.18));
      const controlX = (startX + endX) / 2 - bend;
      const controlY = (startY + endY) / 2 + bend;
      const highlighted = active && (active.contains(dot) || active.classList.contains('relation-star-center'));
      const opacity = highlighted ? 0.9 : active ? 0.17 : 0.52;

      ctx.strokeStyle = `rgba(${color},${opacity})`;
      ctx.lineWidth = highlighted ? 1.9 : 1.15;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(controlX, controlY, endX, endY);
      ctx.stroke();

      const t = 0.61;
      const u = 1 - t;
      const arrowX = u * u * startX + 2 * u * t * controlX + t * t * endX;
      const arrowY = u * u * startY + 2 * u * t * controlY + t * t * endY;
      const angle = Math.atan2(u * (controlY - startY) + t * (endY - controlY),
        u * (controlX - startX) + t * (endX - controlX));
      ctx.strokeStyle = `rgba(${color},${Math.min(1, opacity + 0.24)})`;
      ctx.beginPath();
      ctx.moveTo(arrowX - 6 * Math.cos(angle - 0.5), arrowY - 6 * Math.sin(angle - 0.5));
      ctx.lineTo(arrowX, arrowY);
      ctx.lineTo(arrowX - 6 * Math.cos(angle + 0.5), arrowY - 6 * Math.sin(angle + 0.5));
      ctx.stroke();
    }
  }

  function enableRelationStarDragging(graph, reset) {
    const offsets = new Map();
    const nodeSelector = '.relation-star-node, .relation-star-center';
    let drag = null;
    let draggedLink = null;
    let frame = 0;

    const redraw = () => {
      if (frame || graph.hidden) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        drawRelationStars(graph);
      });
    };

    const move = (node, x, y) => {
      const old = offsets.get(node) || { x: 0, y: 0 };
      const boundary = graph.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      const padding = 7;
      const left = boundary.left + padding - (box.left - old.x);
      const right = boundary.right - padding - (box.right - old.x);
      const top = boundary.top + padding - (box.top - old.y);
      const bottom = boundary.bottom - padding - (box.bottom - old.y);
      const next = {
        x: Math.max(left, Math.min(right, x)),
        y: Math.max(top, Math.min(bottom, y))
      };
      offsets.set(node, next);
      node.style.transform = `translate(${next.x}px, ${next.y}px)`;
      reset.disabled = false;
      redraw();
    };

    graph.addEventListener('pointerdown', event => {
      const node = event.target.closest(nodeSelector);
      if (!node || !event.isPrimary || event.button !== 0) return;
      draggedLink = null;
      drag = {
        node, id: event.pointerId, startX: event.clientX, startY: event.clientY,
        offset: offsets.get(node) || { x: 0, y: 0 }, moved: false
      };
    });

    window.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      if (!drag.moved) {
        drag.moved = true;
        drag.node.setPointerCapture(event.pointerId);
        drag.node.classList.add('relation-star-dragging');
      }
      move(drag.node, drag.offset.x + dx, drag.offset.y + dy);
    });

    const endDrag = event => {
      if (!drag || event.pointerId !== drag.id) return;
      if (drag.moved) {
        if (event.type === 'pointerup') {
          move(drag.node, drag.offset.x + event.clientX - drag.startX,
            drag.offset.y + event.clientY - drag.startY);
        }
        draggedLink = drag.node;
        drag.node.classList.remove('relation-star-dragging');
        redraw();
      }
      drag = null;
    };
    window.addEventListener('pointerup', endDrag);
    graph.addEventListener('pointercancel', endDrag);
    graph.addEventListener('lostpointercapture', event => {
      if (event.target === drag?.node) endDrag(event);
    });
    graph.addEventListener('dragstart', event => {
      if (event.target.closest(nodeSelector)) event.preventDefault();
    });
    graph.addEventListener('click', event => {
      if (draggedLink && event.detail > 0 && draggedLink.contains(event.target)) event.preventDefault();
      draggedLink = null;
    }, true);

    graph.addEventListener('keydown', event => {
      const node = event.target.closest(nodeSelector);
      const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (!node || !Object.hasOwn(deltas, event.key)) return;
      event.preventDefault();
      const [dx, dy] = deltas[event.key];
      const offset = offsets.get(node) || { x: 0, y: 0 };
      const step = event.shiftKey ? 28 : 8;
      move(node, offset.x + dx * step, offset.y + dy * step);
    });

    reset.addEventListener('click', () => {
      for (const node of offsets.keys()) node.style.removeProperty('transform');
      offsets.clear();
      reset.disabled = true;
      graph.querySelector('.relation-star-center').focus({ preventScroll: true });
      redraw();
    });

    new ResizeObserver(() => {
      if (graph.hidden) return;
      for (const [node, offset] of offsets) move(node, offset.x, offset.y);
      redraw();
    }).observe(graph);
  }

  function renderRelationsPage(topicId) {
    const page = document.getElementById('relations-page');
    const topic = topicMap.get(topicId);
    if (!topic) {
      page.innerHTML = '<header class="relations-top"><a href="./">返回星图</a></header><h1>没有找到这个知识点</h1>';
      return;
    }

    const previous = new Map((prereqMap.get(topicId) || []).map(edge => [edge.prerequisiteId, edge]));
    const next = new Map((downstreamMap.get(topicId) || []).map(edge => [edge.topicId, edge]));
    for (const link of topic.mathLinks || []) {
      if (!previous.has(link.id)) previous.set(link.id, { ...link, strength: 'bridge' });
    }
    for (const other of allTopics) {
      const link = other.mathLinks?.find(item => item.id === topicId);
      if (link && !next.has(other.id)) next.set(other.id, { ...link, strength: 'bridge' });
    }

    const renderGroup = (title, entries, direction) => {
      const cards = [...entries].flatMap(([id, edge]) => {
        const item = topicMap.get(id);
        if (!item) return [];
        const label = edge.strength === 'bridge' ? '跨学科关联' : edge.strength === 'soft' ? '相关' : '';
        return `<li class="relation-card">
          <a href="?relations=${encodeURIComponent(id)}">${esc(item.name)}</a>
          <div class="relation-meta">${esc(getSubjectName(item.subject))} · ${esc(getGradeLabel(item.grade))}${label ? ' · ' + label : ''}</div>
          ${edge.reason ? `<p>${esc(edge.reason)}</p>` : ''}
        </li>`;
      });
      return `<section class="relation-column relation-${direction}">
        <h2>${title} <span>${cards.length}</span></h2>
        ${cards.length ? `<ul>${cards.join('')}</ul>` : '<p class="relation-empty">图谱暂无直接关系。</p>'}
      </section>`;
    };

    const renderStarGroup = (title, entries, direction) => {
      const nodes = [...entries].flatMap(([id, edge]) => {
        const item = topicMap.get(id);
        if (!item) return [];
        return `<li><a class="relation-star-node" href="?relations=${encodeURIComponent(id)}&amp;view=stars"
          ${edge.reason ? `title="${esc(edge.reason)}"` : ''}>
          <span class="relation-star-dot" aria-hidden="true"></span><span>${esc(item.name)}</span>
        </a></li>`;
      });
      return `<section class="relation-star-group" data-star-direction="${direction}">
        <h2>${title} <span>${nodes.length}</span></h2>
        ${nodes.length ? `<ul class="${nodes.length > 6 ? 'relation-stars-dense' : ''}">${nodes.join('')}</ul>`
          : '<p class="relation-empty">图谱暂无直接关系。</p>'}
      </section>`;
    };

    document.title = `${topic.name} · 知识链路分析`;
    page.innerHTML = `
      <header class="relations-top">
        <a href="?topic=${encodeURIComponent(topicId)}">返回星图</a>
        <span>知识链路分析</span>
      </header>
      <div class="relations-heading">
        <h1>${esc(topic.name)}</h1>
        <div class="relation-switch" role="group" aria-label="显示方式">
          <button type="button" data-relation-view="stars" aria-controls="relations-stars">关系星图</button>
          <button type="button" data-relation-view="map" aria-controls="relations-map">思维导图</button>
        </div>
      </div>
      <div class="relation-layout" id="relations-map">
        ${renderGroup('学它之前', previous, 'before')}
        <div class="relation-connector" aria-hidden="true"></div>
        <section class="relation-column relation-current">
          <h2>当前知识点</h2>
          <div class="relation-card">
            <strong>${esc(topic.name)}</strong>
            <div class="relation-meta">${esc(getSubjectName(topic.subject))} · ${esc(getGradeLabel(topic.grade))}</div>
            ${topic.description ? `<p>${esc(topic.description)}</p>` : ''}
          </div>
        </section>
        <div class="relation-connector" aria-hidden="true"></div>
        ${renderGroup('学完它之后', next, 'after')}
      </div>
      <div class="relation-stars-tools" id="relations-stars-tools" hidden>
        <span id="relation-drag-help">拖动节点调整位置，单击节点查看链路</span>
        <button type="button" id="reset-relation-stars" class="mini-btn" disabled>恢复布局</button>
      </div>
      <div class="relation-stars" id="relations-stars" aria-describedby="relation-drag-help" hidden>
        <canvas aria-hidden="true"></canvas>
        ${renderStarGroup('先修知识点', previous, 'before')}
        <div class="relation-star-center" tabindex="0">
          <span class="relation-star-dot" aria-hidden="true"></span>
          <strong>${esc(topic.name)}</strong>
          <span class="relation-meta">当前知识点</span>
        </div>
        ${renderStarGroup('后续知识点', next, 'after')}
      </div>
      <footer class="relations-credit">资料来源
        <a href="https://github.com/xiaoyang111222/cn-math-taxonomy">xiaoyang111222 / cn-math-taxonomy</a> ·
        <a href="https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans">CC BY-NC 4.0</a>
      </footer>`;

    const buttons = page.querySelectorAll('[data-relation-view]');
    const graph = page.querySelector('#relations-stars');
    const map = page.querySelector('#relations-map');
    const graphTools = page.querySelector('#relations-stars-tools');
    const showView = (view, updateUrl = false) => {
      graph.hidden = view !== 'stars';
      graphTools.hidden = graph.hidden;
      map.hidden = view !== 'map';
      for (const button of buttons) {
        button.setAttribute('aria-pressed', String(button.dataset.relationView === view));
      }
      if (!graph.hidden) drawRelationStars(graph);
      if (updateUrl) {
        const url = new URL(location.href);
        if (view === 'stars') url.searchParams.set('view', 'stars');
        else url.searchParams.delete('view');
        history.replaceState(null, '', url);
      }
    };

    for (const button of buttons) {
      button.addEventListener('click', () => showView(button.dataset.relationView, true));
    }
    enableRelationStarDragging(graph, page.querySelector('#reset-relation-stars'));
    showView(new URLSearchParams(location.search).get('view') === 'stars' ? 'stars' : 'map');
  }

  function downloadBookHtml(title, chapters) {
    const sections = [...chapters].map(([chapter, topics]) => `
      <section class="chapter">
        <h2>${esc(chapter)}</h2>
        <ol>${topics.map(topic => `<li><strong>${esc(topic.name)}</strong>
          ${topic.description ? `<p>${esc(topic.description)}</p>` : ''}</li>`).join('')}</ol>
      </section>`).join('');
    const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { max-width: 780px; margin: 40px auto; padding: 0 22px; color: #182132; background: #fff; font: 16px/1.7 system-ui, sans-serif; }
  h1 { margin-bottom: 24px; font-size: 1.8rem; } h2 { margin: 0; font-size: 1.15rem; }
  .chapter { margin: 28px 0; border-top: 1px solid #ccd4e0; padding-top: 14px; }
  li { margin: 0 0 12px; break-inside: avoid; } p { margin: 2px 0 0; color: #42516a; }
  footer { margin: 36px 0; font-size: .85rem; } a { color: #295695; }
</style>
<body>
<main><h1>${esc(title)}</h1>${sections}</main>
<footer>数据源自 <a href="https://github.com/xiaoyang111222/cn-math-taxonomy">xiaoyang111222 / cn-math-taxonomy</a>，
依据 <a href="https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans">CC BY-NC 4.0</a>。本文件由知识星图按当前目录筛选整理。</footer>
</body>
</html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = title + '.html';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ==================== FULL-BOOK CHAPTER CATALOG MODAL ==================== */
  function setupBookModal() {
    const modal = document.getElementById('book-modal');
    const subjSel = document.getElementById('book-subject-select');
    const gradeSel = document.getElementById('book-grade-select');
    const domSel = document.getElementById('book-domain-select');
    const download = document.getElementById('book-download');

    subjSel.innerHTML = SUBJECT_META.map(s => `<option value="${s.id}">${s.name}</option>`).join('');

    function syncDropdowns() {
      const list = allTopics.filter(t => t.subject === state.bookSubject);
      const grades = [...new Set(list.map(t => t.grade))].sort((a, b) => a - b);
      const domains = [...new Set(list
        .filter(t => state.bookGrade === 'all' || String(t.grade) === state.bookGrade)
        .map(t => t.domain).filter(Boolean))].sort();
      gradeSel.innerHTML = `<option value="all">全部年级 / 册次 (${grades.length})</option>` +
        grades.map(g => `<option value="${g}" ${String(state.bookGrade) === String(g) ? 'selected' : ''}>${getGradeLabel(g)}</option>`).join('');
      if (!domains.includes(state.bookDomain)) state.bookDomain = 'all';
      domSel.innerHTML = `<option value="all">全部知识板块 (${domains.length})</option>` +
        domains.map(d => `<option value="${esc(d)}" ${state.bookDomain === d ? 'selected' : ''}>${esc(d)}</option>`).join('');
    }

    function renderBookChapters() {
      const list = allTopics.filter(t => {
        if (t.subject !== state.bookSubject) return false;
        if (state.bookGrade !== 'all' && String(t.grade) !== String(state.bookGrade)) return false;
        if (state.bookDomain !== 'all' && t.domain !== state.bookDomain) return false;
        return true;
      });

      // The source can append topics from an earlier semester during revisions.
      const semesterOrder = { 上: 0, 下: 1 };
      list.sort((a, b) => a.grade - b.grade
        || (semesterOrder[a.semester] ?? 2) - (semesterOrder[b.semester] ?? 2));
      const chapters = new Map();
      for (const t of list) {
        const ch = t.chapter || getGradeLabel(t.grade);
        if (!chapters.has(ch)) chapters.set(ch, []);
        chapters.get(ch).push(t);
      }

      const meta = SUBJECT_MAP[state.bookSubject];
      const title = `${meta.name} · ${state.bookGrade === 'all' ? '全学段' : getGradeLabel(Number(state.bookGrade))}`;
      document.getElementById('book-title').textContent = title + ' 全书知识点';
      const domain = state.bookDomain === 'all' ? '' : ' · ' + state.bookDomain;
      download.classList.toggle('hidden', state.bookGrade === 'all' || list.length === 0);
      download.onclick = () => downloadBookHtml(title + domain + ' · 知识点', chapters);
      document.getElementById('book-stats').innerHTML = `
        <span class="stat-pill">知识点<strong>${list.length}</strong></span>
        <span class="stat-pill">章节<strong>${chapters.size}</strong></span>
      `;

      const body = document.getElementById('book-chapters');
      if (list.length === 0) {
        body.innerHTML = `<div class="muted" style="text-align:center;padding:40px;">暂无匹配知识点</div>`;
        return;
      }

      let html = '';
      for (const [chName, items] of chapters) {
        html += `
          <div class="chapter-block">
            <div class="chapter-block-head">
              <div class="chapter-block-title">${esc(chName)}</div>
              <span class="badge">${items.length} 点</span>
            </div>
            <div class="topic-grid">
              ${items.map(t => `
                <div class="topic-card">
                  <div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
                      <span class="topic-card-name">${esc(t.name)}</span>
                      <span class="badge">${esc(t.domain || '')}</span>
                    </div>
                    <div class="topic-card-desc">${esc(t.description || '')}</div>
                  </div>
                  <div class="topic-card-actions">
                    <span class="muted" style="font-size:11px;">先修 ${(prereqMap.get(t.id) || []).length}</span>
                    <div style="display:flex;gap:5px;">
                      <button class="mini-btn bk-fly" data-id="${t.id}">✨ 飞去星图</button>
                      <button class="mini-btn mini-btn-accent bk-diag" data-id="${t.id}">🎯 考一下</button>
                    </div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }
      body.innerHTML = html;

      body.querySelectorAll('.bk-fly').forEach(b => b.addEventListener('click', () => locateTopicOnStarMap(b.dataset.id)));
      body.querySelectorAll('.bk-diag').forEach(b => b.addEventListener('click', () => {
        modal.classList.add('hidden');
        diagnoseFlow.open(b.dataset.id);
      }));
    }

    document.getElementById('open-book-btn').addEventListener('click', () => {
      if (state.subject !== 'all') state.bookSubject = state.subject;
      subjSel.value = state.bookSubject;
      state.bookGrade = 'all';
      state.bookDomain = 'all';
      syncDropdowns();
      renderBookChapters();
      modal.classList.remove('hidden');
    });
    document.getElementById('close-book').addEventListener('click', () => modal.classList.add('hidden'));

    subjSel.addEventListener('change', () => {
      state.bookSubject = subjSel.value;
      state.bookGrade = 'all';
      state.bookDomain = 'all';
      syncDropdowns();
      renderBookChapters();
    });
    gradeSel.addEventListener('change', () => {
      state.bookGrade = gradeSel.value;
      syncDropdowns();
      renderBookChapters();
    });
    domSel.addEventListener('change', () => { state.bookDomain = domSel.value; renderBookChapters(); });
  }

  /* ==================== GLOBAL SEARCH ==================== */
  function setupSearch() {
    const input = document.getElementById('global-search');
    const dropdown = document.getElementById('search-dropdown');

    function doSearch() {
      const q = input.value.trim().toLowerCase();
      if (!q) { dropdown.classList.add('hidden'); return; }
      const hits = [];
      for (const t of allTopics) {
        if (
          t.name.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q) ||
          (t.chapter && t.chapter.toLowerCase().includes(q))
        ) {
          hits.push(t);
        }
      }
      hits.sort((a, b) => Number(b.name.toLowerCase() === q || b.id.toLowerCase() === q)
        - Number(a.name.toLowerCase() === q || a.id.toLowerCase() === q));
      const shown = hits.slice(0, 20);
      if (shown.length === 0) {
        dropdown.innerHTML = `<div class="muted" style="padding:12px;text-align:center;font-size:12px;">未找到「${esc(q)}」</div>`;
      } else {
        dropdown.innerHTML = `<div class="sres-count">${hits.length} 个结果</div>` + shown.map(t => {
          const meta = SUBJECT_MAP[t.subject] || { name: t.subject, color: '#63B4FF' };
          return `
            <button class="search-item" data-id="${t.id}">
              <span class="search-item-title">${esc(t.name)}</span>
              <span class="search-item-tag" style="color:${meta.color};">${getStageName(t.grade)}${meta.name}</span>
            </button>
          `;
        }).join('');
        dropdown.querySelectorAll('.search-item').forEach(btn => {
          btn.addEventListener('click', () => {
            dropdown.classList.add('hidden');
            input.value = '';
            locateTopicOnStarMap(btn.dataset.id);
          });
        });
      }
      dropdown.classList.remove('hidden');
    }

    let timer = null;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(doSearch, 100); });
    input.addEventListener('focus', () => { if (input.value.trim()) doSearch(); });
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      clearTimeout(timer);
      doSearch();
      dropdown.querySelector('.search-item')?.click();
    });
    document.addEventListener('click', e => { if (!e.target.closest('.search-wrap')) dropdown.classList.add('hidden'); });
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); }
      if (e.key === 'Escape') dropdown.classList.add('hidden');
    });
  }

  /* ==================== AI SETTINGS ==================== */
  function setupSettings() {
    const modal = document.getElementById('settings-modal');
    const baseInput = document.getElementById('cfg-api-base');
    const keyInput = document.getElementById('cfg-api-key');
    const modelInput = document.getElementById('cfg-model');

    document.addEventListener('click', event => {
      if (!event.target.closest('[data-ai-settings]')) return;
      const cfg = getAIConfig();
      baseInput.value = cfg.apiBase || 'https://api.openai.com/v1';
      keyInput.value = cfg.apiKey || '';
      modelInput.value = cfg.model || 'gpt-4o-mini';
      modal.classList.remove('hidden');
    });
    document.getElementById('close-settings').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('save-settings').addEventListener('click', () => {
      saveAIConfig({
        apiBase: baseInput.value.trim(),
        apiKey: keyInput.value.trim(),
        model: modelInput.value.trim()
      });
      modal.classList.add('hidden');
      diagnoseFlow.refreshAIConfig();
    });
    document.getElementById('clear-settings').addEventListener('click', () => {
      localStorage.removeItem(AI_CFG_KEY);
      baseInput.value = ''; keyInput.value = ''; modelInput.value = '';
      diagnoseFlow.refreshAIConfig();
    });
  }

  /* ==================== INIT ==================== */
  async function init() {
    const params = new URLSearchParams(location.search);
    const inRelations = params.has('relations');
    if (inRelations) document.body.classList.add('relations-mode');
    const [topicsRes, depsRes] = await Promise.all([
      fetch('./data/topics.json'),
      fetch('./data/dependencies.json')
    ]);
    if (!topicsRes.ok || !depsRes.ok) throw new Error('星图数据请求失败');
    allTopics = await topicsRes.json();
    allDeps = await depsRes.json();

    for (const t of allTopics) {
      if (!t.subject) t.subject = 'math';
      topicMap.set(t.id, t);
    }
    for (const d of allDeps) {
      if (!prereqMap.has(d.topicId)) prereqMap.set(d.topicId, []);
      prereqMap.get(d.topicId).push(d);
      if (!downstreamMap.has(d.prerequisiteId)) downstreamMap.set(d.prerequisiteId, []);
      downstreamMap.get(d.prerequisiteId).push(d);
    }

    if (inRelations) {
      renderRelationsPage(params.get('relations'));
      document.getElementById('relations-page').classList.remove('hidden');
      document.getElementById('map-loading').hidden = true;
      return;
    }

    document.getElementById('total-stars-num').textContent = allTopics.length.toLocaleString('zh-CN');

    starMap = new window.StarMapEngine(
      document.getElementById('star-canvas'),
      document.getElementById('star-tooltip'),
      {
        onSelect: topic => openDrawer(topic),
        onClear: () => closeDrawer()
      }
    );

    diagnoseFlow = new window.DiagnoseFlow({
      topicMap,
      prereqMap,
      loadQuestions,
      getSubjectName,
      getGradeLabel,
      getAIConfig,
      onStatusUpdate: (id, status) => starMap.setStatus(id, status),
      onClearStatuses: () => starMap.clearStatuses(),
      onLocateTopic: id => locateTopicOnStarMap(id)
    });

    window.addEventListener('paste', e => {
      if (document.getElementById('diagnose-modal').classList.contains('hidden')) return;
      for (const item of (e.clipboardData?.items || [])) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) diagnoseFlow._handleImageFile(f);
          break;
        }
      }
    });

    // Bottom-left minimal controls
    document.getElementById('zoom-in').addEventListener('click', () => starMap.zoomBy(1.25));
    document.getElementById('zoom-out').addEventListener('click', () => starMap.zoomBy(0.8));
    document.getElementById('zoom-fit').addEventListener('click', () => {
      closeDrawer();
      starMap.setSelected(null, false);
      starMap.fitView(false);
    });

    const spinBtn = document.getElementById('toggle-spin');
    if (!starMap.spinning) {
      spinBtn.setAttribute('aria-pressed', 'false');
      spinBtn.textContent = '继续旋转';
    }
    spinBtn.addEventListener('click', () => {
      const next = spinBtn.getAttribute('aria-pressed') !== 'true';
      spinBtn.setAttribute('aria-pressed', String(next));
      spinBtn.textContent = next ? '暂停旋转' : '继续旋转';
      starMap.setSpinning(next);
    });

    const btn3d = document.getElementById('toggle-3d');
    btn3d.addEventListener('click', () => {
      const is3d = btn3d.getAttribute('aria-pressed') !== 'true';
      btn3d.setAttribute('aria-pressed', String(is3d));
      starMap.setMode(is3d ? '3d' : 'galaxy');
    });

    document.getElementById('close-drawer').addEventListener('click', () => {
      closeDrawer();
      starMap.setSelected(null, false);
    });
    document.getElementById('open-diagnose-btn').addEventListener('click', () => diagnoseFlow.open());
    document.getElementById('close-diagnose').addEventListener('click', () => diagnoseFlow.close());
    document.getElementById('brand-home').addEventListener('click', () => {
      closeDrawer();
      starMap.setSelected(null, false);
      state.subject = 'all';
      renderSubjectPills();
      starMap.setFilter({ subject: 'all', grade: 'all', domain: 'all' }, true);
    });

    setupSearch();
    setupBookModal();
    setupSettings();
    renderSubjectPills();

    const subjectNames = Object.fromEntries(SUBJECT_META.map(s => [s.id, s.name]));
    starMap.loadUniverse(allTopics, allDeps, subjectNames);
    if (params.has('topic')) locateTopicOnStarMap(params.get('topic'));
    document.getElementById('map-loading').hidden = true;
  }

  init().catch(error => {
    document.getElementById('map-loading').textContent = '星图加载失败，请刷新页面重试。';
    console.error(error);
  });
})();
