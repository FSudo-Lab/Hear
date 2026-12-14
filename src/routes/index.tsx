import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, FileText, Search, Scale, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PublicHeader } from "@/components/public-header";
import { HearLogo } from "@/components/brand/logo";
import workplace from "@/assets/workplace.jpg";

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

function Landing() {
  return (
    <div className="min-h-screen bg-background">
      <PublicHeader />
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

        <section className="border-y border-border bg-card">
          <div className="grid w-full gap-8 px-4 py-12 sm:px-6 md:grid-cols-3 lg:px-8 xl:gap-16">
            {steps.map(({ icon: Icon, title, copy }, i) => (
              <div key={title} className="step-card flex gap-4">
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

        <section className="w-full px-4 py-12 sm:px-6 lg:px-8">
          <h2 className="text-2xl font-extrabold">The due process every case follows</h2>
          <ol className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {[
              "Report",
              "Approver review",
              "Investigation",
              "NTE",
              "Explanation",
              "NOD",
              "Closed",
            ].map((s, i) => (
              <li key={s} className="process-step rounded-xl border border-border bg-card p-3">
                <span className="flex size-7 items-center justify-center rounded-full bg-secondary text-xs font-bold text-primary">
                  {i + 1}
                </span>
                <p className="mt-2 text-sm font-semibold">{s}</p>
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
