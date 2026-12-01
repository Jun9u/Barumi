import { api, delay, type Api, type Sentence, type Attempt } from "./api";
import { ApiError, validateRecording } from "./voice-contract";

export const ANALYSIS_TIMEOUT_MS = 30000;
// A single deadline covers upload, body decoding, polling and all waiting.
export async function analyzeRecording(
  sentence: Sentence,
  file: Blob,
  signal: AbortSignal,
  levels: number[],
  onAnalyzing: () => void,
  client: Api = api,
): Promise<Attempt> {
  validateRecording(file);
  const deadline = new AbortController();
  const timer = setTimeout(
    () =>
      deadline.abort(
        new ApiError(
          "TIMEOUT",
          "대기 시간이 초과됐어요. 녹음을 유지했으니 다시 요청해 주세요.",
        ),
      ),
    ANALYSIS_TIMEOUT_MS,
  );
  const combined = AbortSignal.any([signal, deadline.signal]);
  try {
    let result = await client.submit(sentence, file, combined, levels);
    const id = result.attemptId;
    function check() {
      combined.throwIfAborted();
      if (result.sentenceId !== sentence.id || result.attemptId !== id)
        throw new ApiError(
          "INVALID_RESPONSE",
          "요청한 예문과 결과가 일치하지 않아요. 다시 요청해 주세요.",
        );
    }
    check();
    while (result.status === "processing") {
      onAnalyzing();
      await delay(1000, combined);
      result = await client.status(id, combined);
      check();
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}
