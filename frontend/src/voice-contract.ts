import { validIssues, type Attempt, type Entry, type Sentence } from "./api";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
function invalid(): never {
  throw new ApiError(
    "INVALID_RESPONSE",
    "서버 응답을 읽을 수 없어요. 잠시 후 다시 시도해 주세요.",
  );
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
export function parseAttempt(value: unknown): Attempt {
  const a = object(value);
  if (
    !text(a.attemptId) ||
    !text(a.sentenceId) ||
    !text(a.sourceText) ||
    typeof a.status !== "string" ||
    !["processing", "completed", "failed"].includes(a.status) ||
    !(
      a.score === null ||
      (typeof a.score === "number" &&
        Number.isFinite(a.score) &&
        a.score >= 0 &&
        a.score <= 100)
    ) ||
    (a.status !== "completed" && a.score !== null) ||
    !(a.errorCode === null || text(a.errorCode)) ||
    !text(a.message) ||
    !Array.isArray(a.issues)
  )
    invalid();
  for (const value of a.issues) {
    const issue = object(value);
    if (
      !Number.isInteger(issue.start) ||
      !Number.isInteger(issue.end) ||
      !text(issue.description)
    )
      invalid();
  }
  const result = a as unknown as Attempt;
  return {
    attemptId: result.attemptId,
    sentenceId: result.sentenceId,
    sourceText: result.sourceText,
    status: result.status,
    score: result.score,
    issues: validIssues(result),
    errorCode: result.errorCode,
    message: result.message,
  };
}
export function parseSentences(value: unknown): Sentence[] {
  if (!Array.isArray(value)) invalid();
  const ids = new Set<string>();
  return value.map((value) => {
    const item = object(value);
    if (
      !text(item.id) ||
      !text(item.text) ||
      !text(item.category) ||
      ids.has(item.id)
    )
      invalid();
    ids.add(item.id);
    return { id: item.id, text: item.text, category: item.category };
  });
}
export function parseRecords(value: unknown): Entry[] {
  if (!Array.isArray(value)) invalid();
  return value.map((value) => {
    const item = object(value);
    if (
      !text(item.savedAt) ||
      !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(item.savedAt) ||
      !Number.isFinite(Date.parse(item.savedAt))
    )
      invalid();
    return { ...parseAttempt(item), savedAt: item.savedAt };
  });
}
export function validateRecording(file: Blob) {
  if (!file.size)
    throw new ApiError(
      "EMPTY_AUDIO",
      "녹음 파일이 비어 있어요. 다시 녹음해 주세요.",
    );
  if (file.size > 10 * 1024 * 1024)
    throw new ApiError(
      "AUDIO_TOO_LARGE",
      "녹음 파일이 10MB를 초과했어요. 더 짧게 녹음해 주세요.",
    );
}
const safeMessages: Record<string, string> = {
  UNSUPPORTED_AUDIO_FORMAT: "지원하지 않는 녹음 형식이에요.",
  AUDIO_TOO_LARGE: "녹음 파일이 너무 커요. 더 짧게 녹음해 주세요.",
  INVALID_REQUEST: "요청 정보를 확인할 수 없어요. 다시 시도해 주세요.",
};
const httpMessages: Record<number, string> = {
  400: "요청 정보를 확인할 수 없어요.",
  401: "인증이 필요해요.",
  403: "이 요청에 접근 권한이 없어요.",
  404: "요청한 자료를 찾을 수 없어요.",
  413: safeMessages.AUDIO_TOO_LARGE,
  415: safeMessages.UNSUPPORTED_AUDIO_FORMAT,
  422: "녹음 파일을 처리할 수 없어요. 다시 녹음해 주세요.",
  429: "요청이 많아요. 잠시 후 다시 시도해 주세요.",
  500: "서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요.",
  503: "분석 서버를 사용할 수 없어요. 잠시 후 다시 시도해 주세요.",
};
export function httpError(status: number, body: unknown): ApiError {
  const data =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const code =
    typeof data.errorCode === "string" && /^[A-Z_]{1,64}$/.test(data.errorCode)
      ? data.errorCode
      : "HTTP_ERROR";
  // Only approved public messages are rendered. Stack traces / arbitrary server strings stay private.
  const approved = safeMessages[code];
  const message =
    approved && data.message === approved
      ? data.message
      : httpMessages[status] || "서버가 요청을 처리하지 못했어요.";
  return new ApiError(code, message);
}
