import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { HearLogo } from "@/components/brand/logo";

export function PublicHeader() {
  return (
    <header className="border-b border-border bg-card/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 md:h-20 md:px-10">
        <Link
          to="/"
          aria-label="Hear home"
          className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HearLogo className="h-7 md:h-8" />
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          <Button asChild variant="ghost" className="px-2.5 sm:px-4">
            <Link to="/track">Track a case</Link>
          </Button>
          <Button asChild variant="ghost" className="px-2.5 sm:px-4">
            <Link to="/signin">Sign in</Link>
          </Button>
          <Button asChild className="hidden sm:inline-flex">
            <Link to="/signup">Create account</Link>
          </Button>
        </nav>
      </div>
    </header>
  );
}

/** Narrow centered column used by sign-in, sign-up, password and tracking pages. */
export function PublicShell({
  children,
  wide = false,
}: {
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="min-h-screen bg-background">
      <PublicHeader />
      <main
        className={`mx-auto w-full px-4 pb-16 pt-8 sm:px-6 md:pt-14 ${wide ? "max-w-2xl" : "max-w-[460px]"}`}
      >
        {children}
      </main>
    </div>
  );
}
