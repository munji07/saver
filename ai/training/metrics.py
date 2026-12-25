"""스 추출·정규화·평가 지표."""

import json
from pathlib import Path

LABELS = json.loads((Path(__file__).parent.parent / "dataset" / "labels.json").read_text(encoding="utf-8"))
FIELDS = LABELS["fields"]
FIELD_ORDER = ["nickname", *FIELDS.keys()]

# surface -> canonical 역인덱스
SURFACE2CANON = {
    field: {surface: canon for canon, surfaces in values.items() for surface in surfaces}
    for field, values in FIELDS.items()
}


def spans_from_tags(tag_seq):
    """BIO 태그 시퀀스 -> [(field, start, end)] (end 포함)."""
    spans, cur = [], None
    for i, t in enumerate(tag_seq):
        if t.startswith("B-"):
            if cur:
                spans.append(cur)
            cur = [t[2:], i, i + 1]
        elif t.startswith("I-") and cur and cur[0] == t[2:]:
            cur[2] = i + 1
        else:
            if cur:
                spans.append(cur)
                cur = None
    if cur:
        spans.append(cur)
    return [(f, s, e) for f, s, e in spans]


def normalize(field, text):
    if field == "nickname":
        return text
    return SURFACE2CANON.get(field, {}).get(text)


def extract_values(text, tag_seq):
    """README 출력 JSON 형태. 모순·신뢰도 판단은 봇(Phase 4)에서 한다."""
    values = {"nickname": None, "age_group": None, "gender": None, "platform": None, "member_type": None}
    for field, start, end in spans_from_tags(tag_seq):
        if values[field] is None:
            values[field] = normalize(field, text[start:end])
    values["missing_fields"] = [k for k, v in values.items() if v is None and k != "missing_fields"]
    return values


def span_f1(gold, pred):
    """gold/pred: [(field, start, end)] 마이크로 P/R/F1."""
    g, p = set(gold), set(pred)
    tp = len(g & p)
    precision = tp / len(p) if p else 0.0
    recall = tp / len(g) if g else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return precision, recall, f1


def per_field_f1(gold, pred):
    out = {}
    for field in FIELD_ORDER:
        g = [s for s in gold if s[0] == field]
        p = [s for s in pred if s[0] == field]
        out[field] = span_f1(g, p)
    return out


def value_accuracy(samples, pred_tag_seqs):
    """전 필드 정확 일치율 + 필드별 정확률 (정규화 값 기준)."""
    exact, total = 0, 0
    field_hit = {f: 0 for f in FIELD_ORDER}
    for s, pred_tags in zip(samples, pred_tag_seqs):
        gold = extract_values(s["text"], s["tags"])
        pred = extract_values(s["text"], pred_tags)
        total += 1
        if all(gold[f] == pred[f] for f in FIELD_ORDER):
            exact += 1
        for f in FIELD_ORDER:
            if gold[f] == pred[f]:
                field_hit[f] += 1
    return exact / total if total else 0.0, {f: field_hit[f] / total for f in FIELD_ORDER}
