"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Radar,
  FolderKanban,
  Mail,
  Clock,
  Sparkles,
  MoreHorizontal,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, isNavActive } from "@/lib/constants/nav-items";
import { canAccessPath } from "@/lib/auth/role-access";
import { PenneyBot } from "@/components/robot/penney-bot";
import { useKeyboardOpen } from "@/hooks/use-keyboard-inset";

export function MobileBottomNav({
  role,
  email,
  robot = false,
}: {
  /** Has the new assistant: its robot is on the middle button. */
  robot?: boolean;
  role?: string | null;
  email?: string | null;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  // Give the page the full available height while typing.
  const keyboardOpen = useKeyboardOpen();

  const isActive = (url: string) => {
    if (url === "/command-center") return pathname === "/command-center";
    return pathname.startsWith(url);
  };

  return (
    <>
      {/* More menu overlay */}
      {moreOpen && (
        <div className="fixed inset-0 z-40 md:hidden" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            id="mobile-more-navigation"
            className="absolute bottom-24 left-3 right-3 bg-card/95 backdrop-blur-xl border border-border/50 rounded-2xl p-2 shadow-2xl max-h-[60vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {NAV_GROUPS.map((g) => ({
              ...g,
              items: g.items.filter((item) =>
                canAccessPath({ role, email }, item.url),
              ),
            }))
              .filter((g) => g.items.length > 0)
              .map((group, gi) => (
              <div key={gi}>
                {group.label && (
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground/60 font-semibold px-3 pt-3 pb-1">
                    {group.label}
                  </p>
                )}
                {group.items.map((item) => {
                  const active = item.url === "/command-center" ? isActive(item.url) : isNavActive(pathname, item.url);
                  return (
                    <Link
                      key={item.url}
                      href={item.url}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors",
                        active
                          ? "bg-amber-500/15 text-amber-500"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                      )}
                    >
                      <item.icon className="h-5 w-5" />
                      <span className="text-[15px] font-medium">{item.title}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom nav bar */}
      <nav
        aria-label="Main navigation"
        className={cn(
          "relative z-30 shrink-0 bg-background pb-[max(1rem,env(safe-area-inset-bottom,1rem))] md:hidden",
          keyboardOpen && "hidden"
        )}
      >
        <div className="grid grid-cols-5 items-center px-6 h-16">
          {/* 1 - Home */}
          <NavTab title="Home" url="/command-center" icon={Radar} active={isActive("/command-center")} />

          {/* 2 - Projects */}
          <NavTab title="Projects" url="/projects" icon={FolderKanban} active={isActive("/projects")} />

          {/* 3 - Center FAB */}
          <div className="flex items-center justify-center">
            <button
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent("open-ai-chat")
                );
              }}
              aria-label="Open AI assistant"
              className={cn("flex h-14 w-14 -mt-5 items-center justify-center rounded-full text-white shadow-lg active:scale-90 transition-transform", robot ? "bg-[#434343] ring-2 ring-[#FF6200]" : "bg-gradient-to-br from-amber-500 to-amber-700 shadow-amber-600/40")}
            >
              {robot ? <PenneyBot className="h-full w-full" /> : <Sparkles className="h-6 w-6" />}
            </button>
          </div>

          {/* 4 - Email */}
          {role === "project_manager" ? (
            <NavTab title="My time" url="/command-center/my-time" icon={Clock} active={isActive("/command-center/my-time")} />
          ) : (
            <NavTab title="Email" url="/command-center/emails" icon={Mail} active={isActive("/command-center/emails")} />
          )}

          {/* 5 - More */}
          <button
            onClick={() => setMoreOpen(!moreOpen)}
            aria-expanded={moreOpen}
            aria-controls="mobile-more-navigation"
            aria-label="More navigation"
            className="flex flex-col items-center gap-1"
          >
            <MoreHorizontal className={cn(
              "h-6 w-6 transition-colors",
              moreOpen ? "text-amber-500" : "text-muted-foreground/50"
            )} />
            <span className={cn(
              "text-[11px] transition-colors",
              moreOpen ? "text-amber-500" : "text-muted-foreground/50"
            )}>
              More
            </span>
          </button>
        </div>
      </nav>

    </>
  );
}

function NavTab({
  title,
  url,
  icon: Icon,
  active,
}: {
  title: string;
  url: string;
  icon: LucideIcon;
  active: boolean;
}) {
  return (
    <Link href={url} className="flex flex-col items-center gap-1 py-0.5">
      <Icon
        className={cn(
          "h-6 w-6 transition-colors",
          active ? "text-amber-500" : "text-muted-foreground/50"
        )}
      />
      <span
        className={cn(
          "text-[11px] transition-colors",
          active ? "text-amber-500 font-semibold" : "text-muted-foreground/50"
        )}
      >
        {title}
      </span>
    </Link>
  );
}
