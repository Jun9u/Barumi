// Development HTTP fixture only. Logs allowlisted metadata, never audio or credentials.
import http from "node:http";
const scenarios = new Set([
  "success",
  "processing",
  "failed",
  "http-error",
  "invalid",
  "timeout",
  "upload-timeout",
]);
const scenario = process.argv[2] || "processing";
if (!scenarios.has(scenario)) throw Error("Unknown scenario");
const sentences = [
  { id: "s1", text: "안녕하세요.", category: "인사" },
  { id: "s2", text: "만나서 반가워요.", category: "인사" },
];
const attempts = new Map();
const requestLogs = new WeakMap();
let requestSequence = 0;
const lastPollState = new Map();
const errorReasons = {
  AUDIO_TOO_LARGE: "업로드 크기 제한 초과",
  INVALID_REQUEST: "multipart 또는 필수 필드 검증 실패",
  UNSUPPORTED_AUDIO_FORMAT: "지원 후보에 없는 MIME 타입",
  SERVICE_UNAVAILABLE: "서버 오류 시연",
  NOT_FOUND: "경로 또는 분석 ID 없음",
  NO_SPEECH: "음성 없음 시연",
};
function log(res, message) {
  const context = requestLogs.get(res);
  console.log("[" + context.id + "] " + message);
}
function receive(res) {
  const context = requestLogs.get(res);
  if (context.received) return;
  context.received = true;
  log(res, "수신 " + context.method + " " + context.path);
}
function mimeLabel(file) {
  if (!file || typeof file === "string") return "-";
  // Never print arbitrary user-supplied MIME parameters.
  const parts = file.type
    .toLowerCase()
    .split(";")
    .map((part) => part.trim());
  if (!["audio/webm", "audio/mp4", "audio/ogg"].includes(parts[0]))
    return "기타/미지원";
  const codec = parts
    .slice(1)
    .find((part) => /^codecs=(opus|aac|mp4a\.40\.2)$/.test(part));
  return parts[0] + (codec ? ";" + codec : "");
}
function hold(res) {
  receive(res);
  log(
    res,
    "대기 응답 지연 시연 · " +
      (requestLogs.get(res).attemptId || "분석 ID 발급 전"),
  );
}
function send(res, status, body) {
  const context = requestLogs.get(res);
  context.response = {
    http: status,
    state: body?.status || "-",
    score: body?.score,
    errorCode: body?.errorCode || null,
  };
  if (body?.attemptId) context.attemptId = body.attemptId;

  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}
const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const polling = req.method === "GET" && path.startsWith("/attempts/");
  const context = {
    id: "req-" + String(++requestSequence).padStart(4, "0"),
    method: ["GET", "POST", "OPTIONS"].includes(req.method)
      ? req.method
      : "OTHER",
    path: polling
      ? "/attempts/{attemptId}"
      : ["/sentences", "/attempts", "/learning-records"].includes(path)
        ? path
        : "/<unknown>",
    start: performance.now(),
    polling,
    received: false,
    attemptId: null,
  };
  requestLogs.set(res, context);
  if (!polling) receive(res);
  res.on("finish", () => {
    const info = context.response || { http: res.statusCode, state: "-" };
    const signature = JSON.stringify(info);
    if (polling && context.attemptId) {
      if (lastPollState.get(context.attemptId) === signature) return;
      lastPollState.set(context.attemptId, signature);
    }
    receive(res);
    if (info.errorCode)
      log(
        res,
        "오류 " +
          info.errorCode +
          " · " +
          (errorReasons[info.errorCode] || "모의 요청 실패"),
      );
    const score =
      info.score === undefined
        ? ""
        : " · 모의 분석 결과 점수=" +
          (info.score === null ? "없음" : info.score);
    log(
      res,
      "응답 HTTP " +
        info.http +
        " · 분석=" +
        info.state +
        (context.attemptId ? " · attemptId=" + context.attemptId : "") +
        score +
        " · " +
        Math.round(performance.now() - context.start) +
        "ms",
    );
  });
  res.on("close", () => {
    if (res.writableFinished) return;
    receive(res);
    log(
      res,
      "종료 CLIENT_DISCONNECTED · 응답 전 연결 종료 · " +
        Math.round(performance.now() - context.start) +
        "ms",
    );
  });
  const origin = req.headers.origin;
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET" && path === "/sentences")
    return send(res, 200, sentences);
  if (req.method === "GET" && path === "/learning-records")
    return send(
      res,
      200,
      [...attempts.values()].filter((a) => a.status !== "processing"),
    );
  if (req.method === "POST" && path === "/attempts") {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 11 * 1024 * 1024) {
          send(res, 413, {
            errorCode: "AUDIO_TOO_LARGE",
            message: "녹음 파일이 너무 커요.",
          });
          return;
        }
        chunks.push(chunk);
      }
      const request = new Request("http://localhost/attempts", {
        method: "POST",
        headers: { "Content-Type": req.headers["content-type"] || "" },
        body: Buffer.concat(chunks),
      });
      const form = await request.formData();
      const file = form.get("file"),
        sentence = sentences.find((s) => s.id === form.get("sentenceId"));
      const hasFile = !!file && typeof file !== "string";
      log(
        res,
        "업로드 file=" +
          (hasFile ? "수신" : "없음") +
          " · MIME=" +
          mimeLabel(file) +
          " · bytes=" +
          (hasFile ? file.size : 0),
      );
      if (!sentence || !file || typeof file === "string" || !file.size)
        return send(res, 400, {
          errorCode: "INVALID_REQUEST",
          message: "요청 정보를 확인할 수 없어요.",
        });
      if (file.size > 10 * 1024 * 1024)
        return send(res, 413, {
          errorCode: "AUDIO_TOO_LARGE",
          message: "녹음 파일이 너무 커요.",
        });
      if (
        !["audio/webm", "audio/mp4", "audio/ogg"].includes(
          file.type.split(";")[0],
        )
      )
        return send(res, 415, {
          errorCode: "UNSUPPORTED_AUDIO_FORMAT",
          message: "지원하지 않는 녹음 형식이에요.",
        });
      if (scenario === "upload-timeout") {
        hold(res);
        return;
      }
      if (scenario === "http-error")
        return send(res, 503, {
          errorCode: "SERVICE_UNAVAILABLE",
          message: "internal stack trace must never reach UI",
          requestId: "test-request",
        });
      if (scenario === "invalid") {
        log(res, "오류 INVALID_RESPONSE_FIXTURE · 잘못된 응답 시연");
        return send(res, 200, { status: "completed", score: 999 });
      }
      const attempt = {
        attemptId: crypto.randomUUID(),
        sentenceId: sentence.id,
        sourceText: sentence.text,
        status: "completed",
        score: 82,
        issues: [
          {
            start: 0,
            end: 2,
            description: "표시된 구간을 천천히 다시 연습해 보세요.",
          },
        ],
        errorCode: null,
        message: "로컬 모의 서버의 고정 시연 결과입니다.",
        savedAt: new Date().toISOString(),
      };
      if (scenario === "failed")
        Object.assign(attempt, {
          status: "failed",
          score: null,
          issues: [],
          errorCode: "NO_SPEECH",
          message: "시연 시나리오 · 목소리를 찾지 못했어요.",
        });
      context.attemptId = attempt.attemptId;
      log(
        res,
        "분석 요청 attemptId=" +
          attempt.attemptId +
          " · 상태=" +
          (["processing", "timeout"].includes(scenario)
            ? "processing"
            : attempt.status) +
          " · 모의 분석",
      );
      attempts.set(attempt.attemptId, attempt);
      if (["processing", "timeout"].includes(scenario))
        return send(res, 202, {
          ...attempt,
          status: "processing",
          score: null,
          issues: [],
        });
      return send(res, 200, attempt);
    } catch {
      return send(res, 400, {
        errorCode: "INVALID_REQUEST",
        message: "요청 정보를 확인할 수 없어요.",
      });
    }
  }
  if (req.method === "GET" && path.startsWith("/attempts/")) {
    let attemptId;
    try {
      attemptId = decodeURIComponent(path.slice(10));
    } catch {
      return send(res, 400, {
        errorCode: "INVALID_REQUEST",
        message: "요청 정보를 확인할 수 없어요.",
      });
    }
    const a = attempts.get(attemptId);
    if (!a)
      return send(res, 404, {
        errorCode: "NOT_FOUND",
        message: "요청을 찾을 수 없어요.",
      });
    context.attemptId = a.attemptId;
    if (scenario === "timeout") {
      hold(res);
      return;
    }
    return send(res, 200, a);
  }
  send(res, 404, { errorCode: "NOT_FOUND", message: "요청을 찾을 수 없어요." });
});
server.listen(8787, "127.0.0.1", () =>
  console.log(
    "개발용 모의 API 서버 http://127.0.0.1:8787 · 시나리오=" +
      scenario +
      "\n고정된 모의 분석 결과를 반환합니다. 상태가 같은 반복 조회 로그는 생략합니다.",
  ),
);
process.on("SIGTERM", () => {
  server.closeAllConnections();
  server.close();
});
