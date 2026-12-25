"""테스트셋 평가 + 우수 모델 선정. 사용: python ai/training/evaluate.py"""

import json
from pathlib import Path

import torch
from torch.utils.data import DataLoader

from data import NerDataset, collate, load_jsonl, DATA_DIR
from metrics import FIELD_ORDER, per_field_f1, span_f1, spans_from_tags, value_accuracy
from models import MODELS

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"


def load_checkpoint(name):
    path = MODELS_DIR / f"{name}.pt"
    if not path.exists():
        return None, None
    ckpt = torch.load(path, weights_only=False)
    model = MODELS[ckpt["model"]](len(ckpt["vocab"]), ckpt["tag_list"])
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    return model, ckpt


def predict_tags(model, ckpt, samples, batch=64):
    loader = DataLoader(
        NerDataset(samples, ckpt["vocab"], {t: i for i, t in enumerate(ckpt["tag_list"])}),
        batch_size=batch,
        collate_fn=collate,
    )
    out = []
    with torch.no_grad():
        for ids, _, mask in loader:
            pred = model.decode(ids, mask)
            for b in range(ids.size(0)):
                L = mask[b].sum().item()
                out.append([ckpt["tag_list"][t] for t in pred[b, :L].tolist()])
    return out


def main():
    samples = load_jsonl(DATA_DIR / "test.jsonl")
    results = {}
    for name in MODELS:
        model, ckpt = load_checkpoint(name)
        if model is None:
            print(f"{name}: 체크포인트 없음 (건너뜀)")
            continue
        pred_seqs = predict_tags(model, ckpt, samples)
        gold = [s for sample in samples for s in spans_from_tags(sample["tags"])]
        pred = [p for sample, tags in zip(samples, pred_seqs) for p in spans_from_tags(tags)]
        p, r, f1 = span_f1(gold, pred)
        field_f1 = per_field_f1(gold, pred)
        exact, field_acc = value_accuracy(samples, pred_seqs)
        results[name] = f1
        print(f"\n=== {name} (test {len(samples)}) ===")
        print(f"span P {p:.4f} R {r:.4f} F1 {f1:.4f}")
        for f in FIELD_ORDER:
            fp, fr, ff = field_f1[f]
            print(f"  {f:12s} P {fp:.4f} R {fr:.4f} F1 {ff:.4f}  value_acc {field_acc[f]:.4f}")
        print(f"전 필드 정확 일치율: {exact:.4f}")

    if results:
        winner = max(results, key=results.get)
        best_path = MODELS_DIR / "best.json"
        best_path.write_text(json.dumps({"model": winner, "test_f1": results[winner]}, ensure_ascii=False, indent=2))
        print(f"\n선정: {winner} (test F1 {results[winner]:.4f}) -> {best_path}")


if __name__ == "__main__":
    main()
