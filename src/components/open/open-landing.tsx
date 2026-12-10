import Image from "next/image";

import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import {
  campaignRun,
  formatPassRate,
  NORTHWIND_CAMPAIGN,
} from "@/lib/eval/campaign-snapshot";
import {
  OPEN_BOOK_HREF,
  OPEN_BOOK_LABEL,
  OPEN_BUILD_HREF,
  OPEN_GITHUB_HREF,
  OPEN_GITHUB_LABEL,
} from "@/lib/open-site";

const latest = campaignRun(NORTHWIND_CAMPAIGN.latestKey);

function UsefulBuildMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 32 32">
      <path d="M4 4H11V21H28V28H4Z" fill="currentColor" />
      <path d="M14 4H28V18H21V11H14Z" fill="currentColor" />
    </svg>
  );
}

function HeroGrid() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg className="h-full w-full" preserveAspectRatio="none" viewBox="0 0 1440 620">
        <defs>
          <pattern id="open-sheet-grid" height="96" patternUnits="userSpaceOnUse" width="96">
            <path d="M96 0H0V96" fill="none" stroke="var(--border-strong)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </pattern>
        </defs>
        <rect fill="url(#open-sheet-grid)" height="620" opacity="0.56" width="1440" />
        <path d="M0 540H1440" fill="none" opacity="0.18" stroke="var(--foreground-3)" vectorEffect="non-scaling-stroke" />
        <path d="M192 0V620M1248 0V620" fill="none" opacity="0.18" stroke="var(--foreground-3)" vectorEffect="non-scaling-stroke" />
        <path d="M1224 72V120M1272 72V120M1224 72H1272M1224 120H1272" fill="none" opacity="0.24" stroke="var(--foreground-3)" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

const SHOTS = [
  {
    src: "/open/chat.png",
    alt: "Useful Brain chat with a cited answer and the evidence inspector open.",
    title: "Chat",
    body: "Every factual answer cites the retrieved chunk. Missing evidence is a refusal, not a guess.",
  },
  {
    src: "/open/sources.png",
    alt: "Useful Brain Sources inventory with the operator corpus and document list.",
    title: "Sources",
    body: "The operator corpus stays visible. Promotion is an explicit step, so a failed draft cannot change retrieval.",
  },
  {
    src: "/open/evals.png",
    alt: "Useful Brain Evals dashboard for the locked Northwind campaign.",
    title: "Evals",
    body: `Locked Northwind run: ${latest.passed}/${latest.scored}, ${formatPassRate(latest.passRate)}. ${NORTHWIND_CAMPAIGN.documents} documents, ${NORTHWIND_CAMPAIGN.questions} questions.`,
  },
] as const;

export function OpenLanding() {
  return (
    <div className="min-h-full bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b border-transparent bg-background/90">
        <div className="mx-auto flex h-[72px] max-w-[1248px] items-center gap-6 px-6">
          <div className="mr-auto flex items-center gap-3.5">
            <a aria-label="Useful Brain" href="/open">
              <UsefulBrainLogo />
            </a>
            {/* Named by its text, "by Useful Build", on every width: the spaces keep the words apart for assistive tech
                (a flex row drops them from the layout), and on a phone the full name stays readable behind "UB". */}
            <a
              className="flex min-h-10 items-center gap-1.5 border-l border-border-strong pl-3.5 text-[13px] text-foreground-3 transition-colors duration-150 hover:text-foreground"
              href={OPEN_BUILD_HREF}
            >
              <span>by</span>{" "}
              <UsefulBuildMark className="size-[17px]" />{" "}
              <strong className="sr-only text-[13.5px] font-medium text-foreground sm:not-sr-only">Useful Build</strong>
              <span aria-hidden="true" className="font-medium text-foreground sm:hidden">
                UB
              </span>
            </a>
          </div>
          <a className="btn btn-primary min-h-10 px-3 text-base leading-5" href={OPEN_BOOK_HREF}>
            {OPEN_BOOK_LABEL}
          </a>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden py-16 text-center sm:py-24">
          <HeroGrid />
          <div className="relative mx-auto max-w-[1248px] px-6">
          <h1 className="mx-auto max-w-[16em] text-[2.5rem] font-medium leading-[1.02] tracking-[-0.042em] text-foreground sm:text-[4rem]">
            Answers only from evidence you can inspect.
          </h1>
          <p className="mx-auto mt-6 max-w-[52ch] text-[18px] leading-[1.55] text-foreground-3">
            Useful Brain is a company knowledge agent. It retrieves documents
            the operator may read, cites every factual answer, and refuses when
            the corpus does not support the claim.
          </p>
          <p className="mx-auto mt-3 max-w-[52ch] text-[18px] leading-[1.55] text-foreground-3">
            <a className="text-foreground underline underline-offset-4" href={OPEN_BUILD_HREF}>Useful Build</a>{" "}
            builds, customizes, and maintains this for companies.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <a
              className="btn btn-primary inline-flex min-h-[52px] px-6 text-lg leading-6"
              href={OPEN_BOOK_HREF}
            >
              {OPEN_BOOK_LABEL}
            </a>
            <a
              className="btn btn-secondary inline-flex min-h-[52px] px-6 text-lg leading-6"
              href={OPEN_GITHUB_HREF}
            >
              {OPEN_GITHUB_LABEL}
            </a>
          </div>
          </div>
        </section>

        {SHOTS.map((shot) => (
          <section className="mx-auto max-w-[1248px] px-6 pt-16 last:pb-24" key={shot.title}>
            <div className="mb-5 max-w-xl">
              <h2 className="text-[28px] font-medium tracking-[-0.03em] text-foreground">
                {shot.title}
              </h2>
              <p className="mt-2 text-[16.5px] leading-[1.55] text-foreground-3">
                {shot.body}
              </p>
            </div>
            <figure className="overflow-visible rounded-none border border-border-strong bg-card">
              <Image
                alt={shot.alt}
                className="block h-auto w-full"
                height={900}
                src={shot.src}
                width={1440}
              />
            </figure>
          </section>
        ))}
      </main>

      <footer className="mt-20 border-t border-border">
        <div className="mx-auto flex max-w-[1248px] flex-wrap items-center justify-between gap-3 px-6 py-8 text-base leading-5 text-foreground-3">
          <p>
            A{" "}
            <a className="text-foreground underline-offset-2 hover:underline" href={OPEN_BUILD_HREF}>
              Useful Build
            </a>{" "}
            product.
          </p>
          <a className="btn btn-primary min-h-10 px-3" href={OPEN_BOOK_HREF}>
            {OPEN_BOOK_LABEL}
          </a>
        </div>
      </footer>
    </div>
  );
}
