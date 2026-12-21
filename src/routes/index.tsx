import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import {
  ArrowRight,
  Check,
  ClipboardCheck,
  FileText,
  MessageSquareText,
  Search,
  Scale,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LandingHeader } from "@/components/landing-header";
import { HearLogo } from "@/components/brand/logo";
import workplace from "@/assets/workplace.jpg";
import heroBanner from "@/assets/hear-hero-banner-v5.png";
import { useSession } from "@/lib/hear";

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

function Landing() {
  // Signed-in people go straight to their dashboard (revision #9).
  const { session, ready } = useSession();
  const navigate = useNavigate();
  useEffect(() => {
    if (ready && session) void navigate({ to: "/dashboard", replace: true });
  }, [ready, session, navigate]);
  useEffect(() => {
    const roadmap = document.getElementById("due-process");
    if (!roadmap || !("IntersectionObserver" in window)) {
      roadmap?.classList.add("is-visible");
      return;
    }

    roadmap.classList.add("motion-ready");
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        roadmap.classList.add("is-visible");
        observer.disconnect();
      },
      { threshold: 0.2 },
    );

    observer.observe(roadmap);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-background">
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
