"""JSONL 로드, 문자 어휘, 배치 collate."""

import json
from pathlib import Path

import torch
from torch.utils.data import Dataset

DATA_DIR = Path(__file__).resolve().parent.parent / "dataset"


def load_jsonl(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def build_vocab(samples, min_freq=1):
    freq = {}
    for s in samples:
        for ch in s["text"]:
            freq[ch] = freq.get(ch, 0) + 1
    vocab = {"<pad>": 0, "<unk>": 1}
    for ch, n in sorted(freq.items()):
        if n >= min_freq and ch not in vocab:
            vocab[ch] = len(vocab)
    return vocab


class NerDataset(Dataset):
    def __init__(self, samples, vocab, tag2id):
        self.samples = samples
        self.vocab = vocab
        self.tag2id = tag2id

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, i):
        s = self.samples[i]
        ids = [self.vocab.get(ch, 1) for ch in s["text"]]
        tags = [self.tag2id[t] for t in s["tags"]]
        return ids, tags


def collate(batch, max_len=256):
    batch = [(ids[:max_len], tags[:max_len]) for ids, tags in batch]
    T = max(len(ids) for ids, _ in batch)
    B = len(batch)
    ids_t = torch.zeros(B, T, dtype=torch.long)
    tags_t = torch.zeros(B, T, dtype=torch.long)
    mask = torch.zeros(B, T, dtype=torch.bool)
    for b, (ids, tags) in enumerate(batch):
        ids_t[b, : len(ids)] = torch.tensor(ids)
        tags_t[b, : len(tags)] = torch.tensor(tags)
        mask[b, : len(ids)] = True
    return ids_t, tags_t, mask
