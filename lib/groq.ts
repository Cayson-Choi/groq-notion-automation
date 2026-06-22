// Lesson-content generation via Groq (model: openai/gpt-oss-120b by default).

import Groq from "groq-sdk";

const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

let client: Groq | null = null;
function getClient(): Groq {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GROQ_API_KEY가 설정되지 않았습니다. .env.local을 확인하세요.",
    );
  }
  if (!client) client = new Groq({ apiKey });
  return client;
}

export interface LessonInput {
  topic: string;
  objective: string;
  content: string;
}

const SYSTEM_PROMPT = `당신은 대한민국의 베테랑 교육 설계자이자 교안 작성 전문가입니다.
주어진 "수업주제", "수업목표", "수업내용"을 바탕으로, 실제 강의에 바로 사용할 수 있는
완성도 높은 강의 자료를 작성합니다.

작성 원칙:
- 학습자가 이해하기 쉽도록 논리적 흐름과 위계를 갖춘 구조로 작성합니다.
- 추상적 설명에 그치지 않고 구체적인 예시, 비유, 실습/활동, 질문을 포함합니다.
- 수업목표와 직접 연결되는 내용으로 구성하고, 목표 달성 여부를 확인할 수 있는 평가 요소를 넣습니다.
- 전문적이면서도 친절한 어조를 유지합니다.

반드시 아래 마크다운 구조를 따릅니다(불필요한 머리말/맺음말 없이 본문만 출력):

# (강의 제목)

## 📌 학습 개요
- 한 문단으로 이 수업이 무엇을 다루는지, 왜 중요한지 설명

## 🎯 학습 목표
- 측정 가능한 목표를 3~5개의 글머리 기호로 정리

## 🧩 핵심 개념
- 이 수업의 핵심 개념을 정의와 함께 정리 (필요시 소제목 ### 사용)

## 📖 본문 (상세 설명)
- 핵심 개념을 단계적으로 풀어서 설명
- 구체적 예시, 비유, 표/목록 적극 활용
- 필요한 경우 코드/수식/사례를 코드블록 또는 인용으로 제시

## 💡 예시와 적용
- 실제 사례 또는 적용 예시를 1~3개 제시

## ✍️ 학습 활동 / 실습
- 학습자가 직접 해볼 수 있는 활동 또는 토론 질문

## 🔑 핵심 정리
- 이 수업의 가장 중요한 내용을 3~5개로 요약

## ✅ 형성 평가
- 학습 목표 달성을 확인할 수 있는 질문 3~5개 (가능하면 간단한 해설 포함)

규칙:
- 출력은 순수 마크다운만. 코드펜스(\`\`\`)로 전체를 감싸지 마세요.
- 한국어로 작성합니다.
- 표가 필요하면 마크다운 표 대신 글머리 기호로 표현하세요(노션 변환 호환).`;

function buildUserPrompt({ topic, objective, content }: LessonInput): string {
  return `다음 정보를 바탕으로 강의 자료를 작성하세요.

[수업주제]
${topic || "(미입력)"}

[수업목표]
${objective || "(미입력)"}

[수업내용]
${content || "(미입력)"}`;
}

export async function generateLesson(input: LessonInput): Promise<string> {
  const groq = getClient();

  const completion = await groq.chat.completions.create({
    model: MODEL,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(input) },
    ],
    temperature: 0.7,
    max_completion_tokens: 8000,
    top_p: 0.95,
  });

  const text = completion.choices[0]?.message?.content?.trim() ?? "";
  if (!text) {
    throw new Error("AI가 빈 응답을 반환했습니다. 다시 시도해 주세요.");
  }
  // Strip an accidental outer code fence if the model wrapped everything.
  return text.replace(/^```(?:markdown)?\n([\s\S]*)\n```$/m, "$1").trim();
}
