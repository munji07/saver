const fs = require('node:fs');
const path = require('node:path');

const DATASET = path.join(__dirname, '../../ai/dataset/real_introductions.jsonl');
const examples = fs.readFileSync(DATASET, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);

function grams(value) {
  const text = String(value || '').replace(/\s+/g, '').toLowerCase();
  const result = new Set();
  for (let i = 0; i < text.length - 1; i += 1) result.add(text.slice(i, i + 2));
  return result;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const item of a) if (b.has(item)) common += 1;
  return common / (a.size + b.size - common);
}

function judge(text, threshold = 0.18) {
  const input = grams(text);
  const ranked = examples.map((example) => ({
    ...example,
    score: Number(jaccard(input, grams(example.text)).toFixed(4)),
  })).sort((a, b) => b.score - a.score);
  const best = ranked[0] || null;
  return { isSimilar: Boolean(best && best.score >= threshold), score: best?.score || 0, match: best, candidates: ranked };
}

module.exports = { judge, examples };
