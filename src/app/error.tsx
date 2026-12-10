"use client";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl leading-7 font-semibold text-foreground">Something went wrong</h1>
      <p className="max-w-md text-base leading-5 text-foreground-3">
        {error.message || "The workspace hit an unexpected error. Try again."}
      </p>
      <button className="btn btn-primary h-10 px-4 text-base leading-5" onClick={reset} type="button">
        Try again
      </button>
    </div>
  );
}
