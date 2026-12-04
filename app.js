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
    document.body.classList.add('panel-open');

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

      <div class="chain-title">知识链路</div>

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
        <span>补漏<strong>${meta.stem ? '交互实验' : '精讲视频'}</strong></span>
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
    document.body.classList.remove('panel-open');
  }

  function locateTopicOnStarMap(topicId) {
    const t = topicMap.get(topicId);
    if (!t) return;
    document.getElementById('book-modal').classList.add('hidden');
    starMap.setSelected(t.id, true);
    openDrawer(t);
  }

  /* ==================== FULL-BOOK CHAPTER CATALOG MODAL ==================== */
  function setupBookModal() {
    const modal = document.getElementById('book-modal');
    const subjSel = document.getElementById('book-subject-select');
    const gradeSel = document.getElementById('book-grade-select');
    const domSel = document.getElementById('book-domain-select');

    subjSel.innerHTML = SUBJECT_META.map(s => `<option value="${s.id}">${s.name}</option>`).join('');

    function syncDropdowns() {
      const list = allTopics.filter(t => t.subject === state.bookSubject);
      const grades = [...new Set(list.map(t => t.grade))].sort((a, b) => a - b);
      const domains = [...new Set(list.map(t => t.domain).filter(Boolean))].sort();
      gradeSel.innerHTML = `<option value="all">全部年级 / 册次 (${grades.length})</option>` +
        grades.map(g => `<option value="${g}" ${String(state.bookGrade) === String(g) ? 'selected' : ''}>${getGradeLabel(g)}</option>`).join('');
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

      const chapters = new Map();
      for (const t of list) {
        const ch = t.chapter || getGradeLabel(t.grade);
        if (!chapters.has(ch)) chapters.set(ch, []);
        chapters.get(ch).push(t);
      }

      const meta = SUBJECT_MAP[state.bookSubject];
      document.getElementById('book-title').textContent = `${meta.name} · ${state.bookGrade === 'all' ? '全学段' : getGradeLabel(Number(state.bookGrade))} 全书知识点`;
      document.getElementById('book-stats').innerHTML = `
        <span class="stat-pill">知识点<strong>${list.length}</strong></span>
        <span class="stat-pill">章节<strong>${chapters.size}</strong></span>
        <span class="stat-pill">类型<strong>${meta.stem ? '理科·实验' : '文科·视频'}</strong></span>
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
    gradeSel.addEventListener('change', () => { state.bookGrade = gradeSel.value; renderBookChapters(); });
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

    document.getElementById('open-settings-btn').addEventListener('click', () => {
      const cfg = getAIConfig();
      baseInput.value = cfg.apiBase || 'https://api.openai.com/v1';
      keyInput.value = cfg.apiKey || '';
      modelInput.value = cfg.model || 'gpt-4o-mini';
      modal.classList.remove('hidden');
    });
    document.getElementById('close-settings').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('save-settings').addEventListener('click', () => {
      saveAIConfig({ apiBase: baseInput.value.trim(), apiKey: keyInput.value.trim(), model: modelInput.value.trim() });
      modal.classList.add('hidden');
    });
    document.getElementById('clear-settings').addEventListener('click', () => {
      localStorage.removeItem(AI_CFG_KEY);
      baseInput.value = ''; keyInput.value = ''; modelInput.value = '';
    });
  }

  /* ==================== INIT ==================== */
  async function init() {
    const [topicsRes, depsRes] = await Promise.all([
      fetch('./data/topics.json'),
      fetch('./data/dependencies.json')
    ]);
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
  }

  init();
})();
