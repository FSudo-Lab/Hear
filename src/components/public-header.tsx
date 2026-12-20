import { Link } from "@tanstack/react-router";
import { HearLogo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PublicHeaderRow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex h-16 w-full max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6 md:h-20 lg:px-10 xl:px-16",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PublicHeaderLogo() {
  return (
    <Link
      to="/"
      aria-label="Hear home"
      className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <HearLogo className="h-8 lg:h-10" />
    </Link>
  );
}

export function PublicAccountLinks() {
  return (
    <>
      <Button
        asChild
        variant="ghost"
        className="hidden h-10 rounded-full px-4 font-semibold sm:inline-flex xl:px-6"
      >
        <Link to="/signup">Create account</Link>
      </Button>
      <Button asChild className="h-10 rounded-full px-5 font-semibold sm:px-6">
        <Link to="/signin">Sign in</Link>
      </Button>
    </>
  );
}

export function PublicHeader({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <header className="border-b border-border bg-card/90 backdrop-blur">
      <PublicHeaderRow>
        <PublicHeaderLogo />
        {!signedIn && (
          <nav aria-label="Account" className="flex items-center gap-2 sm:gap-3">
            <PublicAccountLinks />
          </nav>
        )}
      </PublicHeaderRow>
    </header>
  );
}

/** Narrow centered column used by sign-in, sign-up and password pages. */
export function PublicShell({
  children,
  wide = false,
  signedIn = false,
}: {
  children: React.ReactNode;
  wide?: boolean;
  signedIn?: boolean;
}) {
  return (
    <div data-public-shell="" className="min-h-screen bg-background">
      <PublicHeader signedIn={signedIn} />
      <main
        className={`mx-auto w-full px-4 pb-16 pt-8 sm:px-6 md:pt-14 ${wide ? "max-w-2xl" : "max-w-[460px]"}`}
      >
        {children}
      </main>
    </div>
  );
}
