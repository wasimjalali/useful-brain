"use client";

import { EVAL_PRINCIPALS } from "@/lib/eval/eval-principals";

const STORAGE_KEY = "useful-brain.assumed-principal";

export function loadAssumedPrincipalKey(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored && EVAL_PRINCIPALS.some((principal) => principal.key === stored)
      ? stored
      : null;
  } catch {
    return null;
  }
}

export function assumedPrincipalFor(key: string | null) {
  const principal = EVAL_PRINCIPALS.find((candidate) => candidate.key === key);
  return principal
    ? {
        userId: principal.userId,
        roles: principal.roles,
        departments: principal.departments,
      }
    : null;
}
