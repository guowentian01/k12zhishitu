(function (global) {
  'use strict';

  const STEM_SUBJECTS = new Set(['math', 'physics', 'chemistry', 'biology', 'science', 'geography']);

  const DEMO_CASES = [
    {
      id: 'demo-math',
      tag: '理科 · 数学',
      title: '九上数学「配方法」错题',
      desc: '解方程 x² - 4x - 1 = 0 时常数项配错，沿先修图谱回溯至完全平方公式',
      subject: 'math',
      topicId: 'cnm_221',
      problemSummary: '用配方法解一元二次方程 x² - 4x - 1 = 0，学生在配方步骤写成了 (x - 2)² = 3。',
      errorAnalysis: '移项后两边未同步加上一次项系数一半的平方（漏加常数项 4），说明对「配方法」步骤或前置「完全平方公式」掌握不牢。'
    },
    {
      id: 'demo-physics',
      tag: '理科 · 物理',
      title: '九年级物理「欧姆定律应用」错题',
      desc: '串联分压电路计算总电阻与电流出错，沿先修星链回溯电学基础',
      subject: 'physics',
      topicId: 'cnp_073',
      problemSummary: '两个定值电阻 R₁=10Ω、R₂=20Ω 串联接在 6V 电源上，求通过 R₁ 的电流与 R₂ 两端电压。',
      errorAnalysis: '学生在计算电流时直接用 6V / 10Ω，混淆了串并联电路的电流与电阻规律，建议回溯前置欧姆定律与串联规律。'
    },
    {
      id: 'demo-chinese',
      tag: '文科 · 语文',
      title: '九上语文《沁园春·雪》鉴赏错题',
      desc: '词作意象与借景抒情分析偏题，沿先修星链复核诗词鉴赏基础',
      subject: 'chinese',
      topicId: 'cnc_j127',
      problemSummary: '赏析《沁园春·雪》上阕写景句子的作用，学生只答出了“写雪景很美”，漏掉借景抒情与铺垫作用。',
      errorAnalysis: '未能从意象、修辞与上下阕过渡结构切入鉴赏诗词，建议沿前置诗歌鉴赏知识点逐层排查卡点。'
    }
  ];

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function downloadReport(title, content) {
    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body { max-width: 820px; margin: 30px auto; padding: 0 20px; font: 16px/1.65 system-ui, sans-serif; color: #192538; overflow-wrap: anywhere; }
h1 { margin-bottom: 6px; color: #182e53; }
h3 { margin-top: 26px; color: #244d79; border-bottom: 1px solid #cbd5e1; }
h4, p { margin: 6px 0; }
.report-evidence, .report-plan li { margin-bottom: 12px; padding: 10px; border: 1px solid #cbd5e1; border-radius: 6px; break-inside: avoid; }
.report-plan { padding-left: 25px; }
.report-note, footer { color: #475569; font-size: 14px; }
footer { margin-top: 24px; }
@media print { body { max-width: none; margin: 0; padding: 0; } h3 { break-after: avoid; } }
</style></head><body><h1>知识星图 · 诊断报告</h1>${content}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = title.replace(/[\\/:*?"<>|]/g, '_') + '.html';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  class DiagnoseFlow {
    constructor(ctx) {
      this.ctx = ctx; // { topicMap, prereqMap, loadQuestions, getSubjectName, getGradeLabel, onStatusUpdate, onLocateTopic, getAIConfig }
      this.modalEl = document.getElementById('diagnose-modal');
      this.bodyEl = document.getElementById('diag-body');
      this.stepperEl = document.getElementById('diag-stepper');
      this.reset();
    }

    reset() {
      this.step = 1;
      this.visionRequest?.abort();
      this.visionRequest = null;
      this.imageRead = null;
      this.imageError = '';
      this.imageDataUrl = null;
      this.aiResult = null;
      this.subjectHint = 'all';
      this.gradeHint = 'all';

      // Traceback state
      this.originTopicId = null;
      this.currentTopicId = null;
      this.queue = [];           // stack/queue of topicIds to test
      this.tested = new Map();   // topicId -> 'mastered' | 'weak'
      this.traceLog = [];        // Ordered answer evidence for the current session
      this.currentQuestion = null;
      this.answeredCurrent = false;
      this.rootCauseId = null;
      this.allMastered = false;
    }

    open(directTopicId = null) {
      this.reset();
      this.modalEl.classList.remove('hidden');
      if (directTopicId) {
        const t = this.ctx.topicMap.get(directTopicId);
        if (t) {
          this.aiResult = {
            problemSummary: `直接从知识点「${t.name}」发起前置溯源诊断`,
            errorAnalysis: '系统将先考查该目标知识点；如果答错，会自动沿先修依赖图谱向上回溯，帮助找到值得优先复核的知识点。',
            matches: [{ id: t.id, confidence: 1, reason: '手动选定目标知识点' }]
          };
          this.startTraceback(t.id);
          return;
        }
      }
      this.renderStep1();
    }

    close() {
      this.modalEl.classList.add('hidden');
      this.visionRequest?.abort();
      this.visionRequest = null;
      this.imageRead = null;
      this.imageDataUrl = null;
      this.bodyEl.replaceChildren();
    }

    _updateStepper(stepNum) {
      this.step = stepNum;
      this.stepperEl.querySelectorAll('.step').forEach(el => {
        const s = Number(el.dataset.step);
        el.classList.remove('active', 'done');
        if (s < stepNum) el.classList.add('done');
        else if (s === stepNum) el.classList.add('active');
      });
    }

    refreshAIConfig() {
      if (this.step === 1 && !this.modalEl.classList.contains('hidden')) this.renderStep1();
    }

    /* ================= STEP 1: UPLOAD ================= */
    renderStep1() {
      this._updateStepper(1);
      const aiCfg = this.ctx.getAIConfig();
      const hasKey = !!aiCfg?.apiKey;

      this.bodyEl.innerHTML = `
        <div class="upload-zone" id="upload-zone">
          <input type="file" id="file-input" accept="image/jpeg,image/png,image/webp" class="hidden" />
          ${this.imageDataUrl ? `
            <img src="${this.imageDataUrl}" class="upload-preview-img" alt="错题预览" />
            <div style="font-size:12px;color:var(--muted);">点击或拖入新图片替换</div>
          ` : `
            <div style="font-size:36px;margin-bottom:8px;">📷</div>
            <div style="font-size:15px;font-weight:700;margin-bottom:4px;">点击上传 / 拖拽 / Ctrl+V 粘贴错题图片</div>
            <div class="muted" style="font-size:12px;">支持手写作业、试卷截图、练习册拍照（JPG / PNG / WebP）</div>
          `}
        </div>

        ${this.imageError ? `<p class="muted" role="alert">${esc(this.imageError)}</p>` : ''}
        ${hasKey ? `<p class="muted" style="font-size:12px">请先裁掉姓名、学校、班级、学号等信息。点击识别后，图片将发送至你配置的模型服务。本站不保存原图。</p>` : ''}

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px;">
          <div class="form-group" style="margin:0;">
            <label>学科倾向（可选，提升 AI 识别准确率）</label>
            <select id="diag-subj-hint">
              <option value="all">自动识别 / 全部学科</option>
              ${['math','physics','chemistry','biology','science','geography','chinese','english','history','morality','politics'].map(s =>
                `<option value="${s}" ${this.subjectHint === s ? 'selected' : ''}>${this.ctx.getSubjectName(s)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-group" style="margin:0;">
            <label>年级倾向（可选）</label>
            <select id="diag-grade-hint">
              <option value="all">不限年级</option>
              ${[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16].map(g =>
                `<option value="${g}" ${String(this.gradeHint) === String(g) ? 'selected' : ''}>${this.ctx.getGradeLabel(g)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;flex-wrap:wrap;">
          <div style="font-size:12px;color:var(--muted);">
            ${hasKey
              ? `✅ 正在使用你在当前浏览器保存的模型：<strong>${esc(aiCfg.model || 'gpt-4o-mini')}</strong>`
              : 'AI 识图需配置你自己的 API Key。手动选题和内置示例可以直接使用。'
            }
          </div>
          <div class="diagnosis-upload-actions">
            <button type="button" data-ai-settings class="${hasKey ? 'btn-ghost' : 'btn-primary'}">${hasKey ? '管理我的 API 配置' : '配置自己的 API Key'}</button>
            <button type="button" id="manual-diagnosis-btn" class="btn-ghost">手动选择知识点</button>
            ${hasKey && this.imageDataUrl ? '<button type="button" id="run-ai-btn" class="btn-primary">AI 识别错题知识点</button>' : ''}
          </div>
        </div>

        <div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--border);">
          <div style="font-size:13px;font-weight:700;margin-bottom:4px;">⚡ 零配置一键体验（内置典型错题场景）</div>
          <div class="muted" style="font-size:12px;">无需 API Key，直接体验「错题识别 → 沿先修图谱逐层考测 → 整理作答证据与复核建议」完整闭环：</div>
          <div class="demo-grid">
            ${DEMO_CASES.map(d => `
              <button class="demo-card" data-demo="${d.id}">
                <span class="badge ${STEM_SUBJECTS.has(d.subject) ? 'badge-cyan' : 'badge-purple'}">${d.tag}</span>
                <div class="demo-card-title">${d.title}</div>
                <div class="demo-card-desc">${d.desc}</div>
              </button>
            `).join('')}
          </div>
        </div>
      `;

      const zone = document.getElementById('upload-zone');
      const fileInput = document.getElementById('file-input');

      zone.addEventListener('click', () => fileInput.click());
      zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
      zone.addEventListener('drop', e => {
        e.preventDefault();
        zone.classList.remove('dragover');
        const file = e.dataTransfer.files?.[0];
        if (file) this._handleImageFile(file);
      });
      fileInput.addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (file) this._handleImageFile(file);
      });

      document.getElementById('diag-subj-hint').addEventListener('change', e => { this.subjectHint = e.target.value; });
      document.getElementById('diag-grade-hint').addEventListener('change', e => { this.gradeHint = e.target.value; });

      this.bodyEl.querySelector('#run-ai-btn')?.addEventListener('click', () => this._runAIVision());
      this.bodyEl.querySelector('#manual-diagnosis-btn').addEventListener('click', () => this.pickTopicManually());

      this.bodyEl.querySelectorAll('[data-demo]').forEach(btn => {
        btn.addEventListener('click', () => {
          const demo = DEMO_CASES.find(x => x.id === btn.dataset.demo);
          if (!demo) return;
          this.aiResult = {
            isDemo: true,
            problemSummary: demo.problemSummary,
            errorAnalysis: demo.errorAnalysis,
            matches: [{ id: demo.topicId, confidence: 0.96, reason: 'AI 视觉识别与错因语义匹配（演示数据）' }]
          };
          this.renderStep2();
        });
      });
    }

    async _handleImageFile(file) {
      const reading = {};
      this.imageRead = reading;
      this.imageDataUrl = null;
      const image = new Image();
      const url = URL.createObjectURL(file);
      try {
        if (file.size > 20 * 1024 * 1024) throw new Error('图片超过 20 MB，请裁剪后再上传。');
        image.src = url;
        await image.decode();
        if (this.imageRead !== reading) return;
        const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        this.imageDataUrl = canvas.toDataURL('image/jpeg', 0.89);
        this.imageError = '';
      } catch (error) {
        if (this.imageRead !== reading) return;
        this.imageError = file.size > 20 * 1024 * 1024
          ? error.message
          : '无法读取这张图片，请改用 JPG、PNG 或 WebP。';
      } finally {
        URL.revokeObjectURL(url);
      }
      this.renderStep1();
    }

    pickTopicManually() {
      this.imageRead = null;
      this.imageDataUrl = null;
      this.aiResult = {
        sourceLabel: '手动选择知识点',
        problemSummary: '搜索要考测的知识点，即可开始前置溯源诊断。',
        matches: []
      };
      this.renderStep2();
    }

    async _runAIVision() {
      const aiCfg = this.ctx.getAIConfig();
      if (!aiCfg?.apiKey || !this.imageDataUrl) return;

      const controller = new AbortController();
      this.visionRequest = controller;
      const signal = controller.signal;
      const imageDataUrl = this.imageDataUrl;
      this.imageDataUrl = null;
      this._updateStepper(2);
      this.bodyEl.innerHTML = `
        <div style="text-align:center;padding:56px 20px;">
          <div style="font-size:38px;margin-bottom:12px;">🧠</div>
          <div style="font-size:16px;font-weight:700;margin-bottom:6px;">AI 正在解析错题图片并匹配 K12 知识图谱...</div>
          <div class="muted" style="font-size:13px;">正在调用 ${esc(aiCfg.model || 'gpt-4o-mini')} 识别题干、错因与关联知识点</div>
        </div>
      `;

      try {
        let data = null;
        const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';

        if (isLocal) {
          try {
            const res = await fetch('./api/diagnose-image', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal,
              body: JSON.stringify({
                imageDataUrl,
                subjectHint: this.subjectHint,
                gradeHint: this.gradeHint,
                apiBase: aiCfg.apiBase,
                apiKey: aiCfg.apiKey,
                model: aiCfg.model
              })
            });
            if (res.ok) data = await res.json();
          } catch (error) {
            if (signal.aborted) throw error;
            // Fall through to direct browser call
          }
        }

        if (!data) {
          // Direct OpenAI-compatible Vision API call (works on GitHub Pages / pure static hosting!)
          let pool = [...this.ctx.topicMap.values()];
          if (this.subjectHint && this.subjectHint !== 'all') {
            pool = pool.filter(t => t.subject === this.subjectHint);
          }
          if (this.gradeHint && this.gradeHint !== 'all') {
            const g = Number(this.gradeHint);
            const near = pool.filter(t => Math.abs(t.grade - g) <= 1);
            if (near.length >= 15) pool = near;
          }
          const candidateList = pool
            .slice(0, 260)
            .map(t => `${t.id}|${t.name}|G${t.grade}|${t.chapter || ''}`)
            .join('\n');

          const base = (aiCfg.apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
          const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
          const res = await fetch(endpoint, {
            method: 'POST',
            signal,
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${aiCfg.apiKey}`
            },
            body: JSON.stringify({
              model: aiCfg.model || 'gpt-4o-mini',
              temperature: 0.2,
              messages: [
                {
                  role: 'system',
                  content: '你是中国 K12 学科诊断专家。请分析学生上传的错题图片，从候选知识点列表中选出最匹配的 1 到 3 个知识点 ID。严格返回纯 JSON（不要 markdown 代码块）：{"problemSummary":"一句话概括题目","errorAnalysis":"简述错因","matches":[{"id":"候选ID","confidence":0.92,"reason":"匹配原因"}]}'
                },
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: `学科倾向：${this.subjectHint}，年级倾向：${this.gradeHint}。\n候选知识点（ID|名称|年级|章节）：\n${candidateList}` },
                    { type: 'image_url', image_url: { url: imageDataUrl } }
                  ]
                }
              ]
            })
          });
          if (!res.ok) {
            const errTxt = await res.text();
            throw new Error(`AI API HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
          }
          const raw = await res.json();
          const content = raw.choices?.[0]?.message?.content || '';
          const cleaned = content.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
          data = JSON.parse(cleaned);
        }

        if (signal.aborted) return;
        const validMatches = (data.matches || []).filter(m => this.ctx.topicMap.has(m.id));
        if (validMatches.length === 0) {
          const fb = this._pickFallbackTopic();
          if (fb) validMatches.push({ id: fb.id, confidence: 0.7, reason: '模型未命中精确 ID，请手动确认知识点' });
        }
        this.aiResult = {
          problemSummary: data.problemSummary || '已完成图片识别',
          errorAnalysis: validMatches.length ? data.errorAnalysis || '' : '未能匹配知识点，请从下方手动选择。',
          matches: validMatches
        };
        this.renderStep2();
      } catch (err) {
        if (signal.aborted) return;
        this.aiResult = {
          problemSummary: 'AI 接口调用异常：' + err.message,
          errorAnalysis: '你可以检查模型配置，或在下方搜索知识点继续诊断。',
          matches: []
        };
        this.renderStep2();
      } finally {
        if (this.visionRequest === controller) this.visionRequest = null;
      }
    }

    _pickFallbackTopic() {
      if (this.subjectHint !== 'all') {
        for (const t of this.ctx.topicMap.values()) {
          if (t.subject === this.subjectHint && (this.ctx.prereqMap.get(t.id) || []).length > 0) return t;
        }
      }
      return this.ctx.topicMap.get('cnm_221');
    }

    /* ================= STEP 2: AI RESULT & CONFIRM ================= */
    renderStep2() {
      this._updateStepper(2);
      const r = this.aiResult;
      const primaryMatch = r.matches[0];

      this.bodyEl.innerHTML = `
        <div style="display:grid;grid-template-columns:${this.imageDataUrl ? '240px 1fr' : '1fr'};gap:16px;align-items:start;">
          ${this.imageDataUrl ? `
            <div style="background:rgba(6,9,19,0.65);border:1px solid var(--border);border-radius:12px;padding:10px;text-align:center;">
              <img src="${this.imageDataUrl}" style="max-width:100%;max-height:220px;border-radius:8px;" alt="错题图" />
              <div class="muted" style="font-size:11px;margin-top:6px;">已上传错题图片</div>
            </div>
          ` : ''}
          <div>
            <div style="background:var(--surface);border:1px solid var(--border-strong);border-radius:12px;padding:14px 16px;margin-bottom:14px;">
              <div style="font-size:12px;color:var(--cyan);font-weight:700;margin-bottom:4px;">${esc(r.sourceLabel || '🔍 AI 错题分析')}</div>
              <div style="font-weight:600;margin-bottom:6px;">${esc(r.problemSummary)}</div>
              <div class="muted" style="font-size:13px;">${esc(r.errorAnalysis)}</div>
            </div>

            ${r.matches.length ? '<div style="font-size:13px;font-weight:700;margin-bottom:8px;">匹配到的目标知识点（点击即可开始沿先修星链溯源考测）</div>' : ''}
            <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px;">
              ${r.matches.map((m, idx) => {
                const t = this.ctx.topicMap.get(m.id);
                if (!t) return '';
                const pres = this.ctx.prereqMap.get(t.id) || [];
                return `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:11px;border:1px solid ${idx === 0 ? 'var(--cyan)' : 'var(--border)'};background:rgba(15,22,42,0.75);">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span style="font-weight:700;font-size:15px;">${esc(t.name)}</span>
                        <span class="badge badge-cyan">${this.ctx.getSubjectName(t.subject)}</span>
                        <span class="badge">${this.ctx.getGradeLabel(t.grade)}</span>
                        <span class="badge badge-green">匹配度 ${Math.round((m.confidence || 0.9) * 100)}%</span>
                      </div>
                      <div class="muted" style="font-size:12px;margin-top:4px;">${esc(m.reason || t.chapter)} · 上游先修知识点 ${pres.length} 个</div>
                    </div>
                    <button class="btn-primary start-trace-btn" data-topic="${t.id}">开始溯源考测 →</button>
                  </div>
                `;
              }).join('')}
            </div>

            <div style="padding-top:12px;border-top:1px solid var(--border);">
              <div class="muted" style="font-size:12px;margin-bottom:6px;">搜索要诊断的知识点</div>
              <div style="display:flex;gap:8px;">
                <input id="manual-topic-search" type="text" placeholder="输入知识点名称（如：二次函数、勾股定理、现在完成时）..." style="flex:1;padding:8px 12px;border-radius:8px;border:1px solid var(--border-strong);background:rgba(6,9,19,0.75);color:var(--text);" />
              </div>
              <div id="manual-topic-results" style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;"></div>
            </div>
          </div>
        </div>

        <div style="margin-top:16px;display:flex;justify-content:space-between;">
          <button id="back-step1" class="btn-ghost">← 重新上传</button>
          ${primaryMatch ? `<button class="btn-primary start-trace-btn" data-topic="${primaryMatch.id}">确认并开始考测 →</button>` : ''}
        </div>
      `;

      document.getElementById('back-step1').addEventListener('click', () => this.renderStep1());
      this.bodyEl.querySelectorAll('.start-trace-btn').forEach(btn => {
        btn.addEventListener('click', () => this.startTraceback(btn.dataset.topic));
      });

      const manualInput = document.getElementById('manual-topic-search');
      const manualRes = document.getElementById('manual-topic-results');
      manualInput.addEventListener('input', () => {
        const q = manualInput.value.trim().toLowerCase();
        if (!q) { manualRes.innerHTML = ''; return; }
        const hits = [];
        for (const t of this.ctx.topicMap.values()) {
          if (t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)) {
            hits.push(t);
            if (hits.length >= 8) break;
          }
        }
        manualRes.innerHTML = hits.map(t => `
          <button class="mini-btn mini-btn-accent pick-manual" data-topic="${t.id}">
            ${esc(t.name)} (${this.ctx.getSubjectName(t.subject)}·${this.ctx.getGradeLabel(t.grade)})
          </button>
        `).join('');
        manualRes.querySelectorAll('.pick-manual').forEach(b => {
          b.addEventListener('click', () => this.startTraceback(b.dataset.topic));
        });
      });
    }

    /* ================= STEP 3: ADAPTIVE PREREQUISITE TRACEBACK ================= */
    async startTraceback(topicId) {
      this.originTopicId = topicId;
      this.tested.clear();
      this.traceLog = [];
      this.queue = [topicId];
      this.rootCauseId = null;
      this.allMastered = false;

      if (this.ctx.onClearStatuses) this.ctx.onClearStatuses();
      await this._advanceNextTopic();
    }

    async _advanceNextTopic() {
      // Find next untested topic from queue
      while (this.queue.length > 0 && this.tested.has(this.queue[0])) {
        this.queue.shift();
      }

      if (this.queue.length === 0) {
        this._finalizeDiagnosis();
        return;
      }

      const nextId = this.queue.shift();
      const topic = this.ctx.topicMap.get(nextId);
      if (!topic) {
        await this._advanceNextTopic();
        return;
      }

      this.currentTopicId = nextId;
      this.answeredCurrent = false;
      this._updateStepper(3);

      // Show loading while lazy-loading subject questions
      this.bodyEl.innerHTML = `<div style="text-align:center;padding:48px;" class="muted">正在加载「${esc(topic.name)}」诊断题...</div>`;
      const qMap = await this.ctx.loadQuestions(topic.subject);
      const list = qMap.get(nextId) || [];

      // Prefer a standard or basic multiple-choice question first for smooth interaction
      const sorted = [...list].sort((a, b) => {
        const score = q => (q.type === 'choice' ? 0 : 10) + (q.difficulty === 'basic' ? 0 : q.difficulty === 'standard' ? 1 : 2);
        return score(a) - score(b);
      });

      this.currentQuestion = sorted[0] || (topic.diagnostic_question ? {
        id: topic.id + '_diag',
        type: 'short',
        difficulty: 'basic',
        prompt: topic.diagnostic_question.question,
        answer: topic.diagnostic_question.answer,
        explanation: '来自知识点内置自检题'
      } : null);

      this.renderStep3();
    }

    renderStep3() {
      const topic = this.ctx.topicMap.get(this.currentTopicId);
      const q = this.currentQuestion;
      const isOrigin = this.currentTopicId === this.originTopicId;
      const pres = this.ctx.prereqMap.get(this.currentTopicId) || [];

      const chainHtml = [
        ...this.traceLog.map(item => {
          const t = this.ctx.topicMap.get(item.id);
          const icon = item.status === 'mastered' ? '✓' : '✗';
          return `<span class="trace-node ${item.status}">${icon} ${esc(t ? t.name : item.id)}</span>`;
        }),
        `<span class="trace-node current">🎯 正在考测：${esc(topic.name)}</span>`
      ].join('<span class="trace-arrow">→</span>');

      this.bodyEl.innerHTML = `
        <div class="trace-chain">${chainHtml}</div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="badge badge-cyan">${isOrigin ? '起点目标知识点' : '向上回溯前置知识点'}</span>
            <span style="font-size:16px;font-weight:700;">${esc(topic.name)}</span>
            <span class="badge">${this.ctx.getSubjectName(topic.subject)} · ${this.ctx.getGradeLabel(topic.grade)}</span>
          </div>
          <span class="muted" style="font-size:12px;">该点还有 ${pres.length} 个上游前置</span>
        </div>

        <div class="quiz-box">
          ${q ? `
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span class="badge badge-purple">${q.type === 'choice' ? '选择题' : '自检/计算题'} · ${q.difficulty || 'standard'}</span>
              <span class="muted" style="font-size:11px;font-family:monospace;">${esc(q.id)}</span>
            </div>
            <div class="quiz-prompt">${esc(q.prompt)}</div>

            ${q.choices && q.choices.length ? `
              <div class="quiz-choices" id="quiz-choices">
                ${q.choices.map(c => `
                  <button class="quiz-choice" data-key="${esc(c.key)}">
                    <strong style="color:var(--cyan);min-width:20px;">${esc(c.key)}.</strong>
                    <span>${esc(c.text)}</span>
                  </button>
                `).join('')}
              </div>
            ` : `
              <div style="display:flex;gap:8px;margin-bottom:10px;">
                <input id="numeric-input" type="text" placeholder="输入你的答案后点击核对..." style="flex:1;padding:9px 12px;border-radius:8px;border:1px solid var(--border-strong);background:rgba(6,9,19,0.75);color:var(--text);" />
                <button id="reveal-short-btn" class="btn-primary">核对答案</button>
              </div>
              <div id="short-judge" class="hidden" style="margin-top:10px;display:flex;gap:8px;align-items:center;">
                <span class="muted" style="font-size:12px;">核对后请如实判定：</span>
                <button id="judge-right" class="btn-primary" style="background:linear-gradient(135deg,#059669,#10b981);">✓ 我做对了</button>
                <button id="judge-wrong" class="btn-primary" style="background:linear-gradient(135deg,#dc2626,#ef4444);">✗ 没做对（继续向上溯源）</button>
              </div>
            `}

            <div id="quiz-feedback" class="quiz-feedback hidden"></div>
          ` : `
            <div class="muted">该知识点暂无配套题，请直接判定掌握情况：</div>
            <div style="margin-top:12px;display:flex;gap:10px;">
              <button id="judge-right" class="btn-primary">✓ 自评会做</button>
              <button id="judge-wrong" class="btn-ghost">✗ 自评不会（继续溯源）</button>
            </div>
          `}
        </div>

        <div style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <button id="stop-trace-btn" class="btn-ghost">结束诊断并生成报告</button>
          <div id="next-step-slot"></div>
        </div>
      `;

      document.getElementById('stop-trace-btn').addEventListener('click', () => this._finalizeDiagnosis());

      // Bind choice buttons
      const choicesEl = document.getElementById('quiz-choices');
      if (choicesEl) {
        choicesEl.querySelectorAll('.quiz-choice').forEach(btn => {
          btn.addEventListener('click', () => {
            if (this.answeredCurrent) return;
            this.answeredCurrent = true;
            const key = btn.dataset.key;
            const isRight = key === q.answer;

            choicesEl.querySelectorAll('.quiz-choice').forEach(b => {
              b.disabled = true;
              if (b.dataset.key === q.answer) b.classList.add('correct');
              else if (b.dataset.key === key && !isRight) b.classList.add('wrong');
            });

            this._recordAnswer(isRight, q, key);
          });
        });
      }

      // Bind short/numeric self-check
      const revealBtn = document.getElementById('reveal-short-btn');
      if (revealBtn) {
        revealBtn.addEventListener('click', () => {
          const fb = document.getElementById('quiz-feedback');
          fb.innerHTML = `
            <div><strong>参考答案：</strong><span style="color:var(--green);font-weight:700;">${esc(q.answer)}</span></div>
            ${q.explanation ? `<div class="muted" style="margin-top:4px;">解析：${esc(q.explanation)}</div>` : ''}
          `;
          fb.classList.remove('hidden');
          document.getElementById('short-judge').classList.remove('hidden');
        });
      }

      const jRight = document.getElementById('judge-right');
      const jWrong = document.getElementById('judge-wrong');
      if (jRight) jRight.addEventListener('click', () => { if (!this.answeredCurrent) { this.answeredCurrent = true; this._recordAnswer(true, q); } });
      if (jWrong) jWrong.addEventListener('click', () => { if (!this.answeredCurrent) { this.answeredCurrent = true; this._recordAnswer(false, q); } });
    }

    _recordAnswer(isRight, q, selectedKey) {
      const id = this.currentTopicId;
      const status = isRight ? 'mastered' : 'weak';
      this.tested.set(id, status);
      this.traceLog.push({ id, status, question: q, selectedKey });
      if (this.ctx.onStatusUpdate) this.ctx.onStatusUpdate(id, status);

      let nextHint = '';
      if (!isRight) {
        // Push untested prerequisites (hard first, then soft) to the front of queue (DFS traceback!)
        const pres = [...(this.ctx.prereqMap.get(id) || [])]
          .sort((a, b) => (a.strength === 'hard' ? 0 : 1) - (b.strength === 'hard' ? 0 : 1));
        const untestedPres = pres.filter(p => !this.tested.has(p.prerequisiteId) && this.ctx.topicMap.has(p.prerequisiteId));

        if (untestedPres.length > 0) {
          // Prioritize up to 2 most direct prerequisites so quiz stays crisp & focused
          const toPush = untestedPres.slice(0, 2).map(p => p.prerequisiteId);
          this.queue = [...toPush, ...this.queue.filter(x => !toPush.includes(x))];
          const names = toPush.map(pid => `「${this.ctx.topicMap.get(pid).name}」`).join('、');
          nextHint = `该知识点尚未过关，系统将沿先修星轨自动回溯考查前置：<strong>${names}</strong>。`;
        } else {
          // No untested prerequisites left -> we hit the root cause!
          this.rootCauseId = id;
          this.queue = [];
          nextHint = `已找到一个需要优先复核的知识点。`;
        }
      } else {
        if (id === this.originTopicId) {
          this.allMastered = true;
          this.queue = [];
          nextHint = `目标知识点本题答对，可以查看本次诊断报告。`;
        } else {
          nextHint = `该前置知识点本题通过。可继续检查其他待测知识点。`;
        }
      }

      const fb = document.getElementById('quiz-feedback');
      if (fb) {
        fb.style.borderLeftColor = isRight ? 'var(--green)' : 'var(--red)';
        fb.innerHTML = `
          <div style="font-weight:700;color:${isRight ? 'var(--green)' : 'var(--red)'};margin-bottom:4px;">
            ${selectedKey != null ? (isRight ? '✓ 本题答对' : '✗ 本题答错') : (isRight ? '✓ 本次自评通过' : '✗ 本次自评未通过')}
          </div>
          ${q ? `<div><strong>正确答案：</strong>${esc(q.answer)}</div>` : ''}
          ${q && q.explanation ? `<div class="muted" style="margin-top:4px;">解析：${esc(q.explanation)}</div>` : ''}
          <div style="margin-top:8px;color:var(--cyan);">${nextHint}</div>
        `;
        fb.classList.remove('hidden');
      }

      const nextSlot = document.getElementById('next-step-slot');
      if (nextSlot) {
        const hasMore = this.queue.some(x => !this.tested.has(x));
        nextSlot.innerHTML = `<button id="go-next-q" class="btn-primary">${hasMore ? '继续考测下一前置 →' : '查看诊断报告 →'}</button>`;
        document.getElementById('go-next-q').addEventListener('click', () => this._advanceNextTopic());
      }
    }

    /* ================= STEP 4: DIAGNOSIS REPORT ================= */
    _finalizeDiagnosis() {
      // Determine root cause: deepest weak node whose tested prerequisites are all mastered (or has no weak prerequisites)
      if (!this.rootCauseId && !this.allMastered) {
        const weakIds = this.traceLog.filter(x => x.status === 'weak').map(x => x.id);
        for (let i = weakIds.length - 1; i >= 0; i--) {
          const wid = weakIds[i];
          const pres = this.ctx.prereqMap.get(wid) || [];
          const hasWeakPre = pres.some(p => this.tested.get(p.prerequisiteId) === 'weak');
          if (!hasWeakPre) {
            this.rootCauseId = wid;
            break;
          }
        }
        if (!this.rootCauseId && weakIds.length > 0) {
          this.rootCauseId = weakIds[weakIds.length - 1];
        }
      }

      if (this.rootCauseId && this.ctx.onStatusUpdate) {
        this.ctx.onStatusUpdate(this.rootCauseId, 'root');
      }

      this.renderStep4();
    }

    renderStep4() {
      this._updateStepper(4);
      this.imageDataUrl = null;
      const origin = this.ctx.topicMap.get(this.originTopicId);
      const focus = this.ctx.topicMap.get(this.rootCauseId) || origin;
      const title = `知识星图诊断报告 · ${origin.name}`;
      const topicLabel = topic => [this.ctx.getSubjectName(topic.subject),
        this.ctx.getGradeLabel(topic.grade), topic.chapter].filter(Boolean).join(' · ');
      const records = this.traceLog;
      const needsReview = records.filter(record => record.status === 'weak');
      const focusOrder = [
        ...needsReview.filter(record => record.id === this.rootCauseId),
        ...needsReview.filter(record => record.id !== this.rootCauseId).reverse()
      ];
      const checked = needsReview.length ? needsReview.map(record => record.id) : [origin.id];
      const untested = [...new Set([
        ...this.queue,
        ...checked.flatMap(id => (this.ctx.prereqMap.get(id) || []).map(p => p.prerequisiteId))
      ])].filter(id => this.ctx.topicMap.has(id) && !this.tested.has(id));

      const summary = this.rootCauseId
        ? (focus.id === origin.id
          ? `「${origin.name}」本次待复核。建议先核对该知识点的作答过程，再决定是否补测前置。`
          : `建议先复核「${focus.name}」，再回到目标知识点「${origin.name}」核对应用。`)
        : this.allMastered ? '目标知识点本次通过。可复看原题过程，确认卡在读题、方法选择、计算还是表达。'
        : '本次尚无作答记录。建议从目标知识点开始，补齐考测证据后再判断。';
      const evidence = records.map(({ id, status, question, selectedKey }) => {
        const topic = this.ctx.topicMap.get(id);
        const passed = status === 'mastered';
        const isChoice = selectedKey != null;
        const result = isChoice ? (passed ? '答对' : '答错') : (passed ? '自评通过' : '自评未通过');
        const formatChoice = key => [key, question.choices?.find(choice => choice.key === key)?.text].filter(Boolean).join(' · ');
        return `<article class="report-evidence">
          <h4>${esc(topic.name)} <span class="report-result ${passed ? 'pass' : 'review'}">${result}</span></h4>
          <p class="report-note">${esc(topicLabel(topic))} · ${isChoice ? '选择题自动判分' : question ? '核对参考答案后自评' : '暂无配套题，直接自评'}</p>
          ${question ? `<p><strong>题目</strong> ${esc(question.prompt)}</p>
            ${isChoice ? `<p><strong>本次选择</strong> ${esc(formatChoice(selectedKey))}</p>` : ''}
            <p><strong>参考答案</strong> ${esc(isChoice ? formatChoice(question.answer) : question.answer)}</p>
            ${question.explanation ? `<p><strong>题目解析</strong> ${esc(question.explanation)}</p>` : ''}` : ''}
        </article>`;
      }).join('');

      const reviewPlan = focusOrder.map(record => {
        const topic = this.ctx.topicMap.get(record.id);
        const location = topic.chapter ? `翻到「${topic.chapter}」，` : '';
        const action = record.selectedKey != null
          ? '请学生先解释为什么选了这个选项，再对照解析指出哪一步用错了条件、概念或规则。'
          : '请学生独立口述思路或写出关键步骤，由老师核对概念、条件和过程。';
        return `<li><strong>${esc(topic.name)}</strong>
          ${topic.description ? `<p><strong>复核目标</strong> ${esc(topic.description)}</p>` : ''}
          <p>${esc(location)}${action}随后换一道同考点、不同题面的问题，确认能独立说清依据并完成关键步骤。</p></li>`;
      }).join('');
      const followUp = needsReview.length
        ? `复核完上述知识点后，请学生重新解释「${origin.name}」相关题目的关键步骤，再做一次独立判断。能说明为什么这样做、遇到什么条件不能这样做，可作为本轮复核通过的依据。`
        : this.allMastered
          ? `请学生复述「${origin.name}」相关题目的条件、所用方法和关键依据，再换一道题面不同的同考点题确认是否能独立完成。`
          : `先完成「${origin.name}」的考测，并让学生保留关键作答步骤，方便老师区分知识理解和解题过程的问题。`;
      const stamp = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' }).format(new Date());
      const content = `
        <p class="report-note">${this.aiResult?.isDemo ? '演示数据 · ' : ''}生成时间（北京时间） ${esc(stamp)}</p>
        <h3>诊断概览</h3>
        <p><strong>目标知识点</strong> ${esc(origin.name)} · ${esc(topicLabel(origin))}</p>
        <p><strong>本次覆盖</strong> 已记录 ${records.length} 个知识点 · ${records.length - needsReview.length} 个通过 · ${needsReview.length} 个待复核</p>
        <p>${esc(summary)}</p>
        <p class="report-note">每个知识点本次最多考查一题，部分结果来自自评。结论供老师结合原题、解题过程与课堂表现复核。</p>
        <h3>老师跟进建议</h3>
        ${reviewPlan ? `<ol class="report-plan">${reviewPlan}</ol>` : ''}
        <p><strong>下一步</strong> ${esc(followUp)}</p>
        <h3>逐项作答记录</h3>
        ${evidence || '<p>尚无作答记录。</p>'}
        <h3>本次覆盖边界</h3>
        <p>${untested.length ? `以下已考查范围附近的知识点暂无本次结果，可在复核仍有疑问时按需补测。<br>${untested.map(id => esc(this.ctx.topicMap.get(id).name)).join('、')}`
          : '本报告仅覆盖上面实际记录的知识点。'}</p>
        <footer class="report-note">知识图谱及题库数据来自 <a href="https://github.com/xiaoyang111222/cn-math-taxonomy">xiaoyang111222 / cn-math-taxonomy</a>，采用 <a href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a> 许可。知识星图按本次测评整理。</footer>`;

      this.bodyEl.innerHTML = `
        <section class="diagnosis-report">
          <header class="diagnosis-report-header">
            <h3>诊断报告</h3>
            <button id="download-diagnosis" type="button" class="btn-primary">下载报告（HTML）</button>
          </header>
          <div class="diagnosis-report-content">${content}</div>
        </section>
        <div class="modal-footer-actions">
          <button id="diag-again-btn" class="btn-ghost">诊断下一道错题</button>
          <button id="finish-diag-btn" class="btn-primary">返回星图查看${this.rootCauseId ? '待复核点' : '目标知识点'}</button>
        </div>`;

      document.getElementById('download-diagnosis').addEventListener('click', () => downloadReport(title, content));
      document.getElementById('diag-again-btn').addEventListener('click', () => {
        this.reset();
        this.renderStep1();
      });
      document.getElementById('finish-diag-btn').addEventListener('click', () => {
        this.close();
        if (this.ctx.onLocateTopic) this.ctx.onLocateTopic(focus.id);
      });
    }
  }

  global.DiagnoseFlow = DiagnoseFlow;
})(window);
