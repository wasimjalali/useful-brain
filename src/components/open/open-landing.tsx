import type { ReactNode } from "react";

import { UsefulBrainLogo } from "@/components/useful-brain-logo";
import {
  OPEN_BOOK_HREF,
  OPEN_BOOK_LABEL,
  OPEN_BUILD_HREF,
  OPEN_GITHUB_HREF,
  OPEN_GITHUB_LABEL,
} from "@/lib/open-site";

import { BRIGHTWELL_SCORE } from "./brightwell-score";
import { OpenShot } from "./open-shot";

/** For a plain link, never a router one: on the demo host only a full page load signs a visitor in (demo-sign-in.ts). */
const DEMO_HREF = "/chat";

const COLUMN = "mx-auto w-full max-w-6xl px-6";
const HEADING = "text-3xl leading-tight font-medium tracking-title text-balance";
const LEAD = "text-xl leading-7 text-pretty text-foreground-3";
/** A crop from inside a window gets the window's edge back. */
const FRAME = "overflow-hidden rounded-stage shadow-window";
const LINK = "underline decoration-border-strong underline-offset-4 transition-colors duration-150 hover:decoration-foreground";

function TryDemo() {
  return (
    <a className="btn btn-primary min-h-12 px-5 text-lg" href={DEMO_HREF}>
      Try the demo
    </a>
  );
}

function BookAudit() {
  return (
    <a className="btn btn-secondary min-h-12 px-5 text-lg" href={OPEN_BOOK_HREF}>
      {OPEN_BOOK_LABEL}
    </a>
  );
}

/** A claim on the left and the product doing it on the right; stacked below 1024px. */
function Proof({ title, children, shot }: { title: string; children: ReactNode; shot: ReactNode }) {
  return (
    <section className={`${COLUMN} grid items-center gap-x-16 gap-y-8 pt-24 lg:grid-cols-5 lg:pt-36`}>
      <div className="flex flex-col gap-4 lg:col-span-2">
        <h2 className={HEADING}>{title}</h2>
        {children}
      </div>
      <div className={`lg:col-span-3 bg-card pb-3 ${FRAME}`}>{shot}</div>
    </section>
  );
}

export function OpenLanding() {
  return (
    <div className="min-h-full bg-background text-foreground [--app-ring-gap:var(--background)]">
      <header className={`${COLUMN} flex h-18 items-center justify-between gap-3 whitespace-nowrap`}>
        <div className="flex items-center gap-3.5">
          <a className="flex min-h-10 items-center" href="/open">
            <UsefulBrainLogo />
          </a>
          <a
            className="hidden min-h-10 items-center border-l border-border-strong pl-3.5 text-sm text-foreground-3 transition-colors duration-150 hover:text-foreground sm:flex"
            href={OPEN_BUILD_HREF}
          >
            by Useful Build
          </a>
        </div>
        <a className="btn btn-secondary min-h-10 px-2.5 text-base sm:px-3.5" href={OPEN_BOOK_HREF}>
          {OPEN_BOOK_LABEL}
        </a>
      </header>

      <main>
        <section className={`${COLUMN} pt-14 sm:pt-20`}>
          <h1 className="max-w-3xl text-hero leading-none font-medium tracking-title text-balance">
            Answers from your own documents, with the proof attached.
          </h1>
          <p className={`mt-6 max-w-2xl ${LEAD}`}>
            Your team asks in plain words. Useful Brain answers from the documents each person is allowed to read, shows
            the passage behind it and says so when there isn&apos;t one.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <TryDemo />
            <BookAudit />
            <a className={`py-3 text-lg sm:px-2 ${LINK}`} href={OPEN_GITHUB_HREF}>
              {OPEN_GITHUB_LABEL}
            </a>
          </div>
          <p className="mt-4 text-base text-foreground-3">
            No sign-in. Ask six sample questions about Brightwell, a made-up company.
          </p>
        </section>

        <section className={`${COLUMN} pt-14 sm:pt-16`}>
          {/* The wide capture holds the app's own two panels; the phone one is cut from inside a panel. */}
          <div className="max-md:max-w-md max-md:overflow-hidden max-md:rounded-stage max-md:shadow-window">
            <OpenShot
              alt="A question about parental leave, answered with a numbered citation. The cited passage from the Parental Leave Policy shows with the matching words highlighted."
              bleed={20}
              phoneBelow={768}
              phone={{ name: "answer-phone", width: 402, height: 565 }}
              wide={{ name: "answer", width: 1022, height: 681 }}
            />
          </div>
          <div className="grid gap-x-16 gap-y-4 pt-10 md:pt-0 lg:grid-cols-2">
            <h2 className={HEADING}>Every answer points to its passage.</h2>
            <p className={LEAD}>
              Click a number to open the document at the exact lines the answer came from. People only get answers from
              documents they&apos;re allowed to read.
            </p>
          </div>
        </section>

        <Proof
          shot={
            <OpenShot
              alt="A question about tuition for a master's degree. The reply: I couldn't find this in the documents you can read, so I won't guess. The missing document has been requested from an admin."
              phone={{ name: "refusal-phone", width: 438, height: 301 }}
              wide={{ name: "refusal", width: 700, height: 221 }}
            />
          }
          title="When it doesn't know, it says so."
        >
          <p className={LEAD}>
            No guess and no made-up source. One click asks an admin for the missing document, and the person who asked
            can see what happened to it.
          </p>
        </Proof>

        <Proof
          shot={
            <OpenShot
              alt="The To fix list. A question about the 401(k) match with no answer, asked by 6 people. An answer about Dublin that 4 people marked outdated. A security checklist past its review date."
              phone={{ name: "to-fix-phone", width: 366, height: 340 }}
              wide={{ name: "to-fix", width: 660, height: 220 }}
            />
          }
          title="It shows you what to fix."
        >
          <p className={LEAD}>
            Questions with no answer, answers people marked wrong and documents past their review date land in one list,
            the ones that affect the most people first.
          </p>
        </Proof>

        <section className={`${COLUMN} grid gap-x-16 gap-y-16 pt-24 lg:grid-cols-2 lg:gap-y-4 lg:pt-36`}>
          <div className="grid gap-4 lg:row-span-3 lg:grid-rows-subgrid">
            <h2 className="text-2xl font-medium tracking-title">It finds documents that disagree.</h2>
            <p className={LEAD}>
              You see both passages together, with the words that clash marked, and decide which one is right.
            </p>
            <div className={`mt-2 self-start bg-dialog pb-5 ${FRAME}`}>
              <OpenShot
                alt="Two passages that disagree. The IT Equipment Handbook says laptops are replaced after 3 years. Budget Policy 2027 says after 4 years."
                phone={{ name: "disagree-phone", width: 316, height: 353 }}
                wide={{ name: "disagree", width: 510, height: 304 }}
              />
            </div>
          </div>
          <div className="grid gap-4 lg:row-span-3 lg:grid-rows-subgrid">
            <h2 className="text-2xl font-medium tracking-title">It keeps up with your files.</h2>
            <p className={LEAD}>
              Connected Google Drive folders are checked every hour. Changes are tested, then go live with your yes, or by
              themselves if you prefer. While changes wait for your yes, the hourly checks pause.
            </p>
            <div className={`mt-2 self-start bg-dialog ${FRAME}`}>
              <OpenShot
                alt="The connectors and where each one stands. GitHub is up to date. Google Drive's Engineering runbooks folder has a draft ready to promote."
                phone={{ name: "sources-phone", width: 440, height: 395 }}
                wide={{ name: "sources", width: 552, height: 307 }}
              />
            </div>
          </div>
        </section>

        <section className={`${COLUMN} pt-24 lg:pt-36`}>
          <div className="grid items-start gap-x-16 gap-y-6 border-t border-border-strong pt-12 lg:grid-cols-2">
            <h2 className="text-hero leading-none font-medium tracking-title">
              {BRIGHTWELL_SCORE.passed} of {BRIGHTWELL_SCORE.questions}
              <span className="block pt-3 text-3xl text-foreground-3">test questions right</span>
            </h2>
            <div className="flex flex-col gap-4">
              <p className={LEAD}>
                We put the same {BRIGHTWELL_SCORE.questions} questions about Brightwell to the full product, with its AI
                model. Some can&apos;t be answered from the documents the person asking may read, and there the only right answer is
                to say so.
              </p>
              <p className={LEAD}>
                This run missed {BRIGHTWELL_SCORE.questions - BRIGHTWELL_SCORE.passed}: it answered one question it had to refuse with a related fact,
                refused 2 it could have answered and left out part of a job title. Nobody was shown a document they may not read.
              </p>
              <p className="text-base text-foreground-3">
                Measured on {BRIGHTWELL_SCORE.measuredOn}. We corrected the answer key on 29 December, so scores from before
                that don&apos;t compare.{" "}
                <a className={`text-foreground ${LINK}`} href={`${OPEN_GITHUB_HREF}/blob/main/${BRIGHTWELL_SCORE.source}`}>
                  Read the full result
                </a>
              </p>
            </div>
          </div>
        </section>

        <section className={`${COLUMN} grid items-start gap-x-16 gap-y-6 py-24 lg:grid-cols-2 lg:py-36`}>
          <h2 className={HEADING}>Ask it something.</h2>
          <div className="flex flex-col gap-8">
            <p className={LEAD}>
              Or have it on your own documents: Useful Build builds, customizes and maintains it for companies.
            </p>
            <div className="flex flex-wrap gap-3">
              <TryDemo />
              <BookAudit />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border-strong">
        <div className={`${COLUMN} flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-8 text-base text-foreground-3`}>
          <p>
            A{" "}
            <a className={`text-foreground ${LINK}`} href={OPEN_BUILD_HREF}>
              Useful Build
            </a>{" "}
            product
          </p>
          <p>Every company, person and document shown here is made up.</p>
        </div>
      </footer>
    </div>
  );
}
