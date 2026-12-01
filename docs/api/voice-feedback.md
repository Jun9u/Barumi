# 음성 업로드·피드백 API
**프론트엔드 연동 기준 제안이며 백엔드 담당자 검토 후 확정한다.**

현재 작업 브랜치의 backend/는 준비 폴더이고 인증 구현이 없다. 아래 계약은 운영 백엔드에 연결해 검증하지 않았다.

## 공통 규칙
- 운영 환경은 HTTPS를 사용한다.
- 업로드는 multipart/form-data, 응답은 application/json이다.
- 날짜는 시간대를 포함한 ISO 8601이다. 예: 2026-12-01T09:00:00+09:00.
- 초기 시연은 로그인 없이 연동한다. 프론트 fetch는 credentials: omit을 사용한다. 사용자별 실제 기록 제공 전 인증과 요청별 접근 권한을 구현해야 한다.
- 분석 불가의 score는 null이다. 0점은 유효하게 평가된 점수일 때만 사용한다.
- VITE_API_BASE_URL은 브라우저에 공개되는 주소이며 비밀키를 넣지 않는다. 주소 미설정 시 목업을 사용하고 실제 API 실패를 목업으로 대체하지 않는다.

## GET /sentences
200 응답
```json
[{"id":"s1","text":"안녕하세요.","category":"인사"}]
```

## POST /attempts
FormData에 sentenceId(선택한 예문 ID), file(실제 Blob/File)을 포함한다. Content-Type은 브라우저가 boundary를 포함해 설정하도록 직접 지정하지 않는다.

최대 길이는 60초, 최대 크기 제안은 10MB(10 × 1024 × 1024 bytes)다. 프론트는 빈 파일과 크기를 검증하고 실제 Blob MIME과 컨테이너 확장자를 유지한다. WebM/Opus, MP4/AAC, Ogg/Opus가 지원 후보이며 백엔드에서 검토한다. 확장자만 바꿔 WAV로 변환하지 않는다. 실제 파일·길이·코덱 검증과 모델용 변환은 서버 책임이다.

대기 시 HTTP 202
```json
{"attemptId":"attempt-001","sentenceId":"s1","sourceText":"안녕하세요.","status":"processing","score":null,"issues":[],"errorCode":null,"message":"분석 중이에요."}
```
즉시 완료 시 HTTP 200으로 다음 최종 결과를 반환할 수 있다. POST는 자동 재전송하지 않는다. 사용자가 재시도하면 새 요청이므로 서버의 중복 처리 정책을 협의해야 한다.

## GET /attempts/{attemptId}
200 완료 응답
```json
{"attemptId":"attempt-001","sentenceId":"s1","sourceText":"안녕하세요.","status":"completed","score":82,"issues":[{"start":0,"end":2,"description":"표시된 구간을 천천히 다시 연습해 보세요."}],"errorCode":null,"message":"표시된 구간을 중심으로 다시 연습해 보세요."}
```
status는 processing/completed/failed, score는 유한한 0~100 또는 null, issues는 글자·단어 문제 구간 배열이다. ID와 원문·message는 비어 있지 않은 문자열이다. errorCode는 문자열 또는 null이다. processing/failed 점수는 null이어야 한다.

인덱스는 sourceText의 UTF-16 코드 단위이며 0부터 시작한다. start 포함, end 제외이고 공백·문장부호도 포함한다. [0,2)는 ‘안녕’이다. NFC ‘한’과 분해 자모 ‘한’은 코드 단위 수가 다르므로 정규화했다면 그 원문과 해당 원문 기준 인덱스를 함께 반환한다. 클라이언트는 원문을 임의로 변경하지 않는다. 음소 결과를 표시하려면 별도 글자 대응 정보가 필요하다.

프론트는 응답 구조·점수·ID 일치를 검증하고 기존 글자소 경계 검사로 범위 초과·겹침·글자소 내부 구간을 제외한다. 구조가 잘못되면 오류로 표시한다. 텍스트 인덱스로 파형의 문제 시간 구간을 추정하지 않는다.

processing 수신 후 이전 요청 완료 시점에서 1초를 기다린 뒤 조회한다. 최초 POST 시작부터 전체 30초가 제한이며 업로드·응답 본문 수신·조회 대기도 포함한다. 완료·실패·타임아웃·화면 이탈에서 요청을 정리한다. 프론트 취소는 서버 분석 취소를 의미하지 않는다.

## 분석 불가
HTTP 200, status: failed, score: null, issues: []로 반환한다. errorCode는 실제 분석 시스템에서 구분할 수 있는 코드만 사용한다.

| 코드 | 의미 |
|---|---|
| NO_SPEECH | 음성 없음 |
| EXCESSIVE_NOISE | 과도한 소음 |
| TEXT_MISMATCH | 목표 문장 불일치 |
| ANALYSIS_UNAVAILABLE | 판단 가능한 정보 부족 |
| ANALYSIS_FAILED | 분석 처리 실패 |

## 요청 오류
```json
{"errorCode":"UNSUPPORTED_AUDIO_FORMAT","message":"지원하지 않는 녹음 형식이에요.","requestId":"request-001"}
```
| HTTP | 용도 |
|---|---|
| 400 | 필수 필드 누락·잘못된 요청 |
| 401 | 인증 필요 |
| 403 | 접근 권한 없음 |
| 404 | 예문·분석 ID 없음 |
| 413 | 업로드 크기 초과 |
| 415 | 미지원 미디어 형식 |
| 422 | 디코딩 불가·길이 등 의미적 검증 실패 |
| 429 | 요청 제한 초과 |
| 500 | 서버 내부 오류 |
| 503 | 분석 서비스 사용 불가 |

message는 사용자용 안내만 포함하고 내부 경로·스택·키를 포함하지 않는다. 프론트는 errorCode를 ApiError에 유지하고 알려진 공개 message 또는 HTTP별 안전한 문구로 표시한다. 임의의 HTTP 오류 본문은 그대로 노출하지 않는다. 성공 응답의 피드백은 텍스트로 렌더링한다.

## 음성 보관
서버 임시 음성은 분석 종료·실패 후 삭제한다. 비정상 종료 시 최대 보관 시간과 정리 작업은 협의한다. 장기 다시 듣기는 이번 API 범위에서 제외하며 기존 프론트 탭 메모리 재생을 유지한다. 새로고침·탭 종료 시 음성은 해제된다. 이번 변경은 음성 영구 저장·외부 AI 전송 기능을 추가하지 않는다.

## 담당자 합의 항목
API 주소·CORS 허용 출처, 초기 무인증 범위와 이후 인증·접근 권한, 처리 시간, 지원 코덱·크기·길이, 재시도 멱등 키와 서버 취소, 비정상 종료 시 음성 삭제, 사용자별 기록 조회 계약을 확정해야 한다.
현재 화면의 GET /learning-records는 Attempt에 savedAt(시간대 포함 ISO 8601)을 추가한 배열을 기대한다. 이 경로는 별도 합의 대상이며 이번 명세의 업로드 필수 경로는 아니다.

## 개발 전용 HTTP 모의 서버
frontend에서 `npm run mock:voice -- processing`으로 127.0.0.1:8787에 실행한다. 운영 백엔드가 아닌 고정 응답 검증 도구다. success, processing, failed, http-error, invalid, timeout, upload-timeout 시나리오를 제공한다. timeout은 결과 GET 응답을, upload-timeout은 POST 응답을 보내지 않아 실제 30초 중단을 확인한다. 예문·기록 조회도 지원한다.

Node의 multipart 파서로 file/sentenceId와 크기·MIME을 확인한다. 이 도구는 실제 코덱이나 발음을 평가하지 않는다. 음성을 요청 처리 메모리에서만 읽으며 원본을 저장·로그 출력·외부 전송하지 않는다. 개발용 로그에는 서버 생성 요청 ID, 경로 템플릿, 수신 여부, 허용된 MIME, 크기, 분석 ID·상태, 모의 점수, HTTP 코드·처리 시간만 표시한다. CORS는 localhost/127.0.0.1의 HTTP 개발 출처만 허용한다. 검증에는 Chrome 가상 마이크를 사용한다.
