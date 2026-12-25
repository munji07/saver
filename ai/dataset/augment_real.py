"""제공된 자기소개 샘플에서 운영형 변형 문장을 만들어 NER 데이터에 추가한다."""
import json
import random
from pathlib import Path

HERE = Path(__file__).parent
RNG = random.Random(20261225)
BASE = [
    ("보슬", "09", "남", "디스보드", "초대"),
    ("월흔", "10", "여", "디스보드", ""),
    ("담연", "10", "여", "디스보드", "초대 일반회원"),
    ("도이", "13", "여", "틱톡", "일반회원"),
    ("무극", "미자", "남", "틱톡", "외부인"),
    ("규민", "08", "남", "디스보드", "초대 외부인"),
]

def bio(text, spans):
    tags = ["O"] * len(text)
    for start, end, field in spans:
        tags[start] = f"B-{field}"
        for i in range(start + 1, end): tags[i] = f"I-{field}"
    return tags

def make(nick, age, gender, platform, member):
    age_value = "미자" if age == "미자" else age
    platform_value = "틱메" if platform == "틱톡" else platform
    member_value = member
    variants = [
        [(nick, "nickname"), (age_value, "age_group"), (gender, "gender"), (platform_value, "platform"), (member_value, "member_type")],
        [(nick, "nickname"), (gender, "gender"), (age_value, "age_group"), (member_value, "member_type"), (platform_value, "platform")],
        [(nick, "nickname"), (age_value, "age_group"), (gender, "gender"), (platform_value, "platform")],
    ]
    parts = RNG.choice(variants)
    parts = [(v, f) for v, f in parts if v]
    sep = RNG.choice([" ", "  ", "", " "])
    if RNG.random() < .25:
        text = f"안녕하세요 {sep.join(v for v, _ in parts)} 입니다"
        prefix = "안녕하세요 "
    else:
        text = sep.join(v for v, _ in parts)
        prefix = ""
    spans, pos = [], len(prefix)
    for i, (value, field) in enumerate(parts):
        spans.append((pos, pos + len(value), field))
        pos += len(value)
        if i < len(parts) - 1: pos += len(sep)
    return {"text": text, "tags": bio(text, spans)}

def main():
    rows = []
    for _ in range(1600): rows.append(make(*RNG.choice(BASE)))
    out = HERE / "real_augmented.jsonl"
    with out.open("w", encoding="utf-8") as f:
        for row in rows: f.write(json.dumps(row, ensure_ascii=False) + "\n")
    # Keep the generated benchmark splits intact; add only to training data.
    with (HERE / "train.jsonl").open("a", encoding="utf-8") as f:
        for row in rows: f.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"added {len(rows)} augmented samples to train.jsonl")

if __name__ == "__main__": main()
