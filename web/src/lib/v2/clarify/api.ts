"use client";
/**
 * "Hey Coach" API client: /coach/clarify (api/src/modules/coach_clarify). The browser sends the recorded
 * question; the server does speech-to-text (Saaras), the curriculum guard, reuse search and moderation, writing, review and
 * voice (Bulbul). Types mirror the backend's ClarificationView (board/board.ts after sanitise()).
 */
import { PUBLIC_API } from "@/lib/api-base";
import { clearCoachAuth, coachFetch, coachMe } from "@/lib/session";

export type Icon =
  | "person"
  | "team"
  | "doc"
  | "screen"
  | "db"
  | "clock"
  | "mail"
  | "phone"
  | "warning"
  | "check"
  | "cross"
  | "eye"
  | "chat"
  | "gear"
  | "chart"
  | "box"
  | "none";

type W = { at: string; w: number };
export type FlowDrawing = {
  kind: "flow";
  caption: string;
  steps: ({ label: string; sub: string; icon: Icon } & W)[];
  loop: { from: number; to: number; label: string } & W;
};
export type CompareSide = { title: string; icon: Icon; items: string[] } & W;
export type CompareDrawing = {
  kind: "compare";
  caption: string;
  left: CompareSide;
  right: CompareSide;
};
export type TimelineDrawing = {
  kind: "timeline";
  caption: string;
  unit: string;
  segments: ({ label: string; value: number; type: "work" | "wait" } & W)[];
};
export type CardsDrawing = {
  kind: "cards";
  caption: string;
  cards: ({ title: string; text: string; icon: Icon } & W)[];
};
export type Drawing =
  | FlowDrawing
  | CompareDrawing
  | TimelineDrawing
  | CardsDrawing;

export type Scene = {
  say: string;
  heading: string;
  drawing: Drawing;
  notes: ({ text: string } & W)[];
  /** `file` is the clip's full URL. `w[i]` is the start (ms) of word i of `say`. */
  audio?: { file: string; ms: number; w: number[] };
  /** The same scene in a second voice, when there is one. */
  audioIn?: { file: string; ms: number; w: number[] };
};

/**
 * The clip a scene plays in the learner's tutor voice (tutor-voice.ts): the second voice for "in" when the scene
 * has one, otherwise the main clip.
 */
export function sceneTrack(scene: Scene, voice: "us" | "in") {
  return (voice === "in" && scene.audioIn) || scene.audio;
}

export type Clarification = {
  id: string;
  lessonKey: string;
  chapterId: string | null;
  question: string;
  status: "published" | "private" | "retired";
  createdAt: string;
  title: string;
  summary: string;
  example: string;
  takeaway: string;
  scenes: Scene[];
};

export type Stage =
  | "hearing"
  | "checking"
  | "searching"
  | "writing"
  | "reviewing"
  | "voicing";
export type AskEvent =
  | { event: "stage"; data: { stage: Stage } }
  | { event: "transcript"; data: { text: string } }
  | {
      event: "declined";
      data: {
        code: string;
        message: string;
        audio: string | null;
        noteId?: string;
      };
    }
  | {
      event: "result";
      data: { noteId: string; reused: boolean; clarification: Clarification };
    }
  | { event: "error"; data: { code: string; message: string } };

export type Note = {
  id: string;
  kind: "clarification" | "text";
  text: string;
  chapterId: string | null;
  reused: boolean;
  helpful: boolean | null;
  createdAt: string;
  clarification: Clarification | null;
};

export type ClarifyStatus = {
  enabled: boolean;
  lessons: string[];
  /** Generated heyy.coach course lessons ("c-..." keys) are served too; they are not listed in `lessons`. */
  courses?: boolean;
  asksLeft: number;
  newLeft: number;
  /** Hey Coach needs an account: false for a signed-out visitor. */
  signedIn?: boolean;
};

export class ClarifyError extends Error {
  constructor(
    message: string,
    readonly kind: "signed-out" | "pro" | "limit" | "wait" | "unavailable" | "error",
  ) {
    super(message);
  }
}

const BASE = `${PUBLIC_API}/coach/clarify`;

/** Whether the visitor is signed in (GET /coach-auth/me, once per page). */
export const signedIn = async () => Boolean(await coachMe());

async function failure(res: Response): Promise<ClarifyError> {
  let j: Record<string, unknown> = {};
  try {
    j = (await res.json()) as Record<string, unknown>;
  } catch {
    // Not JSON.
  }
  const msg = typeof j.message === "string" && j.message ? j.message : null;
  if (res.status === 401) {
    clearCoachAuth();
    return new ClarifyError("Sign in to ask Hey Coach.", "signed-out");
  }
  if (res.status === 402)
    return new ClarifyError(msg ?? "Hey Coach on this week comes with Pro.", "pro");
  if (res.status === 429)
    return j.code === "daily_limit" || j.code === "hourly_limit"
      ? new ClarifyError(
          msg ?? "You have asked a lot today. Hey Coach is back tomorrow.",
          "limit",
        )
      : new ClarifyError(
          "That is a lot of questions in a minute. Wait a moment and ask again.",
          "wait",
        );
  if (res.status === 503)
    return new ClarifyError(
      msg ?? "Hey Coach is not available right now.",
      "unavailable",
    );
  return new ClarifyError(
    msg ?? "Hey Coach could not answer that. Try again.",
    "error",
  );
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await coachFetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ClarifyError(
      "We could not reach Hey Coach. Check your connection.",
      "error",
    );
  }
  if (!res.ok) throw await failure(res);
  const body = (await res.json()) as { data?: T };
  return body.data as T;
}

export const clarifyStatus = () => json<ClarifyStatus>("/status");
export const listNotes = (lessonKey: string) =>
  json<Note[]>(`/notes?lessonKey=${encodeURIComponent(lessonKey)}`);
export const addNote = (
  lessonKey: string,
  text: string,
  chapterId?: string | null,
) =>
  json<{ id: string; createdAt: string }>("/notes", {
    method: "POST",
    body: JSON.stringify({
      lessonKey,
      text,
      ...(chapterId ? { chapterId } : {}),
    }),
  });
export const removeNote = (id: string) =>
  json<{ id: string }>(`/notes/${id}`, { method: "DELETE" });
export const sendFeedback = (noteId: string, helpful: boolean) =>
  json<{ id: string }>(`/notes/${noteId}/feedback`, {
    method: "POST",
    body: JSON.stringify({ helpful }),
  });


/**
 * Asks a question (a recording, or typed text) and yields the server's events as they arrive. The stream ends with
 * one of declined, result or error.
 */
export async function* ask(
  input: {
    lessonKey: string;
    chapterId?: string | null;
    audio?: Blob;
    text?: string;
    /** The learner's language, or "auto" to detect it from the recording. */
    lang?: string;
  },
  signal?: AbortSignal,
): AsyncGenerator<AskEvent> {
  const fd = new FormData();
  fd.append("lessonKey", input.lessonKey);
  if (input.lang) fd.append("lang", input.lang);
  if (input.chapterId) fd.append("chapterId", input.chapterId);
  if (input.text) fd.append("text", input.text);
  if (input.audio)
    fd.append("audio", input.audio, `question.${extFor(input.audio.type)}`);
  let res: Response;
  try {
    res = await coachFetch(`${BASE}/ask`, {
      method: "POST",
      body: fd,
      signal,
    });
  } catch {
    if (signal?.aborted) return;
    throw new ClarifyError(
      "We could not reach Hey Coach. Check your connection.",
      "error",
    );
  }
  if (
    !res.ok ||
    !res.headers.get("content-type")?.includes("text/event-stream")
  )
    throw await failure(res);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (!event || !data) continue;
      try {
        yield { event, data: JSON.parse(data) } as AskEvent;
      } catch {
        // A malformed event is skipped.
      }
    }
  }
}

function extFor(type: string) {
  if (type.includes("webm")) return "webm";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("mp4") || type.includes("aac")) return "m4a";
  if (type.includes("wav")) return "wav";
  return "webm";
}
