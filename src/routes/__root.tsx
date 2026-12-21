import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { errorText, HearProvider, useSession } from "../lib/hear";
import { useMaintenanceStatus } from "../lib/maintenance";
import { Toaster } from "../components/ui/sonner";
import { MaintenanceNotice } from "../components/maintenance";
import { HearMark } from "../components/brand/logo";
import { Button } from "../components/ui/button";

function NotFoundComponent() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#1D6FB8" },
      { title: "Hear — Confidential workplace reporting" },
      {
        name: "description",
        content:
          "Confidential workplace reporting with a documented due process: NTE, explanation and NOD.",
      },
      { property: "og:title", content: "Hear — Confidential workplace reporting" },
      {
        property: "og:description",
        content:
          "Confidential workplace reporting with a documented due process: NTE, explanation and NOD.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Manrope:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap",
      },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <HearProvider>
        <MaintenanceGuard>
          <Outlet />
        </MaintenanceGuard>
        <Toaster position="top-center" />
      </HearProvider>
    </QueryClientProvider>
  );
}

function MaintenanceGuard({ children }: { children: ReactNode }) {
  const { session, ready, refresh, signOut } = useSession();
  const router = useRouter();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const maintenance = useMaintenanceStatus();
  const wasEnabled = useRef(false);

  useEffect(() => {
    if (maintenance.data?.enabled) {
      wasEnabled.current = true;
      return;
    }
    if (maintenance.data?.enabled === false && wasEnabled.current && ready && !session) {
      wasEnabled.current = false;
      void refresh();
    }
  }, [maintenance.data?.enabled, ready, refresh, session]);

  if (path === "/signin") return children;
  if (!ready || maintenance.isLoading)
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <HearMark className="size-10 animate-pulse" title="Loading" />
      </div>
    );
  if (maintenance.error)
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-4">
        <section className="max-w-md rounded-2xl border border-border bg-card p-6 text-center">
          <h1 className="text-lg font-semibold">Hear could not check its status</h1>
          <p className="mt-2 text-sm text-muted-foreground">{errorText(maintenance.error)}</p>
          <Button className="mt-5" onClick={() => void maintenance.refetch()}>
            Try again
          </Button>
        </section>
      </main>
    );

  const isAdmin = session?.user.role === "admin";
  const status = maintenance.data;
  if (status?.enabled && (!isAdmin || path === "/signup"))
    return (
      <MaintenanceNotice
        status={status}
        onSignOut={
          session
            ? async () => {
                await signOut();
                await router.navigate({ to: "/signin" });
              }
            : undefined
        }
      />
    );
  return children;
}
