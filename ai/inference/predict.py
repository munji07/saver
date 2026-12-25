"""단일 문장 추론. 사용: python ai/inference/predict.py "자기소개 텍스트"

README 4장 출력 JSON 형태. 신뢰도 = 디코드된 태그의 평균 softmax 확률.
"""

import json
import sys
from pathlib import Path

import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "training"))

from data import DATA_DIR  # noqa: E402
from metrics import extract_values  # noqa: E402
from models import MODELS  # noqa: E402

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"


def load_best():
    best = json.loads((MODELS_DIR / "best.json").read_text(encoding="utf-8"))
    ckpt = torch.load(MODELS_DIR / f"{best['model']}.pt", weights_only=False)
    model = MODELS[ckpt["model"]](len(ckpt["vocab"]), ckpt["tag_list"])
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    return model, ckpt


def predict(model, ckpt, text):
    vocab, tag_list = ckpt["vocab"], ckpt["tag_list"]
    ids = torch.tensor([[vocab.get(ch, 1) for ch in text]])
    mask = torch.ones_like(ids, dtype=torch.bool)
    tags = model.decode(ids, mask)[0].tolist()
    tag_names = [tag_list[t] for t in tags]

    with torch.no_grad():
        logits = model.emissions(ids, mask)[0]
        probs = logits.softmax(dim=-1)
        confidence = float(probs[range(len(tags)), tags].mean())

    values = extract_values(text, tag_names)
    return {
        **values,
        "confidence": round(confidence, 4),
        "missing_fields": values["missing_fields"],
    }


def main():
    if len(sys.argv) < 2:
        print('사용: python ai/inference/predict.py "자기소개 텍스트"')
        sys.exit(1)
    model, ckpt = load_best()
    print(json.dumps(predict(model, ckpt, sys.argv[1]), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
