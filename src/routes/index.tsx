import { createFileRoute, Link } from "@tanstack/react-router";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  FilePenLine,
  FileText,
  Lightbulb,
  MessageSquareText,
  Search,
  Scale,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LandingHeader } from "@/components/landing-header";
import { HearLogo } from "@/components/brand/logo";
import workplace from "@/assets/workplace.jpg";
import heroBanner from "@/assets/hear-hero-banner-v5.png";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Hear — Confidential workplace reporting" },
      {
        name: "description",
        content:
          "Raise a workplace concern confidentially, follow it by its case code, and see it through a fair, documented due process.",
      },
      { property: "og:title", content: "Hear — Confidential workplace reporting" },
      {
        property: "og:description",
        content: "Your voice matters. A clear path from concern to resolution.",
      },
      { property: "og:type", content: "website" },
    ],
  }),
  component: Landing,
});

const steps = [
  {
    icon: FileText,
    title: "Report it",
    copy: "Say what happened, who was involved and when. Add photos, videos or documents.",
  },
  {
    icon: Search,
    title: "Follow it",
    copy: "Get a case code and follow every step of your case from your account.",
  },
  {
    icon: Scale,
    title: "See it through",
    copy: "Every case follows due process: Notice to Explain, written explanation, Notice of Decision.",
  },
];

const processSteps = [
  { title: "Report", description: "Case is filed", icon: ClipboardCheck },
  { title: "Approver review", description: "Approver checks the report", icon: UserCheck },
  { title: "Investigation", description: "Facts are gathered", icon: Search },
  { title: "NTE", description: "Notice to Explain is sent", icon: FileText },
  { title: "Explanation", description: "Employee submits a reply", icon: MessageSquareText },
  { title: "NOD", description: "Notice of Decision is issued", icon: FileText },
  { title: "Closed", description: "Case is resolved", icon: Check },
];

const assistFeatures = [
  {
    title: "Read the report",
    description: "Get a clear summary of the facts, status, people, and timeline you can access.",
    icon: BookOpen,
  },
  {
    title: "Draft an NTE",
    description: "Turn visible case details into a starting Notice to Explain for review.",
    icon: FilePenLine,
  },
  {
    title: "Prepare an NOD",
    description: "Organize findings, the explanation, and resolution details before approval.",
    icon: FileText,
  },
  {
    title: "Know the next step",
    description: "Get guidance on deadlines, evidence, and the action waiting for you.",
    icon: Lightbulb,
  },
];

function Landing() {
  const [activeAssistIndex, setActiveAssistIndex] = useState(0);
  const [assistIsInteractive, setAssistIsInteractive] = useState(false);
  const [leavingAssistIndex, setLeavingAssistIndex] = useState<number | null>(null);
  const [leavingAssistDirection, setLeavingAssistDirection] = useState<"next" | "previous" | null>(
    null,
  );
  const assistSwipeStart = useRef<{ x: number; y: number } | null>(null);
  const assistAnimationTimer = useRef<number | null>(null);

  useEffect(() => {
    const roadmap = document.getElementById("due-process");
    if (!roadmap || !("IntersectionObserver" in window)) {
      roadmap?.classList.add("is-visible");
      return;
    }

    roadmap.classList.add("motion-ready");
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        roadmap.classList.add("is-visible");
        observer.disconnect();
      },
      { threshold: 0.2 },
    );

    observer.observe(roadmap);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setAssistIsInteractive(true);
    return () => {
      if (assistAnimationTimer.current !== null) {
        window.clearTimeout(assistAnimationTimer.current);
      }
    };
  }, []);

  const moveAssistCard = (nextIndex: number, direction: "next" | "previous") => {
    if (nextIndex === activeAssistIndex || leavingAssistIndex !== null) return;

    if (assistAnimationTimer.current !== null) {
      window.clearTimeout(assistAnimationTimer.current);
    }

    setLeavingAssistIndex(activeAssistIndex);
    setLeavingAssistDirection(direction);
    setActiveAssistIndex(nextIndex);
    assistAnimationTimer.current = window.setTimeout(() => {
      setLeavingAssistIndex(null);
      setLeavingAssistDirection(null);
      assistAnimationTimer.current = null;
    }, 400);
  };

  const showNextAssistCard = () => {
    moveAssistCard((activeAssistIndex + 1) % assistFeatures.length, "next");
  };

  const showPreviousAssistCard = () => {
    moveAssistCard(
      (activeAssistIndex - 1 + assistFeatures.length) % assistFeatures.length,
      "previous",
    );
  };

  const showAssistCard = (index: number) => {
    if (index === activeAssistIndex) return;
    moveAssistCard(index, index > activeAssistIndex ? "next" : "previous");
  };

  const handleAssistDeckKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      showNextAssistCard();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      showPreviousAssistCard();
    } else if (event.key === "Home") {
      event.preventDefault();
      showAssistCard(0);
    } else if (event.key === "End") {
      event.preventDefault();
      showAssistCard(assistFeatures.length - 1);
    }
  };

  const handleAssistPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary) {
      assistSwipeStart.current = { x: event.clientX, y: event.clientY };
    }
  };

  const handleAssistPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = assistSwipeStart.current;
    assistSwipeStart.current = null;
    if (!start || !event.isPrimary) return;

    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    if (Math.abs(deltaX) < 40 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
    if (deltaX < 0) showNextAssistCard();
    else showPreviousAssistCard();
  };

  return (
    <div className="landing-page min-h-screen bg-background">
      <LandingHeader />
      <main>
        <section className="workplace-hero relative isolate overflow-hidden">
          <img
            src={workplace}
            width={1920}
            height={1024}
            alt=""
            className="absolute inset-0 -z-20 h-full w-full object-cover object-right"
          />
          <div className="hero-wash absolute inset-0 -z-10" />
          <div className="w-full px-4 py-14 sm:px-6 md:py-24 lg:px-8 xl:py-28">
            <div className="hero-in max-w-xl 2xl:max-w-2xl">
              <p className="inline-flex items-center gap-2 rounded-full bg-card/80 px-3 py-1 text-xs font-semibold text-primary ring-1 ring-border">
                <ShieldCheck className="size-3.5" />
                Confidential, not anonymous
              </p>
              <h1 className="mt-6 text-5xl font-extrabold leading-[1.02] text-foreground sm:text-6xl md:text-7xl 2xl:text-8xl">
                Your voice matters.
                <br />
                <span className="text-primary">Let it be heard.</span>
              </h1>
              <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground md:text-lg 2xl:max-w-lg 2xl:text-xl 2xl:leading-8">
                Raise a workplace concern safely. Only HR sees who filed it, and every case follows
                a clear, fair process to the end.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg" className="h-12 px-6 text-base">
                  <Link to="/signin">
                    Sign in to report
                    <ArrowRight />
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="h-12 bg-card/90 px-6 text-base sm:hidden"
                >
                  <Link to="/signup">Create account</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>

        <section id="how-it-works" tabIndex={-1} className="border-y border-border bg-card">
          <div className="grid w-full gap-8 px-4 py-12 sm:px-6 md:grid-cols-3 lg:px-8 xl:gap-16">
            {steps.map(({ icon: Icon, title, copy }, i) => (
              <div key={title} className="step-card flex gap-4 rounded-2xl p-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                  <Icon className="size-5" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">Step {i + 1}</p>
                  <h2 className="mt-1 text-lg font-bold">{title}</h2>
                  <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{copy}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <div className="process-section-divider" aria-hidden="true">
          <span />
        </div>

        <section
          id="due-process"
          tabIndex={-1}
          aria-label="The due process every case follows"
          className="process-roadmap w-full px-4 py-12 sm:px-6 lg:px-8"
        >
          <h2 className="text-2xl font-extrabold">The due process every case follows</h2>
          <ol className="process-roadmap-list mt-8">
            {processSteps.map(({ title, description, icon: Icon }, i) => (
              <li
                key={title}
                className={`process-roadmap-item${i === processSteps.length - 1 ? " process-roadmap-item-final" : ""}`}
              >
                <article
                  className="process-roadmap-card"
                  tabIndex={0}
                  aria-label={`${title}: ${description}`}
                >
                  <div className="process-roadmap-card-heading">
                    <span className="process-roadmap-icon" aria-hidden="true">
                      <Icon className="size-4" />
                    </span>
                    <h3>{title}</h3>
                  </div>
                  <p>{description}</p>
                </article>
                <span className="process-roadmap-node" aria-hidden="true">
                  {i === processSteps.length - 1 ? <Check className="size-4" /> : i + 1}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <div className="bg-card">
          <figure className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-10 lg:py-8 xl:px-16">
            <img
              src={heroBanner}
              width={3840}
              height={1280}
              alt="Hear banner for confidential workplace reporting, evidence sharing, and case tracking."
              loading="lazy"
              decoding="async"
              className="block h-auto w-full rounded-2xl"
            />
          </figure>
        </div>

        <section
          aria-labelledby="hear-assist-title"
          className={`ai-assist-section${assistIsInteractive ? " ai-assist-section--js" : ""}`}
        >
          <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-10 lg:py-16 xl:px-16">
            <div className="ai-assist-layout">
              <div className="ai-assist-copy">
                <div className="flex max-w-2xl items-start gap-3">
                  <span className="ai-assist-mark" aria-hidden="true">
                    <Sparkles className="size-5" />
                  </span>
                  <div>
                    <h2 id="hear-assist-title" className="text-2xl font-extrabold md:text-3xl">
                      Meet Hear Assist
                    </h2>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground md:text-base">
                      AI support for clearer reports and better case decisions.
                    </p>
                  </div>
                </div>
                <p className="mt-5 max-w-2xl text-sm leading-6 text-muted-foreground">
                  Available to HR, approvers, and employees replying to a notice. Hear Assist
                  suggests and drafts from the case details each person is allowed to see.
                </p>
                <p className="ai-assist-note mt-6 text-xs font-medium text-muted-foreground">
                  Review every suggestion before a document is sent or a decision is recorded.
                </p>
              </div>
              <div className="ai-assist-deck-column">
                <div
                  className="ai-assist-deck-region"
                  role="region"
                  aria-roledescription="carousel"
                  aria-label="Hear Assist features"
                  tabIndex={0}
                  onKeyDown={handleAssistDeckKeyDown}
                  onPointerDown={handleAssistPointerDown}
                  onPointerUp={handleAssistPointerUp}
                  onPointerCancel={() => {
                    assistSwipeStart.current = null;
                  }}
                >
                  <div className="ai-assist-deck">
                    {assistFeatures.map(({ title, description, icon: Icon }, index) => {
                      const isFront = index === activeAssistIndex;
                      const isHidden = assistIsInteractive && !isFront;
                      const stackPosition =
                        (index - activeAssistIndex + assistFeatures.length) % assistFeatures.length;
                      const isLeaving = leavingAssistIndex === index;

                      return (
                        <article
                          key={title}
                          className={`ai-assist-deck-card${isFront ? " is-front" : ""}${isLeaving ? ` is-leaving is-leaving-${leavingAssistDirection}` : ""}`}
                          data-stack-position={stackPosition}
                          role="group"
                          aria-roledescription="slide"
                          aria-label={`${index + 1} of ${assistFeatures.length}: ${title}`}
                          aria-hidden={isHidden ? true : undefined}
                          inert={isHidden}
                        >
                          <div className="ai-assist-deck-card-content">
                            <span className="ai-assist-icon" aria-hidden="true">
                              <Icon className="size-5" />
                            </span>
                            <span className="ai-assist-step-label">
                              {index + 1} / {assistFeatures.length}
                            </span>
                            <h3 className="ai-assist-card-title">{title}</h3>
                            <p className="ai-assist-description">{description}</p>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  <div className="ai-assist-deck-controls">
                    <button
                      type="button"
                      className="ai-assist-deck-control"
                      aria-label="Previous card"
                      onClick={showPreviousAssistCard}
                    >
                      <ChevronLeft className="size-5" aria-hidden="true" />
                    </button>
                    <span className="ai-assist-deck-counter" aria-hidden="true">
                      {activeAssistIndex + 1} / {assistFeatures.length}
                    </span>
                    <button
                      type="button"
                      className="ai-assist-deck-control"
                      aria-label="Next card"
                      onClick={showNextAssistCard}
                    >
                      <ChevronRight className="size-5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="ai-assist-deck-dots">
                    {assistFeatures.map(({ title }, index) => (
                      <button
                        key={title}
                        type="button"
                        className="ai-assist-deck-dot"
                        aria-label={`Go to card ${index + 1}`}
                        aria-current={index === activeAssistIndex ? "true" : undefined}
                        onClick={() => showAssistCard(index)}
                      />
                    ))}
                  </div>
                  <p className="sr-only" aria-live="polite">
                    {`Card ${activeAssistIndex + 1} of ${assistFeatures.length}: ${assistFeatures[activeAssistIndex].title}`}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer className="border-t border-border bg-card">
        <div className="flex w-full flex-col gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <HearLogo className="h-6" />
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link to="/terms" className="font-semibold text-primary hover:underline">
              Terms and Conditions
            </Link>
            <span>Demo workspace: data stays in this browser. Not for real reports.</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
