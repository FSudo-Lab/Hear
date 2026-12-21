import {
  Root as NavigationMenu,
  Viewport as NavigationMenuViewport,
} from "@radix-ui/react-navigation-menu";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Menu } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PublicAccountLinks, PublicHeaderLogo, PublicHeaderRow } from "@/components/public-header";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import {
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/components/ui/navigation-menu";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type SectionHash = "how-it-works" | "due-process";

type MenuItem = {
  title: string;
  description: string;
  to?: "/terms" | "/forgot-password";
};

type MenuPanel = {
  label: string;
  title: string;
  items: MenuItem[];
  action?: {
    description: string;
    label: string;
    to: "/" | "/signin";
    hash?: SectionHash;
  };
};

const menus: MenuPanel[] = [
  {
    label: "Why Hear?",
    title: "Why Hear?",
    items: [
      {
        title: "Confidential reporting",
        description:
          "Raise sensitive workplace concerns with the people responsible for handling your case.",
      },
      {
        title: "A clear process",
        description: "See the steps your case follows from filing through review and resolution.",
      },
      {
        title: "Case updates",
        description: "Sign in to see your case status and check what happens next.",
      },
      {
        title: "Supporting evidence",
        description: "Add photos, videos or documents to give reviewers the context they need.",
      },
      {
        title: "Case conversations",
        description: "Discuss questions and follow-up directly in the case workspace.",
      },
      {
        title: "Documented decisions",
        description: "Keep notices and decisions together in the case record.",
      },
    ],
    action: {
      description: "Have a workplace concern to raise?",
      label: "Sign in to report",
      to: "/signin",
    },
  },
  {
    label: "How it works",
    title: "How Hear works",
    items: [
      {
        title: "File a report",
        description: "Describe what happened, who was involved and when it took place.",
      },
      {
        title: "Follow your case",
        description: "Find the case and its updates under My cases after signing in.",
      },
      {
        title: "See the outcome",
        description: "Follow the review and see when a decision has been recorded.",
      },
    ],
    action: {
      description: "See the steps from report to resolution.",
      label: "View reporting steps",
      to: "/",
      hash: "how-it-works",
    },
  },
  {
    label: "Due process",
    title: "Due process",
    items: [
      {
        title: "Review and investigation",
        description:
          "Eligible approvers review the report before the case moves through investigation.",
      },
      {
        title: "Notice to Explain",
        description:
          "The notice sets out the concern and gives the employee an opportunity to respond in writing.",
      },
      {
        title: "Notice of Decision",
        description: "The decision and its outcome are documented in the case.",
      },
    ],
    action: {
      description: "See where each step fits in the case.",
      label: "View the case timeline",
      to: "/",
      hash: "due-process",
    },
  },
  {
    label: "Resources",
    title: "Resources",
    items: [
      {
        title: "Terms and Conditions",
        description: "Read the terms that apply when you use Hear.",
        to: "/terms",
      },
      {
        title: "Reset password",
        description: "Recover access to your Hear account if you forgot your password.",
        to: "/forgot-password",
      },
    ],
  },
];

function PanelLink({ mobile, children }: { mobile: boolean; children: React.ReactElement }) {
  return mobile ? (
    <SheetClose asChild>{children}</SheetClose>
  ) : (
    <NavigationMenuLink asChild>{children}</NavigationMenuLink>
  );
}

function MenuPanelContent({
  panel,
  onSectionSelect,
}: {
  panel: MenuPanel;
  onSectionSelect?: (hash: SectionHash) => void;
}) {
  const mobile = Boolean(onSectionSelect);
  const { title, items, action } = panel;

  return (
    <div className={mobile ? "" : "px-8 py-8 xl:px-10 xl:py-9"}>
      {!mobile && <h2 className="mb-5 text-2xl font-extrabold text-foreground">{title}</h2>}
      <ul className={mobile ? "grid gap-4" : "grid grid-cols-3 gap-x-8 gap-y-2"}>
        {items.map(({ title, description, to }) => {
          const text = (
            <>
              <p className="font-semibold text-foreground">{title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
            </>
          );

          return (
            <li key={title}>
              {to ? (
                <PanelLink mobile={mobile}>
                  <Link
                    to={to}
                    className="block rounded-xl px-3 py-2 text-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:p-4"
                  >
                    {text}
                  </Link>
                </PanelLink>
              ) : (
                <div className="text-sm lg:p-4">{text}</div>
              )}
            </li>
          );
        })}
      </ul>
      {action && (
        <div className="mt-6 flex flex-col items-start gap-3 rounded-xl bg-secondary p-4 lg:mt-8 lg:flex-row lg:items-center lg:justify-between lg:px-6">
          <p className="text-sm font-medium text-secondary-foreground">{action.description}</p>
          <PanelLink mobile={mobile}>
            <Button asChild className="rounded-full">
              <Link
                to={action.to}
                hash={action.hash ?? ""}
                onClick={(event) => {
                  if (
                    action.hash &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey
                  ) {
                    onSectionSelect?.(action.hash);
                  }
                }}
              >
                {action.label}
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </PanelLink>
        </div>
      )}
    </div>
  );
}

export function LandingHeader() {
  const mobileSection = useRef<SectionHash | null>(null);
  const [isHiddenOnScroll, setIsHiddenOnScroll] = useState(false);

  useEffect(() => {
    let lastScrollY = window.scrollY;
    let frame = 0;

    const handleScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        const currentScrollY = window.scrollY;
        const delta = currentScrollY - lastScrollY;

        if (currentScrollY <= 24 || delta < -4) setIsHiddenOnScroll(false);
        else if (delta > 4) setIsHiddenOnScroll(true);

        lastScrollY = currentScrollY;
        frame = 0;
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <header
      className={`landing-header relative z-20 border-b border-border bg-card${isHiddenOnScroll ? " landing-header--hidden" : ""}`}
    >
      <PublicHeaderRow className="lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <div className="flex items-center lg:gap-8 xl:gap-12">
          <PublicHeaderLogo />
          <span aria-hidden="true" className="hidden h-6 w-px bg-border lg:block" />
        </div>

        <NavigationMenu
          aria-label="Main navigation"
          className="relative hidden h-full items-center justify-center justify-self-center lg:flex"
        >
          <NavigationMenuList className="lg:gap-1 xl:gap-4">
            {menus.map((panel) => (
              <NavigationMenuItem key={panel.label}>
                <NavigationMenuTrigger
                  className="bg-transparent font-semibold data-[state=open]:text-primary"
                  onClick={(event) => event.preventDefault()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") event.preventDefault();
                  }}
                >
                  {panel.label}
                </NavigationMenuTrigger>
                <NavigationMenuContent className="max-h-[calc(100dvh-6rem)] overflow-y-auto md:w-full">
                  <MenuPanelContent panel={panel} />
                </NavigationMenuContent>
              </NavigationMenuItem>
            ))}
          </NavigationMenuList>
          <div className="absolute top-full left-1/2 w-[min(76rem,calc(100vw-4rem))] -translate-x-1/2 pt-2">
            <NavigationMenuViewport className="relative h-[var(--radix-navigation-menu-viewport-height)] overflow-hidden rounded-2xl border border-border bg-card shadow-xl" />
          </div>
        </NavigationMenu>

        <div className="flex items-center justify-end gap-2 sm:gap-3">
          <span aria-hidden="true" className="hidden h-6 w-px bg-border lg:block" />
          <PublicAccountLinks />

          <Sheet>
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-10 lg:hidden"
                aria-label="Open navigation"
              >
                <Menu aria-hidden="true" className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent
              aria-describedby={undefined}
              className="w-[min(22rem,90vw)] overflow-y-auto overscroll-contain"
              onCloseAutoFocus={(event) => {
                const hash = mobileSection.current;
                mobileSection.current = null;
                const section = hash && document.getElementById(hash);
                if (section) {
                  event.preventDefault();
                  section.focus({ preventScroll: true });
                  section.scrollIntoView();
                }
              }}
            >
              <SheetTitle>Navigation</SheetTitle>
              <nav aria-label="Main navigation" className="mt-4">
                <Accordion type="single" collapsible>
                  {menus.map((panel) => (
                    <AccordionItem key={panel.label} value={panel.label}>
                      <AccordionTrigger className="font-semibold">{panel.label}</AccordionTrigger>
                      <AccordionContent>
                        <MenuPanelContent
                          panel={panel}
                          onSectionSelect={(hash) => {
                            mobileSection.current = hash;
                          }}
                        />
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
                <SheetClose asChild>
                  <Button asChild variant="ghost" className="mt-3 h-11 justify-start sm:hidden">
                    <Link to="/signup">Create account</Link>
                  </Button>
                </SheetClose>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </PublicHeaderRow>
    </header>
  );
}
