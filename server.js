const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3457;
const ROOT = __dirname;
const DATA_DIR = fs.existsSync(path.join(__dirname, 'data', 'topics.json'))
  ? path.join(__dirname, 'data')
  : path.resolve(__dirname, '..', 'cn-math-taxonomy', 'data');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp'
};

// Load topics once for server-side AI matching
let topicsCache = null;
function getTopics() {
  if (!topicsCache) {
    const raw = fs.readFileSync(path.join(DATA_DIR, 'topics.json'), 'utf8');
    topicsCache = JSON.parse(raw).map(t => ({
      id: t.id,
      name: t.name,
      subject: t.subject || 'math',
      grade: t.grade,
      semester: t.semester || '',
      chapter: t.chapter || '',
      domain: t.domain || ''
    }));
  }
  return topicsCache;
}

function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function callOpenAICompatible({ apiBase, apiKey, model, imageDataUrl, subjectHint, gradeHint, candidateList }) {
  return new Promise((resolve, reject) => {
    const base = (apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const urlObj = new URL(endpoint);
    const lib = urlObj.protocol === 'https:' ? https : http;

    const systemPrompt = `你是中国 K12 学科诊断专家。请分析学生上传的错题图片，找出这道题主要考查的知识点，并从候选知识点列表中选出最匹配的 1 到 3 个知识点 ID。
必须严格返回纯 JSON（不要 markdown 代码块），格式：
{
  "problemSummary": "用一句话概括图片中的题目内容",
  "errorAnalysis": "简述学生可能卡住或容易出错的原因（2-3句话）",
  "matches": [
    { "id": "候选列表中的精确ID", "confidence": 0.92, "reason": "为什么匹配这个知识点" }
  ]
}`;

    const userText = `学科倾向：${subjectHint || '未指定'}，年级倾向：${gradeHint || '未指定'}。\n以下是候选知识点列表（格式：ID|名称|年级|章节）：\n${candidateList}\n\n请识别图片中的错题并匹配最相关的知识点 ID。`;

    const payload = JSON.stringify({
      model: model || 'gpt-4o-mini',
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'image_url', image_url: { url: imageDataUrl } }
          ]
        }
      ]
    });

    const req = lib.request(
      {
        hostname: urlObj.hostname,
        port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 45000
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`AI API HTTP ${res.statusCode}: ${text.slice(0, 300)}`));
          }
          try {
            const data = JSON.parse(text);
            const content = data.choices?.[0]?.message?.content || '';
            const cleaned = content.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
            resolve(JSON.parse(cleaned));
          } catch (e) {
            reject(new Error('AI 返回解析失败: ' + e.message));
          }
        });
      }
    );

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('AI 接口请求超时'));
    });
    req.write(payload);
    req.end();
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  // AI Vision Diagnose Endpoint
  if (urlPath === '/api/diagnose-image' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const { imageDataUrl, subjectHint, gradeHint, apiBase, apiKey, model } = body;

      if (!apiKey) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'NO_API_KEY', message: '未配置多模态 API Key，请配置或使用演示模式。' }));
        return;
      }

      const all = getTopics();
      let pool = all;
      if (subjectHint && subjectHint !== 'all') {
        pool = pool.filter(t => t.subject === subjectHint);
      }
      if (gradeHint && gradeHint !== 'all') {
        const g = Number(gradeHint);
        const near = pool.filter(t => Math.abs(t.grade - g) <= 1);
        if (near.length >= 15) pool = near;
      }
      const candidateList = pool
        .slice(0, 260)
        .map(t => `${t.id}|${t.name}|G${t.grade}|${t.chapter}`)
        .join('\n');

      const result = await callOpenAICompatible({
        apiBase,
        apiKey,
        model,
        imageDataUrl,
        subjectHint,
        gradeHint,
        candidateList
      });

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'AI_ERROR', message: err.message }));
    }
    return;
  }

  // Serve cn-math-taxonomy/data/*
  if (urlPath.startsWith('/data/')) {
    const rel = urlPath.slice('/data/'.length);
    const full = path.resolve(DATA_DIR, rel);
    if (!full.startsWith(DATA_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    fs.createReadStream(full).pipe(res);
    return;
  }

  // Serve static app files
  const target = urlPath === '/' ? path.join(ROOT, 'index.html') : path.resolve(ROOT, urlPath.slice(1));
  if (!target.startsWith(ROOT) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`K12 StarMap Explorer running at http://127.0.0.1:${PORT}`);
});
