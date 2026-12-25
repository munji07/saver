"""선정 모델(best.json)을 ONNX로 변환하고 INT8 동적 양자화한다.
사용: python ai/export/export_onnx.py
출력: ai/models/model.onnx (FP32), model_int8.onnx (INT8), meta.json (어휘·태그·CRF 파라미터)
"""

import json
import shutil
from pathlib import Path

import torch

import sys

TRAINING_DIR = Path(__file__).resolve().parent.parent / "training"
sys.path.insert(0, str(TRAINING_DIR))

from models import MODELS  # noqa: E402

MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
VERSION = "1.0.0"


class EmissionsOnly(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, ids, mask):
        return self.model.emissions(ids, mask)


def export_fp32(name, ckpt, out_path):
    model = MODELS[ckpt["model"]](len(ckpt["vocab"]), ckpt["tag_list"])
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    wrapper = EmissionsOnly(model).eval()
    ids = torch.ones(1, 16, dtype=torch.long)
    mask = torch.ones(1, 16, dtype=torch.bool)
    torch.onnx.export(
        wrapper,
        (ids, mask),
        str(out_path),
        input_names=["ids", "mask"],
        output_names=["emissions"],
        dynamic_axes={"ids": {0: "batch", 1: "seq"}, "mask": {0: "batch", 1: "seq"}, "emissions": {0: "batch", 1: "seq"}},
        opset_version=14,
        dynamo=False,
    )
    return model


def export_int8(fp32_path, int8_path):
    from onnxruntime.quantization import QuantType, quantize_dynamic

    try:
        quantize_dynamic(str(fp32_path), str(int8_path), weight_type=QuantType.QInt8)
        return True
    except Exception as err:  # LSTM 등 연산자 미지원 시 FP32 유지
        print(f"[export] int8 양자화 실패, FP32 사용: {err}")
        shutil.copyfile(fp32_path, int8_path)
        return False


def main():
    best = json.loads((MODELS_DIR / "best.json").read_text(encoding="utf-8"))
    name = best["model"]
    ckpt = torch.load(MODELS_DIR / f"{name}.pt", weights_only=False)

    fp32_path = MODELS_DIR / "model.onnx"
    int8_path = MODELS_DIR / "model_int8.onnx"
    model = export_fp32(name, ckpt, fp32_path)
    quantized = export_int8(fp32_path, int8_path)

    crf = model.crf
    meta = {
        "version": VERSION,
        "model": name,
        "valid_f1": ckpt.get("valid_f1"),
        "test_f1": best.get("test_f1"),
        "vocab": ckpt["vocab"],
        "tag_list": ckpt["tag_list"],
        "transitions": crf.transitions.detach().tolist(),
        "start": crf.start.detach().tolist(),
        "end": crf.end.detach().tolist(),
        "allowed": crf.allowed.tolist(),
        "quantized": quantized,
    }
    (MODELS_DIR / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    print(f"[export] {name} -> {int8_path} (int8={quantized})")


if __name__ == "__main__":
    main()
