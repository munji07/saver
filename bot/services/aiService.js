const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const labels = require('../../ai/dataset/labels.json');
const similarityService = require('./similarityService');

const AI_DIR = path.join(__dirname, '../../ai');
const MODELS_DIR = process.env.AI_MODEL_DIR || path.join(AI_DIR, 'models');
const MODEL_PATH = path.join(MODELS_DIR, 'model_int8.onnx');
const META_PATH = path.join(MODELS_DIR, 'meta.json');
const PREDICT_PY = path.join(AI_DIR, 'inference', 'predict.py');
const FIELD_ORDER = ['nickname', ...Object.keys(labels.fields)];

let session = null;
let meta = null;
let loadError = null;
let ort = null;

function loadModel() {
  if (session) return true;
  if (loadError) return false;
  try {
    if (!fs.existsSync(MODEL_PATH) || !fs.existsSync(META_PATH)) return false;
    ort = require('onnxruntime-node');
    meta = JSON.parse(fs.readFileSync(META_PATH, 'utf-8'));
    return true;
  } catch (err) {
    loadError = err;
    console.error('[ai] model load failed:', err.message);
    return false;
  }
}

async function ensureSession() {
  if (session) return session;
  if (!loadModel()) return null;
  session = await ort.InferenceSession.create(MODEL_PATH);
  return session;
}

function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((v) => v / sum);
}

// Viterbi 디코드. emissions: T x K, meta의 CRF 파라미터와 BIO 허용 전이 사용.
function decode(emissions, params) {
  const { transitions, start, end, allowed } = params;
  const T = emissions.length;
  const K = start.length;
  const trans = (prev, cur) => (allowed[prev][cur] ? transitions[prev][cur] : -1e4);

  let alpha = start.map((s, k) => s + emissions[0][k]);
  const back = [];
  for (let t = 1; t < T; t++) {
    const next = new Array(K);
    const ptr = new Array(K);
    for (let cur = 0; cur < K; cur++) {
      let best = -Infinity;
      let bestPrev = 0;
      for (let prev = 0; prev < K; prev++) {
        const score = alpha[prev] + trans(prev, cur);
        if (score > best) {
          best = score;
          bestPrev = prev;
        }
      }
      next[cur] = best + emissions[t][cur];
      ptr[cur] = bestPrev;
    }
    alpha = next;
    back.push(ptr);
  }

  let bestLast = 0;
  let bestScore = -Infinity;
  for (let k = 0; k < K; k++) {
    const score = alpha[k] + end[k];
    if (score > bestScore) {
      bestScore = score;
      bestLast = k;
    }
  }
  const tags = new Array(T);
  tags[T - 1] = bestLast;
  for (let t = T - 2; t >= 0; t--) tags[t] = back[t][tags[t + 1]];
  return tags;
}

function spansFromTags(tagSeq) {
  const spans = [];
  let cur = null;
  for (let i = 0; i < tagSeq.length; i++) {
    const t = tagSeq[i];
    if (t.startsWith('B-')) {
      if (cur) spans.push(cur);
      cur = { field: t.slice(2), start: i, end: i + 1 };
    } else if (t.startsWith('I-') && cur && cur.field === t.slice(2)) {
      cur.end = i + 1;
    } else {
      if (cur) {
        spans.push(cur);
        cur = null;
      }
    }
  }
  if (cur) spans.push(cur);
  return spans;
}

function normalize(field, text) {
  if (field === 'nickname') return text;
  const values = labels.fields[field];
  if (!values) return null;
  for (const [canon, surfaces] of Object.entries(values)) {
    if (surfaces.includes(text)) return canon;
  }
  return null;
}

// span 인덱스는 문자 기준(파이썬과 동일, 유니코드 코드포인트).
function extractValues(text, tagSeq) {
  const chars = Array.from(text);
  const values = Object.fromEntries(FIELD_ORDER.map((f) => [f, null]));
  for (const { field, start, end } of spansFromTags(tagSeq)) {
    if (!(field in values) || values[field] !== null) continue;
    values[field] = normalize(field, chars.slice(start, end).join(''));
  }
  const missing_fields = FIELD_ORDER.filter((f) => values[f] === null);
  return { ...values, missing_fields };
}

async function predictOnnx(content) {
  const sess = await ensureSession();
  if (!sess) return null;
  const chars = Array.from(content);
  const ids = chars.map((ch) => BigInt(meta.vocab[ch] ?? 1));
  const feeds = {
    ids: new ort.Tensor('int64', BigInt64Array.from(ids), [1, chars.length]),
    mask: new ort.Tensor('bool', Uint8Array.from(chars, () => 1), [1, chars.length]),
  };
  const out = await sess.run(feeds);
  const flat = out.emissions.data;
  const K = meta.tag_list.length;
  const T = chars.length;
  const emissions = [];
  for (let t = 0; t < T; t++) emissions.push(Array.from(flat.slice(t * K, (t + 1) * K)));

  const tagIds = decode(emissions, meta);
  const tagNames = tagIds.map((i) => meta.tag_list[i]);
  let conf = 0;
  for (let t = 0; t < T; t++) conf += softmax(emissions[t])[tagIds[t]];
  const values = extractValues(content, tagNames);
  return { ...values, confidence: Number((conf / T).toFixed(4)) };
}

function predictPython(content) {
  return new Promise((resolve, reject) => {
    const py = process.env.PYTHON || 'python';
    const child = spawn(py, [PREDICT_PY, content], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(stderr || `exit ${code}`));
      try {
        resolve(JSON.parse(stdout));
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function analyze(content) {
  if (!content || !content.trim()) return { status: 'unavailable', reason: 'empty_content' };
  const similarity = similarityService.judge(content);
  try {
    const onnxResult = await predictOnnx(content);
    if (onnxResult) return { status: 'ok', ...onnxResult, similarity };
    const pyResult = await predictPython(content);
    return { status: 'ok', ...pyResult, similarity };
  } catch (err) {
    try {
      const pyResult = await predictPython(content);
      return { status: 'ok', ...pyResult, similarity };
    } catch (pyErr) {
      console.error('[ai] inference failed:', err.message, '/', pyErr.message);
      return { status: 'unavailable', reason: 'inference_failed' };
    }
  }
}

function modelInfo() {
  if (!meta) loadModel();
  const ready = Boolean(meta) && (fs.existsSync(MODEL_PATH) || fs.existsSync(path.join(MODELS_DIR, 'best.json')));
  return {
    loaded: ready,
    version: meta ? meta.version : null,
    model: meta ? meta.model : null,
    quantized: meta ? meta.quantized : null,
  };
}

module.exports = { analyze, modelInfo, decode, spansFromTags, extractValues };
