"""학습 데이터 생성 도구.

JSONL 한 줄: {"text": str, "tags": [char-level BIO tag, ...]}
- 문장 순서 무작위, 형태 변화(A 나열 / B 문장 / C 슬래시 / D 서술)
- 필드 일부 누락 샘플 포함 (미추출 = O)
- 닉네임 오픈워드: split 간 단어풀 분리 (test 닉네임은 train에 없음)
사용: python ai/dataset/generate.py
"""

import json
import random
import re
from pathlib import Path

HERE = Path(__file__).parent
LABELS = json.loads((HERE / "labels.json").read_text(encoding="utf-8"))
FIELDS = LABELS["fields"]  # field -> {canonical: [surfaces]}
NICK = "nickname"

HANGUL_START, HANGUL_END = 0xAC00, 0xD7A3

CLAUSES = {
    NICK: ["닉네임은 {v}입니다", "닉네임은 {v}이고", "닉네임은 {v}이에요", "이름은 {v}에요", "이름은 {v}이고", "닉네임 {v}", "저는 {v}입니다"],
    "age_group": ["나이는 {v}입니다", "나이 {v}", "{v}입니다", "{v}이며", "{v}이에요"],
    "gender": ["성별은 {v}입니다", "성별 {v}", "{v}입니다", "{v}이며", "{v}이에요"],
    "platform": ["{v}에서 유입했습니다", "{v} 출신입니다", "{v}에서 왔습니다", "{v} 유입입니다", "{v}에서 왔어요", "{v}을 통해 왔어요"],
    "member_type": ["{v}입니다", "회원 유형은 {v}입니다", "{v}로 활동합니다", "{v}이에요", "{v}이고"],
}

# README B/D 같은 자연 서술 문장 (전 필드 존재 시에만 사용)
NATURAL = [
    "{platform}에서 왔고 저는 {gender} {age_group}입니다. 닉네임은 {nickname}이고 {member_type}이에요.",
    "안녕하세요. 저는 {platform} 유입이고 이름은 {nickname}입니다. {gender}이며 {age_group}입니다.",
]

PREFIXES = ["", "안녕하세요. ", "자기소개할게요. ", "반갑습니다. ", "저를 소개하면 "]
SUFFIXES = ["", " 잘 부탁드립니다.", " 반갑습니다.", " 앞으로 잘 부탁해요."]
CONNECTORS = ["", "그리고 ", "또한 ", "그리고 나서 "]
FILLERS = ["잘 부탁드립니다", "반갑습니다", "활동하겠습니다", "환영합니다", "좋은 하루 보내세요", "처음 뵙겠습니다"]


def rand_nickname(rng, length=None):
    length = length or rng.randint(2, 4)
    return "".join(chr(rng.randint(HANGUL_START, HANGUL_END)) for _ in range(length))


def has_jong(ch):
    return (ord(ch) - 0xAC00) % 28 != 0


def josa(word, pair):
    return word + (pair[0] if has_jong(word[-1]) else pair[1])


def pick_fields(rng):
    """일부 필드 누락 샘플을 만든다 (닉네임 제외 최소 1개)."""
    fields = [f for f in FIELDS if rng.random() < 0.85]
    if not fields:
        fields = [rng.choice(list(FIELDS))]
    if rng.random() < 0.95:
        fields.append(NICK)
    rng.shuffle(fields)
    return fields


def sample_values(rng, fields, nick_pool=None):
    out = {}
    for f in fields:
        if f == NICK:
            out[f] = rng.choice(nick_pool) if nick_pool else rand_nickname(rng)
        else:
            canonical = rng.choice(list(FIELDS[f]))
            out[f] = rng.choice(FIELDS[f][canonical])
    return out


def char_bio(text, spans):
    """spans: [(start, end, field)] -> char-level BIO tags."""
    tags = ["O"] * len(text)
    for start, end, field in spans:
        tags[start] = f"B-{field}"
        for i in range(start + 1, end):
            tags[i] = f"I-{field}"
    return tags


def variant_bare(rng, fields, values):
    """A: 나열. C: 슬래시."""
    sep = " / " if rng.random() < 0.5 else " "
    pieces, spans, pos = [], [], 0
    for i, f in enumerate(fields):
        if i:
            pieces.append(sep)
            pos += len(sep)
        v = values[f]
        pieces.append(v)
        spans.append((pos, pos + len(v), f))
        pos += len(v)
    return "".join(pieces), spans


def variant_sentence(rng, fields, values):
    """B: 문장. D: 서술+서두/끝인사."""
    clauses = []
    for f in fields:
        tpl = rng.choice(CLAUSES[f])
        clauses.append((tpl, values[f], f))
    rng.shuffle(clauses)

    text, spans, first = "", [], True
    text += rng.choice(PREFIXES)
    for tpl, v, f in clauses:
        pre, post = tpl.split("{v}")
        clause = pre + v + post
        if not first:
            text += rng.choice(CONNECTORS)
        start = len(text) + len(pre)
        text += clause
        spans.append((start, start + len(v), f))
        first = False
    if rng.random() < 0.6:
        text += " " + rng.choice(FILLERS) if text else rng.choice(FILLERS)
    text += rng.choice(SUFFIXES)
    return text.strip(), spans


def variant_natural(rng, values):
    """B/D 스타일 자연 서술. 유입 경로·회원 유형 표현 포함."""
    tpl = NATURAL[1] if values["member_type"] == "external" and rng.random() < 0.5 else NATURAL[0]
    out_parts, spans, pos = [], [], 0
    i = 0
    for m in re.finditer(r"\{(\w+)\}", tpl):
        literal = tpl[i : m.start()]
        out_parts.append(literal)
        pos += len(literal)
        key = m.group(1)
        value = "유입" if tpl is NATURAL[1] and key == "member_type" else values[key]
        out_parts.append(value)
        spans.append((pos, pos + len(value), key))
        pos += len(value)
        i = m.end()
    out_parts.append(tpl[i:])
    return "".join(out_parts), spans


def make_sample(rng, nick_pool=None):
    fields = pick_fields(rng)
    values = sample_values(rng, fields, nick_pool)
    if len(fields) == len(FIELDS) + 1 and rng.random() < 0.2:
        text, spans = variant_natural(rng, values)
    elif rng.random() < 0.5:
        text, spans = variant_bare(rng, fields, values)
    else:
        text, spans = variant_sentence(rng, fields, values)
    # 오탈자 아닌 자연스러운 오탈자 대신 문장 부호 노이즈
    if rng.random() < 0.3:
        text = text.rstrip(".") + rng.choice(["!", "?", "!!"])
    return {"text": text, "tags": char_bio(text, spans), "fields": fields, "values": values}


def nickname_pool(rng, n, exclude=()):
    pool = set()
    exclude = set(exclude)
    while len(pool) < n:
        nick = rand_nickname(rng)
        if nick not in exclude:
            pool.add(nick)
    return list(pool)


def generate(count, rng, nick_pool):
    """nick_pool: 이 split에서만 쓰는 닉네임 풀 (오픈워드 검증용)."""
    samples = []
    while len(samples) < count:
        s = make_sample(rng, nick_pool)
        del s["fields"], s["values"]
        samples.append(s)
    return samples


def main():
    rng = random.Random(20261225)
    train_nicks = nickname_pool(rng, 4000)
    valid_nicks = nickname_pool(rng, 800, exclude=train_nicks)
    test_nicks = nickname_pool(rng, 800, exclude=set(train_nicks) | set(valid_nicks))
    plan = [
        ("train", 8000, train_nicks),
        ("valid", 1000, valid_nicks),
        ("test", 1000, test_nicks),
    ]
    for split, count, pool in plan:
        samples = generate(count, rng, pool)
        out = HERE / f"{split}.jsonl"
        with out.open("w", encoding="utf-8") as f:
            for s in samples:
                f.write(json.dumps(s, ensure_ascii=False) + "\n")
        print(f"{split}: {len(samples)} samples -> {out}")


if __name__ == "__main__":
    main()
