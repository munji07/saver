"""BIO 제약이 걸린 linear-chain CRF."""

import torch
import torch.nn as nn


def bio_allowed(tag_list):
    """tag_list: ["O", "B-x", "I-x", ...] 인덱스 순서. allowed[i,j] = j는 i 뒤에 올 수 있음."""
    n = len(tag_list)
    allowed = torch.ones(n, n, dtype=torch.bool)
    idx = {t: i for i, t in enumerate(tag_list)}
    for j, t in enumerate(tag_list):
        if t.startswith("I-"):
            field = t[2:]
            allowed[:, j] = False
            allowed[idx[f"B-{field}"], j] = True
            allowed[idx[f"I-{field}"], j] = True
    return allowed


class CRF(nn.Module):
    def __init__(self, num_tags, allowed=None):
        super().__init__()
        self.num_tags = num_tags
        self.transitions = nn.Parameter(torch.randn(num_tags, num_tags) * 0.1)
        self.start = nn.Parameter(torch.randn(num_tags) * 0.1)
        self.end = nn.Parameter(torch.randn(num_tags) * 0.1)
        if allowed is None:
            allowed = torch.ones(num_tags, num_tags, dtype=torch.bool)
        self.register_buffer("allowed", allowed)

    def _trans(self):
        return self.transitions.masked_fill(~self.allowed, -1e4)

    def log_likelihood(self, emissions, tags, mask):
        """음성 로그 가능도 (배치 평균). emissions (B,T,K), tags (B,T), mask (B,T) bool."""
        trans = self._trans()
        B, T, _ = emissions.shape

        # 실제 점수
        score = self.start[tags[:, 0]] + emissions[:, 0].gather(1, tags[:, :1]).squeeze(1)
        for t in range(1, T):
            step = mask[:, t]
            emit = emissions[:, t].gather(1, tags[:, t : t + 1]).squeeze(1)
            move = trans[tags[:, t - 1], tags[:, t]]
            score = torch.where(step, score + emit + move, score)
        lengths = mask.sum(dim=1).clamp(min=1) - 1
        score = score + self.end[torch.gather(tags, 1, lengths.unsqueeze(1)).squeeze(1)]

        # 로그 분모 (forward)
        alpha = self.start + emissions[:, 0]
        for t in range(1, T):
            nxt = torch.logsumexp(alpha.unsqueeze(2) + trans.unsqueeze(0), dim=1) + emissions[:, t]
            alpha = torch.where(mask[:, t].unsqueeze(1), nxt, alpha)
        logz = torch.logsumexp(alpha + self.end.unsqueeze(0), dim=1)

        return (logz - score).mean()

    @torch.no_grad()
    def decode(self, emissions, mask):
        """Viterbi. 반환 (B,T) 태그 id."""
        trans = self._trans()
        B, T, _ = emissions.shape
        alpha = self.start + emissions[:, 0]
        back = []
        for t in range(1, T):
            scores = alpha.unsqueeze(2) + trans.unsqueeze(0)  # (B, prev, cur)
            best_score, best_tag = scores.max(dim=1)
            nxt = best_score + emissions[:, t]
            step = mask[:, t].unsqueeze(1)
            alpha = torch.where(step, nxt, alpha)
            back.append(torch.where(step, best_tag, torch.zeros_like(best_tag)))

        # alpha는 마스킹으로 마지막 유효 위치 상태 유지 -> 바로 argmax
        final = alpha + self.end.unsqueeze(0)
        best = final.argmax(dim=1)
        lengths = mask.sum(dim=1).clamp(min=1) - 1

        out = torch.zeros(B, T, dtype=torch.long, device=emissions.device)
        for b in range(B):
            L = lengths[b].item()
            node = best[b].item()
            seq = [node]
            for t in range(L, 0, -1):
                node = back[t - 1][b, node].item()
                seq.append(node)
            seq.reverse()
            out[b, : L + 1] = torch.tensor(seq, device=emissions.device)
        return out
