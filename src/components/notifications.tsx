import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, Bell, BellOff, CheckCheck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ALERT_REFRESH_MS, getApi, useHear } from "@/lib/hear";
import { fmtDateTime, timeAgo } from "@/lib/format";
import type { AppNotification } from "@/lib/types";

const CODE = /HEAR-\d{2}-[A-Z0-9]+/;

/** Groups notifications by case, keeping the newest group first. */
function groupByCase(list: AppNotification[]) {
  const groups = new Map<
    string,
    { label: string; caseId: string | null; items: AppNotification[] }
  >();
  for (const n of list) {
    const k = n.caseId ?? "general";
    const code = (n.body.match(CODE) ?? n.title.match(CODE))?.[0];
    if (!groups.has(k))
      groups.set(k, {
        label: n.caseId ? (code ?? "Case") : "General",
        caseId: n.caseId,
        items: [],
      });
    groups.get(k)!.items.push(n);
  }
  return [...groups.values()];
}

/**
 * Bell with an unread count. The list has Unread / All tabs, is grouped by case,
 * and each case group links straight to the case.
 */
export function NotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const { data = [] } = useHear(
    ["notifications"],
    (api) => api.listNotifications(),
    true,
    ALERT_REFRESH_MS,
  );
  const unread = data.filter((n) => !n.read).length;
  const shown = (tab === "unread" ? data.filter((n) => !n.read) : data).slice(0, 40);
  const groups = groupByCase(shown);

  const markRead = async (id?: string) => {
    await getApi().markNotificationsRead(id);
    await qc.invalidateQueries();
  };
  const openItem = async (n: AppNotification) => {
    setOpen(false);
    if (!n.read) await markRead(n.id);
    if (n.caseId) await navigate({ to: "/cases/$caseId", params: { caseId: n.caseId } });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          className="relative flex size-11 items-center justify-center rounded-lg text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-10"
        >
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute right-1 top-1 flex min-w-[18px] items-center justify-center rounded-full border-2 border-background bg-destructive px-1 text-[10px] font-bold leading-[14px] text-destructive-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(92vw,380px)] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="font-bold">Notifications</p>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => void markRead()}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <CheckCheck className="size-3.5" />
              Mark all read
            </button>
          )}
        </div>
        <div
          role="tablist"
          aria-label="Show"
          className="grid grid-cols-2 gap-1 border-b border-border p-1.5"
        >
          {(["unread", "all"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "rounded-lg py-1.5 text-xs font-semibold transition",
                tab === t
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-secondary",
              )}
            >
              {t === "unread" ? `Unread${unread ? ` (${unread})` : ""}` : "All"}
            </button>
          ))}
        </div>
        {groups.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-10 text-center">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-info-soft text-primary">
              <BellOff className="size-5" />
            </span>
            <p className="mt-2 text-sm font-semibold">You are all caught up</p>
            <p className="text-xs text-muted-foreground">
              {tab === "unread" ? "No unread notifications." : "No notifications yet."}
            </p>
          </div>
        ) : (
          <div className="max-h-[60vh] overflow-y-auto pb-1 no-scrollbar">
            {groups.map((g) => (
              <section key={g.caseId ?? "general"} aria-label={g.label}>
                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-popover/95 px-4 pb-1 pt-3 backdrop-blur">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-primary">
                    {g.label}
                  </span>
                  {g.caseId && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        void navigate({ to: "/cases/$caseId", params: { caseId: g.caseId! } });
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                    >
                      View case
                      <ArrowRight className="size-3" />
                    </button>
                  )}
                </div>
                <ul>
                  {g.items.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => void openItem(n)}
                        className={cn(
                          "flex w-full gap-3 px-4 py-2.5 text-left transition-colors hover:bg-secondary",
                          !n.read && "bg-secondary/50",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "mt-1.5 size-2 shrink-0 rounded-full",
                            n.read ? "bg-transparent" : "bg-brand",
                          )}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn("block text-sm", n.read ? "font-medium" : "font-bold")}
                          >
                            {n.title}
                            {!n.read && <span className="sr-only"> (unread)</span>}
                          </span>
                          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                            {n.body}
                          </span>
                          <span
                            className="mt-1 block text-[11px] text-muted-foreground"
                            title={fmtDateTime(n.createdAt)}
                          >
                            {timeAgo(n.createdAt)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
