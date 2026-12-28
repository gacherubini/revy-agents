// Fixed values of event routines, in one place.
import { VALIDADE_ESCOLHA_MS } from "../approval/approval-choice.mjs";
import { fuso } from "../common/timezone.mjs";
export { GUARDA_MS as REVIEW_LIFETIME_MS } from "../approval/approval.mjs";

export const QUERY_INTERVAL_MS = 15 * 60_000; // interval between queries of a routine (owner's request, 16 Dec: 15 min)
// The source is only queried on business days, from 8 to 19 home time (owner's request, 16 Dec): at night and on weekends
// nothing goes into the queue. "Send" and sending what is already ready do not depend on this.
export const BUSINESS_HOURS = Object.freeze({ dias: [1, 2, 3, 4, 5], de: 8, ate: 19 });
export function isBusinessHours(now, h = BUSINESS_HOURS) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: h.fuso ?? fuso(), weekday: "short", hour: "numeric", hourCycle: "h23" })
    .formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const hour = Number(parts.hour);
  return h.dias.includes(day) && hour >= h.de && hour < h.ate;
}
export const MAX_NEW_PER_READ = 20; // new items going into the queue per query; the rest goes on the next
export const FAILURES_BEFORE_NOTICE = 3;
export const READ_TIMEOUT_MS = 60_000; // cap of one source read
export const EVENTS_BUDGET_MS = 45_000; // cap of querying all routines in one timer run
export const AGENT_BUDGET_MS = 90_000; // cap of the agent executor per run (adds to that of the crons in the oneshot timer)
export const MAX_ATTEMPTS = 3;
export const STUCK_MS = 35 * 60_000; // an agent item running longer than this goes back to the queue (dead process); above the routine's 30 min cap
export const PIPELINE_WAIT_NOTICE_MS = 60 * 60_000;
export const BACKLOG_LIFETIME_MS = 24 * 3600_000;
// The review request is worth the same as the record keeps: one place only.
// (Re-exported from GUARDA_MS at the top.)
// The "which?" choice comes from the shared module (approval-choice.mjs): one place only.
export const CHOICE_LIFETIME_MS = VALIDADE_ESCOLHA_MS;
// a loose "sim"/"não" only decides the review until this time after its notice to the owner (avisadoAoDono); "send" after that asks for confirmation.
// The review submission event belongs to the owner (word on Telegram or dashboard button), never to third-party text. Closed list;
// any other value becomes COMMENT. It is the only place defining it: approval, dashboard and GitHub submission import from here.
export const REVIEW_EVENTS = Object.freeze(["COMMENT", "APPROVE", "REQUEST_CHANGES"]);
export const reviewEvent = (v) => (typeof v === "string" && REVIEW_EVENTS.includes(v) ? v : "COMMENT");
export const REVIEW_CURRENT_MS = 30 * 60_000;
export const CLAUDE_TIMEOUT_MS = 30 * 60_000;
// The review waits for the PR head CI: with a check still running, the item goes back to the queue and tries again in CI_WAIT_MS.
// Past CI_MAX_WAIT_MS since the item arrived, reviews anyway and the review says CI had not finished.
export const CI_WAIT_MS = 5 * 60_000;
export const CI_MAX_WAIT_MS = 60 * 60_000;
export const MAX_DIFF_BYTES = 300_000;
export const MAX_HEAD_FILES = 30;
export const MAX_FILE_BYTES = 100_000;
export const MAX_COMMENTS_IN_NOTICE = 20;
export const MAX_COMMENT_TEXT = 300;
export const MAX_HEAD_BYTES = 1_000_000; // sum of the PR head files saved for the review (pr.diff apart)
export const MAX_OWNER_TEXT = 3500; // a routine executor message to the owner (Telegram cuts at 4096)
