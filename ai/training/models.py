"""비교 대상 모델: BiLSTM-CRF / 소형 Transformer-CRF (문자 수준)."""

import torch
import torch.nn as nn

from crf import CRF, bio_allowed


def build_tags(fields):
    tags = ["O"]
    for f in fields:
        tags += [f"B-{f}", f"I-{f}"]
    return tags


class BiLSTMCRF(nn.Module):
    name = "bilstm"

    def __init__(self, vocab_size, tag_list, emb_dim=64, hidden=128, dropout=0.3):
        super().__init__()
        self.tag_list = tag_list
        self.emb = nn.Embedding(vocab_size, emb_dim, padding_idx=0)
        self.drop = nn.Dropout(dropout)
        self.lstm = nn.LSTM(emb_dim, hidden, batch_first=True, bidirectional=True)
        self.hidden2tag = nn.Linear(hidden * 2, len(tag_list))
        self.crf = CRF(len(tag_list), bio_allowed(tag_list))

    def emissions(self, ids, mask):
        x = self.drop(self.emb(ids))
        out, _ = self.lstm(x)
        return self.hidden2tag(out)

    def loss(self, ids, tags, mask):
        return self.crf.log_likelihood(self.emissions(ids, mask), tags, mask)

    @torch.no_grad()
    def decode(self, ids, mask):
        return self.crf.decode(self.emissions(ids, mask), mask)


class TransformerCRF(nn.Module):
    name = "transformer"

    def __init__(self, vocab_size, tag_list, emb_dim=64, layers=2, heads=4, ffn=128, dropout=0.1, max_len=256):
        super().__init__()
        self.tag_list = tag_list
        self.emb = nn.Embedding(vocab_size, emb_dim, padding_idx=0)
        self.pos = nn.Embedding(max_len, emb_dim)
        self.drop = nn.Dropout(dropout)
        layer = nn.TransformerEncoderLayer(
            emb_dim, heads, ffn, dropout, batch_first=True, norm_first=True
        )
        self.encoder = nn.TransformerEncoder(layer, layers)
        self.hidden2tag = nn.Linear(emb_dim, len(tag_list))
        self.crf = CRF(len(tag_list), bio_allowed(tag_list))
        self.max_len = max_len

    def emissions(self, ids, mask):
        pos = torch.arange(ids.size(1), device=ids.device).clamp(max=self.max_len - 1)
        x = self.drop(self.emb(ids) + self.pos(pos).unsqueeze(0))
        out = self.encoder(x, src_key_padding_mask=~mask)
        return self.hidden2tag(out)

    def loss(self, ids, tags, mask):
        return self.crf.log_likelihood(self.emissions(ids, mask), tags, mask)

    @torch.no_grad()
    def decode(self, ids, mask):
        return self.crf.decode(self.emissions(ids, mask), mask)


MODELS = {BiLSTMCRF.name: BiLSTMCRF, TransformerCRF.name: TransformerCRF}
