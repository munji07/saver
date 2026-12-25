"""README 입력 A~D 스모크 테스트. 사용: python ai/inference/check_samples.py [bilstm|transformer]"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "training"))

from evaluate import load_checkpoint  # noqa: E402
from predict import predict  # noqa: E402

SAMPLES = [
    "무극 미자 남 틱톡 외부인",
    "틱톡에서 왔고 저는 남자 미자입니다. 닉네임은 무극이고 외부인이에요.",
    "외부인 / 무극 / 남 / 미자 / 틱톡",
    "안녕하세요. 저는 틱톡 유입이고 이름은 무극입니다. 남자이며 미자입니다.",
]
EXPECT = {
    "nickname": "무극",
    "age_group": "minor",
    "gender": "male",
    "platform": "tiktok",
    "member_type": "external",
}


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else "bilstm"
    model, ckpt = load_checkpoint(name)
    if model is None:
        print(f"{name}: 체크포인트 없음")
        sys.exit(1)
    passed = 0
    for text in SAMPLES:
        got = predict(model, ckpt, text)
        ok = all(got[k] == v for k, v in EXPECT.items())
        passed += ok
        print(("PASS" if ok else "FAIL"), text)
        print("  ", json.dumps(got, ensure_ascii=False))
    print(f"{name}: {passed}/{len(SAMPLES)}")
    sys.exit(0 if passed == len(SAMPLES) else 1)


if __name__ == "__main__":
    main()
