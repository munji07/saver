# 개발 계획

README 기반 단계별 개발 계획. 각 Phase 완료 시 해당 테스트 통과 후 다음 단계로 진행.

## 기술 검토

| 항목 | 선택 | 사유 |
|---|---|---|
| Discord | discord.js 14.29 | 안정판, Node 24 호환 |
| SQLite | `node:sqlite` (Node 내장) | Pi ARM에서 네이티브 빌드 불필요. better-sqlite3는 node-gyp 필요 |
| 가입 시각 | `message.member.joinedTimestamp` | GuildMembers 인텐트(特权) 불필요 |
| 학습 | Python + PyTorch (PC) | README 2단계 그대로 |
| 추론 | ONNX Runtime INT8 (배포) | 외부 LLM API 없음 |

## Phase 1 — 봇 기본 구조 + 채널 설정 + 가입 조건 (완료)

- [x] 프로젝트 구조 생성 (`bot/`, `config/`, `data/`, `logs/`)
- [x] SQLite 설정 저장 (`settings` 테이블, 길드별 키-값)
- [x] `/채널설정 지정|확인|해제` — 관리자(ManageGuild) 전용
- [x] 메시지 검사 조건: 감지 채널 / 가입 24시간 미만 / 봇·웹훅 제외 / messageUpdate 재검사 / 중복 방지
- [x] 분석 큐 (실행 프로세스 내 직렬 큐)
- [x] 단위 테스트: 검사 조건 순수 함수 (`node --test`)

AI 미연결 상태에서는 검사 통과 메시지를 `skipped_no_ai`로 기록하고 로그 채널에 남긴다.

## Phase 2 — 학습 데이터 + 한국어 정보 추출 모델 (완료)

- [x] BIO 태깅 학습 데이터 형식 정의 (`ai/dataset/`)
- [x] 입력 A~D 형태 증강 생성 도구
- [x] BiLSTM-CRF vs 소형 Transformer 비교 학습 → bilstm 선정 (test F1 0.9994 vs 0.9798)
- [x] 닉네임 오픈워드 추출 검증 (split 간 닉네임 풀 분리, test nickname value_acc 0.9900)

## Phase 3 — ONNX 변환 + 로컬 추론 (완료)

- [x] PyTorch → ONNX → INT8 양자화 (`ai/export/`, `model_int8.onnx` 647KB)
- [x] `aiService.js` 추론 구현 (onnxruntime-node, fallback: Python 서브프로세스)
- [x] 봇↔AI 연결, 추론 시간 측정 (예열 후 약 1.5ms/건, RSS 73MB)

## Phase 4 — 자동 역할 부여 (완료)

- [x] 역할 매핑 테이블 (길드별 항목-값-역할 ID)
- [x] 역할 ID 기반 부여, 상충 역할 제거, 중복 부여 방지
- [x] 필수 항목·신뢰도 검증 통과 시에만 부여
- [x] 사용자 안내 메시지 + 쿨다운

## Phase 5 — /설정 관리자 패널 (완료)

- [x] 메인 패널 + 8개 하위 패널 (Embed + Button + Select + Modal)
- [x] 로그/통계/데이터 관리, 설정 변경 감사 로그

## Phase 6 — Raspberry Pi 배포 (진행 예정)

- ARM64 환경 셋업, 메모리·추론 시간 측정, 장시간 안정성 테스트

## 완료 기준

README 11장 10개 항목 전체 충족 시 완료.
