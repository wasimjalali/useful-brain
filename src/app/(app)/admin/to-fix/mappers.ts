import type { FeedbackReason } from "@/lib/contracts/chat";
import type { ConflictCheck, ToFixItem, ToFixQuestion, ToFixResponse } from "@/lib/contracts/to-fix";
import type { CheckView, ToFixRowView, ToFixView } from "@/lib/contracts/to-fix-view";
import { REVIEW_OVERDUE_LABEL } from "@/lib/document-dates";
import { effectiveLabel } from "@/lib/library/mappers";

const DOT = " · ";
const DAY_MS = 86_400_000;

const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

/** Whole UTC days, as everywhere else the app counts days. */
function daysAgo(at: number, now: number): string {
  const days = Math.floor(now / DAY_MS) - Math.floor(at / DAY_MS);
  if (days <= 0) return "today";
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const MARKED: Record<FeedbackReason, string> = {
  wrong: "Marked wrong",
  outdated: "Marked outdated",
  incomplete: "Marked incomplete",
  missing_source: "Missing source",
};

/** No answer outweighs a bad one unless more people got the bad one. */
const mostlyUnanswered = ({ noAnswer, votes }: ToFixQuestion) =>
  noAnswer >= votes.reduce((sum, vote) => sum + vote.people, 0);

function problemOf(item: ToFixQuestion): string {
  if (mostlyUnanswered(item)) return "No answer";
  const reason = item.votes.find((vote) => vote.reason !== null)?.reason;
  return reason ? MARKED[reason] : "Voted down";
}

function mapItem(item: ToFixItem, now: number): ToFixRowView {
  if (item.kind === "overdue") {
    return {
      kind: "overdue",
      id: item.id,
      documentId: item.document.id,
      title: item.document.title,
      problem: REVIEW_OVERDUE_LABEL,
      canConfirm: !item.document.synced,
      meta: [
        `Review by ${effectiveLabel(item.reviewBy)}`,
        ...(item.people > 0 ? [`cited to ${people(item.people)}`] : []),
        ...(item.document.synced ? ["change it at its source, then sync"] : []),
      ].join(DOT),
    };
  }
  if (item.kind === "conflict") {
    return {
      kind: "conflict",
      id: item.id,
      title: item.difference,
      problem: "Documents disagree",
      meta: [
        `${item.a.document.title} and ${item.b.document.title}`,
        ...(item.people > 0 ? [`cited to ${people(item.people)}`] : []),
      ].join(DOT),
      conflict: item,
    };
  }
  const requests = item.requestIds.length;
  return {
    kind: "question",
    id: item.id,
    title: item.wordings[0],
    wordings: item.wordings,
    askedAfter: item.askedAfter,
    requestIds: item.requestIds,
    requestsLabel: `${people(requests)} sent a request`,
    document: item.document ? { id: item.document.id, title: item.document.title } : null,
    step: item.answeredSince
      ? "answered"
      : !item.document || mostlyUnanswered(item)
        ? "answer"
        : item.rewritten
          ? "fixed"
          : "fix",
    through: item.lastAt,
    problem: item.answeredSince ? "Answered since" : problemOf(item),
    meta: [
      people(item.people),
      ...(item.withFile > 0 ? [`${item.withFile < item.people ? `${item.withFile} ` : ""}asked about a file of their own`] : []),
      ...(requests > 0 ? [`${requests} ${requests === 1 ? "request" : "requests"}`] : []),
      ...(item.document ? [item.document.title] : []),
      daysAgo(item.lastAt, now),
    ].join(DOT),
  };
}

export function mapToFix(response: ToFixResponse): ToFixView {
  const isWaiting = (item: ToFixItem) => {
    if (item.kind === "conflict") return item.a.document.inDraft || item.b.document.inDraft;
    return item.kind === "question" ? item.waiting : item.document.inDraft;
  };
  const rows = (waiting: boolean) =>
    response.items.filter((item) => isWaiting(item) === waiting).map((item) => mapItem(item, response.generatedAt));
  return { rows: rows(false), waiting: rows(true), draftOpen: response.draftOpen, canAct: response.canAct };
}

export function mapCheck(check: ConflictCheck | null, now: number): CheckView {
  if (!check) return { running: false, label: null };
  switch (check.status) {
    case "running":
      return { running: true, label: "This takes a few minutes" };
    case "failed":
      return { running: false, label: "The last check didn't finish" };
    case "done":
      return {
        running: false,
        label: `Checked ${daysAgo(check.at, now)}${check.partial ? `${DOT}some passages couldn't be compared` : ""}`,
      };
  }
}
