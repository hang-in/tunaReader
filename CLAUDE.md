# tunaReader — Claude Code Handoff Document

## 1. Project Overview

tunaReader는 초기 설정 단계의 프로젝트로, 아직 목적과 기술 스택이 명시되지 않았습니다. 디렉토리 구조(`docs/`, `.claude/`, 에이전트 역할 파일)로 보아 tunaFlow 기반의 멀티 에이전트 워크플로우로 개발될 예정입니다. 코드 파일과 매니페스트가 없어 언어/프레임워크는 아직 미결정 상태입니다.

## 2. 기술 스택

| 계층 | 기술 |
|------|------|
| 언어 | 미확인 (코드 파일 없음) |
| 프레임워크 | 미확인 |
| 빌드 도구 | 미확인 |
| 에이전트 워크플로우 | tunaFlow (Claude / Codex / Gemini) |

## 3. 빌드 / 테스트

```bash
# 스택 확정 후 채우세요
# (예시: Node.js 프로젝트)
npm install
npm run build
npm test

# (예시: Rust 프로젝트)
cargo build
cargo test --lib
```

## 4. 코딩 컨벤션

- 응답 언어: 사용자 메시지 언어에 맞춤 (코드·경로·식별자는 원문 유지)
- 요청된 부분만 수정 — 주변 코드 정리 금지
- 추측성 추상화·미래 대비 코드 금지
- 단일 경로 수정 → 검증 → 다음 경로
- 개발 중 silent fallback 최소화, 오류는 표면화

## 5. 다음 우선순위

- 미정 (에이전트와 상의하여 채우세요)

---

> Auto-detected by tunaFlow. 내용을 검토하고 필요하면 수정하세요.