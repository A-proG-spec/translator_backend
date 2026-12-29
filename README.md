# translator_backend

## WebSocket protocol (`/ws`)

Connect to `/ws?token=<accessToken>&meetingId=<id>` (access JWT + owned meeting).
Close codes: `4401` for missing/invalid/expired token, `4404` if the meeting does not exist or belongs to another user.

- Client → server: JSON `{type:'partial', text}`, `{type:'final', seq, startMs, endMs, text, speaker?}`, `{type:'ping'}`, or binary audio frames (Groq Whisper mode).
- Server → client: `{type:'ready', meetingId}`, `{type:'partial', text}`, `{type:'final', segment}`, `{type:'action', actionItem}`, `{type:'error', message}`, `{type:'pong'}`.

With `NODE_ENV=test`, the server uses `PassthroughTranscriber` (no Groq calls) and `MockTranslator` (`[target] text`), so integration tests drive `/ws` by sending `{type:'final'}` JSON directly. See `tests/integration/ws.test.ts`.
