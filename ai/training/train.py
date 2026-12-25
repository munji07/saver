"""학습 스크립트. 사용: python ai/training/train.py --model bilstm|transformer"""

import argparse
import json
import time
from pathlib import Path

import torch
from torch.utils.data import DataLoader

from data import NerDataset, build_vocab, collate, load_jsonl, DATA_DIR
from metrics import FIELD_ORDER, per_field_f1, span_f1, spans_from_tags
from models import MODELS, build_tags

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
TAG_LIST = build_tags(FIELD_ORDER)


def evaluate(model, loader, device):
    model.eval()
    gold_all, pred_all = [], []
    for ids, tags, mask in loader:
        ids, tags, mask = ids.to(device), tags.to(device), mask.to(device)
        pred = model.decode(ids, mask)
        for b in range(ids.size(0)):
            L = mask[b].sum().item()
            gold_all.append([TAG_LIST[t] for t in tags[b, :L].tolist()])
            pred_all.append([TAG_LIST[t] for t in pred[b, :L].tolist()])
    gold_spans = [spans_from_tags(g) for g in gold_all]
    pred_spans = [spans_from_tags(p) for p in pred_all]
    flat_g = [s for spans in gold_spans for s in spans]
    flat_p = [s for spans in pred_spans for s in spans]
    return span_f1(flat_g, flat_p), per_field_f1(flat_g, flat_p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, choices=list(MODELS))
    ap.add_argument("--epochs", type=int, default=15)
    ap.add_argument("--batch", type=int, default=64)
    ap.add_argument("--lr", type=float, default=1e-3)
    args = ap.parse_args()

    device = torch.device("cpu")
    train_s = load_jsonl(DATA_DIR / "train.jsonl")
    valid_s = load_jsonl(DATA_DIR / "valid.jsonl")

    vocab = build_vocab(train_s)
    tag2id = {t: i for i, t in enumerate(TAG_LIST)}
    train_loader = DataLoader(
        NerDataset(train_s, vocab, tag2id), batch_size=args.batch, shuffle=True, collate_fn=collate
    )
    valid_loader = DataLoader(
        NerDataset(valid_s, vocab, tag2id), batch_size=args.batch, shuffle=False, collate_fn=collate
    )

    model = MODELS[args.model](len(vocab), TAG_LIST).to(device)
    opt = torch.optim.Adam(model.parameters(), lr=args.lr)

    best_f1, best_state, patience = 0.0, None, 0
    t0 = time.time()
    for epoch in range(1, args.epochs + 1):
        model.train()
        total_loss, steps = 0.0, 0
        for ids, tags, mask in train_loader:
            ids, tags, mask = ids.to(device), tags.to(device), mask.to(device)
            opt.zero_grad()
            loss = model.loss(ids, tags, mask)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            opt.step()
            total_loss += loss.item()
            steps += 1

        (p, r, f1), _ = evaluate(model, valid_loader, device)
        print(f"[{args.model}] epoch {epoch:02d} loss {total_loss/steps:.4f} valid P {p:.4f} R {r:.4f} F1 {f1:.4f}")
        if f1 > best_f1:
            best_f1, patience = f1, 0
            best_state = {k: v.clone() for k, v in model.state_dict().items()}
        else:
            patience += 1
            if patience >= 4:
                print(f"[{args.model}] early stop at epoch {epoch}")
                break

    MODELS_DIR.mkdir(exist_ok=True)
    out = MODELS_DIR / f"{args.model}.pt"
    torch.save(
        {
            "model": args.model,
            "state_dict": best_state,
            "vocab": vocab,
            "tag_list": TAG_LIST,
            "valid_f1": best_f1,
        },
        out,
    )
    mins = (time.time() - t0) / 60
    print(f"[{args.model}] saved {out} best_valid_f1 {best_f1:.4f} ({mins:.1f} min)")


if __name__ == "__main__":
    main()
