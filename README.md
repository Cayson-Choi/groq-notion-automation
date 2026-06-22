# LessonForge — 노션 강의 자료 자동 생성기

노션 데이터베이스에서 **본문이 비어 있는 강의 페이지**를 찾아, 각 행의
**수업주제 · 수업목표 · 수업내용**을 바탕으로 AI(Groq · `gpt-oss-120b`)가
완성도 높은 강의 자료를 자동으로 채워 넣는 웹 애플리케이션입니다.

![stack](https://img.shields.io/badge/Next.js-16-black) ![stack](https://img.shields.io/badge/Groq-gpt--oss--120b-orange) ![stack](https://img.shields.io/badge/Notion-API-black)

## ✨ 주요 기능

- **노션 연결** — API 키와 데이터베이스 ID(또는 URL)만 입력하면 됩니다.
- **속성 자동/수동 매핑** — DB의 어떤 속성이 수업주제/목표/내용인지 웹에서 직접 선택. 이름 기반 자동 추론도 지원.
- **미생성 강의 자동 감지** — 페이지 본문이 비어 있는 강의만 골라냅니다.
- **일괄 생성** — 선택한 강의들을 AI로 한 번에 생성하고, 실시간 진행률·상태를 표시합니다.
- **노션 네이티브 블록** — 생성된 마크다운을 헤딩/리스트/인용/코드 블록으로 변환해 페이지 본문에 추가합니다.

## 🏗️ 기술 스택

- **Next.js 16** (App Router) + **React 19** + **TypeScript**
- **Tailwind CSS v4**
- **Groq SDK** — 강의 콘텐츠 생성 (`openai/gpt-oss-120b`)
- **Notion REST API** (버전 `2022-06-28`)

## 🚀 시작하기

### 1. 의존성 설치

```bash
npm install
```

### 2. 환경 변수 설정

`.env.example`을 복사해 `.env.local`을 만들고 Groq API 키를 채웁니다.

```bash
cp .env.example .env.local
```

```env
GROQ_API_KEY=your_groq_api_key_here   # https://console.groq.com/keys
GROQ_MODEL=openai/gpt-oss-120b
```

> ⚠️ Groq 키는 **서버 전용**입니다. `.env.local`은 `.gitignore`에 포함되어 커밋되지 않습니다.

### 3. 개발 서버 실행

```bash
npm run dev
```

http://localhost:3000 에서 확인합니다.

## 🔑 노션 준비

1. [notion.so/my-integrations](https://www.notion.so/my-integrations) 에서 내부 통합(Internal Integration)을 만들고 **Integration Secret**을 복사합니다.
2. 강의 데이터베이스 페이지 → 우측 상단 `···` → **연결(Connections)** 에서 통합을 추가합니다.
3. 데이터베이스 URL을 복사해 앱에 붙여넣습니다.

데이터베이스에는 최소한 **수업주제**에 해당하는 속성(보통 제목)이 있어야 하며,
수업목표·수업내용 속성은 선택입니다.

## 📁 구조

```
app/
  page.tsx                    # 메인 위저드 UI (연결 → 매핑 → 생성)
  layout.tsx, globals.css     # 레이아웃 / 디자인 시스템
  api/
    notion/database/route.ts  # DB 스키마(속성) 조회
    notion/lessons/route.ts   # 행 조회 + 본문 유무 판정
    generate/route.ts         # Groq 생성 + 노션 페이지 채우기
lib/
  notion.ts                   # Notion REST 래퍼 + 본문 판정
  groq.ts                     # 강의 생성 (프롬프트 포함)
  markdown.ts                 # 마크다운 → 노션 블록 변환
  api-error.ts, types.ts
```

## 🔒 보안 메모

- 사용자의 노션 키는 브라우저 → 서버로 전달되어 **요청 처리에만 사용**되며 서버에 저장되지 않습니다.
- "이 브라우저에 기억하기"를 켜면 노션 키/DB ID가 브라우저 `localStorage`에 저장됩니다. 공용 PC에서는 사용하지 마세요.

## 📜 라이선스

MIT
