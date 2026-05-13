import { Link, useLocation } from "wouter";
import { Activity, Server, Users } from "lucide-react";

export function Layout({ children, title }: { children: React.ReactNode; title?: string }) {
  const [location] = useLocation();

  return (
    <div className="min-h-[100dvh] flex flex-col bg-background font-sans">
      <header className="border-b bg-card px-6 py-3 flex items-center justify-between sticky top-0 z-10 shadow-xs">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2 text-primary font-bold tracking-tight">
            <Activity className="h-5 w-5" />
            <span>LLM ROUTER</span>
          </div>
          <nav className="hidden md:flex items-center gap-1 text-sm font-medium">
            <Link
              href="/"
              className={`px-3 py-1.5 rounded-md transition-colors ${
                location === "/" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              Queue
            </Link>
            <Link
              href="/host"
              className={`px-3 py-1.5 rounded-md transition-colors ${
                location === "/host" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              Host Pool
            </Link>
            <Link
              href="/admin"
              className={`px-3 py-1.5 rounded-md transition-colors ${
                location === "/admin" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              Control Tower
            </Link>
          </nav>
        </div>
        {title && (
          <div className="text-sm font-semibold tracking-widest uppercase text-muted-foreground">
            {title}
          </div>
        )}
      </header>
      <main className="flex-1 flex flex-col">{children}</main>
    </div>
  );
}
