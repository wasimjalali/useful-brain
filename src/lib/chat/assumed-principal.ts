"use client";

import { NORTHWIND_PRINCIPALS } from "@/lib/eval/northwind-principals";

const STORAGE_KEY = "useful-brain.assumed-principal";

export function loadAssumedPrincipalKey(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored && NORTHWIND_PRINCIPALS.some((principal) => principal.key === stored)
      ? stored
      : null;
  } catch {
    return null;
  }
}

export function assumedPrincipalFor(key: string | null) {
  const principal = NORTHWIND_PRINCIPALS.find((candidate) => candidate.key === key);
  return principal
    ? {
        userId: principal.userId,
        roles: principal.roles,
        departments: principal.departments,
      }
    : null;
}
