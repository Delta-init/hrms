"use client";
import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  ChevronDown,
  ListTodo,
  CalendarDays,
  Sparkles,
  LayoutDashboard,
  FileSignature,
  Users,
  Shield,
  UserRound,
  Building2,
  Network,
  CalendarCheck,
  CalendarClock,
  MonitorSmartphone,
  Wallet,
  WalletCards,
  Clock,
  ClipboardCheck,
  LogOut,
  Landmark,
  Banknote,
  TrendingUp,
  Receipt,
  Boxes,
  ClipboardList,
  FileText,
  Megaphone,
  AlarmClock,
  ListChecks,
  LifeBuoy,
  FileBarChart,
  Target,
  GitBranch,
  Settings,
  X,
  FolderOpen,
  Briefcase,
  Coins,
  ShieldCheck, GraduationCap, DatabaseBackup, ClipboardPen, Sprout, UserPlus,
  Gem, Trophy, BadgeCheck, PiggyBank, SlidersHorizontal, HeartHandshake, Gift, Medal, Scale, ScrollText, Plug,
} from "lucide-react";
import { OrgSwitcher } from "@/components/layout/OrgSwitcher";
import { cn } from "@/lib/utils";
import { Logo as BrandLogo, LogoMark } from "@/components/shared/Logo";
import { useUiStore } from "@/lib/store/uiStore";
import { useAuth } from "@/hooks/useAuth";
import { useMyProfile } from "@/hooks/useOnboarding";
import type { HrmsModule, PermissionAction } from "@/types";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TooltipProvider,
} from "@/components/ui/tooltip";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { usePendingLeaveCount } from "@/hooks/useLeaves";
import { useMyInterviews } from "@/hooks/useInterviews";
import { useAdSpendAccess } from "@/hooks/useAdSpend";
import { useMyFirstDays, useTeamFirstDays } from "@/hooks/useFirstDays";
import { useVisaPendingCount } from "@/hooks/useVisa";
import { actionsFor } from "@/components/firstDays/FirstDaysSteps";
import { useApprovalSummary } from "@/hooks/useApprovalInbox";
import { useMyDepartments } from "@/hooks/useDepartments";
import { usePendingRegularizationCount } from "@/hooks/useRegularizations";
import { useDgoMe, dgoAllows, type DgoNavFlag } from "@/hooks/useDgoPoints";
import { useMyTaskSummary, useTaskSummary } from "@/hooks/useTasks";

export const navItems: {
  href: string;
  label: string;
  icon: React.ElementType;
  permModule: HrmsModule | null;
  /** Which action the module needs. Defaults to "view". */
  permAction?: PermissionAction;
  /** Reads across every organisation, so no per-tenant permission can grant it. */
  superAdminOnly?: boolean;
  /** Drawn only when the server says this person has approvals to review. */
  approvalsOnly?: boolean;
  /** Drawn only for someone on at least one interview panel. */
  panelOnly?: boolean;
  /** Drawn only for a new joiner with a first-days guide. */
  joinerOnly?: boolean;
  /** Drawn only for a head or HR with new joiners to look after. */
  newJoinersOnly?: boolean;
  /** Also drawn for someone who heads a department, even without the permission. */
  orHeadsADepartment?: boolean;
  /** Also drawn when the server says so — Ad spend for the HR department (2026-11-27). */
  orAdSpendAccess?: boolean;
  /**
   * For such a head, link to their own department's page instead of `href` —
   * the Departments list is company-wide and would refuse them. Pages that
   * scope themselves to the head (Hiring) keep their own address.
   */
  headLandsOnOwnDepartment?: boolean;
  /**
   * A DGO Points page. Drawn on the server's word (`/dgo-points/me`), because
   * whether points are open to employees, and who heads a department, are
   * things only the server knows.
   */
  dgo?: DgoNavFlag;
  /** A small heading drawn above this entry when the labels show. */
  section?: string;
  /**
   * Not drawn in the menu: a page reached from another page's tab. It still
   * names the page in the header and turns up in search, and `lightsUp` says
   * which drawn entry is highlighted while it is open.
   */
  hidden?: boolean;
  lightsUp?: string;
}[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permModule: "dashboard" },
  { href: "/first-days", label: "My First 15 Days", icon: Sprout, permModule: null, joinerOnly: true },
  // Not gated on a permission or on Super Admin: who may see this is decided by
  // the server, which is the only side that knows whether somebody heads a
  // department. `canAccess` on the summary carries the answer back.
  { href: "/approvals", label: "Approvals", icon: ShieldCheck, permModule: null, approvalsOnly: true },
  { href: "/employees", label: "Employees", icon: UserRound, permModule: "employees" },
  { href: "/departments", label: "Departments", icon: Building2, permModule: "departments", orHeadsADepartment: true, headLandsOnOwnDepartment: true },
  // Everybody, because everybody is in it. The chart is names, titles,
  // departments and reporting lines — nothing an employee could not read off a
  // door — and hiding who reports to whom from the people doing the reporting
  // made it an admin tool. Editing still needs employees.edit, and the profile
  // behind a card stays behind employees.view.
  { href: "/org-chart", label: "Org Chart", icon: Network, permModule: null },
  { href: "/attendance", label: "Attendance", icon: CalendarCheck, permModule: "attendance" },
  { href: "/leave", label: "Leave", icon: CalendarClock, permModule: "leave" },
  { href: "/regularization", label: "Regularization", icon: ClipboardCheck, permModule: null },
  // Everyone has their own tasks; HR's views are tabs on the same page (2026-11-25).
  { href: "/tasks", label: "Tasks", icon: ListTodo, permModule: null },
  // Always reachable: the Payroll page shows admins the full "Payslips" tab
  // (gated by the payroll permission) and every employee their own "My Payslips".
  { href: "/payroll", label: "Payroll", icon: Wallet, permModule: null },
  // Everyone's own: salary a day at a time, deductions with their reasons, commission and what finance paid.
  { href: "/wallet", label: "My Wallet", icon: WalletCards, permModule: null },
  // DGO Points: earned for verified work and recognition, redeemed for rewards.
  // Named "My Points" so nobody confuses it with the salary wallet above.
  { href: "/dgo-points", label: "Points Overview", icon: Gem, permModule: null, dgo: "use", section: "DGO Points" },
  { href: "/dgo-points/wallet", label: "My Points", icon: Coins, permModule: null, dgo: "use" },
  { href: "/dgo-points/earn", label: "Earn Points", icon: Trophy, permModule: null, dgo: "use" },
  { href: "/dgo-points/nominations", label: "Nominate", icon: HeartHandshake, permModule: null, dgo: "nominate" },
  { href: "/dgo-points/rewards", label: "Rewards", icon: Gift, permModule: null, dgo: "use" },
  { href: "/dgo-points/leaderboard", label: "Leaderboard", icon: Medal, permModule: null, dgo: "use" },
  // A tab of the Leaderboard page, so it lights that entry up rather than drawing its own.
  { href: "/dgo-points/achievers", label: "Monthly Achievers", icon: Medal, permModule: null, dgo: "use", hidden: true, lightsUp: "/dgo-points/leaderboard" },
  { href: "/dgo-points/approvals", label: "Points Approvals", icon: BadgeCheck, permModule: null, dgo: "approvals" },
  { href: "/dgo-points/budgets", label: "Points Budgets", icon: PiggyBank, permModule: null, dgo: "budgets" },
  // Month by month, reconciliation against the wallets, and hand adjustments (finance, management, audit).
  { href: "/dgo-points/reports", label: "Points Reports", icon: Scale, permModule: null, dgo: "reports" },
  { href: "/dgo-points/audit", label: "Points Audit", icon: ScrollText, permModule: null, dgo: "audit" },
  { href: "/dgo-points/integrations", label: "Points Integrations", icon: Plug, permModule: null, dgo: "integrations" },
  { href: "/dgo-points/settings", label: "Points Rules", icon: SlidersHorizontal, permModule: null, dgo: "settings" },
  { href: "/work-schedules", label: "Work Schedules", icon: Clock, permModule: "workSchedules" },
  /**
   * Registering a tablet, rotating its pairing token, deactivating it — all
   * `edit` work, and there is nothing on the page worth reaching without it.
   *
   * `attendance` alone was wrong in the other direction: every employee holds
   * `attendance.view` so they can see their own hours, so a hundred people were
   * shown an administrator's device page. `users` before that was wrong too —
   * it hid the page from the person who manages the kiosks.
   */
  { href: "/kiosks", label: "Check-in Kiosks", icon: MonitorSmartphone, permModule: "attendance", permAction: "edit" },
  { href: "/kiosk", label: "Kiosk", icon: MonitorSmartphone, permModule: "kiosk" },
  // Heads see their own departments' requisitions and raise new ones; the
  // page and the server scope everything else away.
  { href: "/hiring", label: "Hiring", icon: Briefcase, permModule: "hiring", orHeadsADepartment: true },
  { href: "/hiring/ad-spend", label: "Ad Spend", icon: Coins, permModule: "adSpend", orAdSpendAccess: true },
  { href: "/my-interviews", label: "My Interviews", icon: ClipboardPen, permModule: null, panelOnly: true },
  { href: "/first-days/team", label: "New Joiners", icon: UserPlus, permModule: null, newJoinersOnly: true },
  { href: "/documents", label: "Documents", icon: FolderOpen, permModule: "employees" },
  { href: "/agreements", label: "Signed Agreements", icon: FileSignature, permModule: "employees" },
  { href: "/resignations", label: "Resignations", icon: LogOut, permModule: "resignations" },
  { href: "/loans", label: "Loans", icon: Banknote, permModule: "loans" },
  { href: "/salary-increments", label: "Salary Increments", icon: TrendingUp, permModule: "salaryIncrements" },
  // Self-service "My Claims" for everyone; the review/all tabs are gated inside the page.
  { href: "/reimbursements", label: "Reimbursements", icon: Receipt, permModule: null },
  { href: "/assets", label: "Assets", icon: Boxes, permModule: "assets" },
  // Monthly security audits of computers (2026-12-12).
  { href: "/security-audits", label: "Security Audits", icon: ShieldCheck, permModule: "securityAudits" },
  { href: "/onboarding-tasks", label: "Onboarding Tasks", icon: ClipboardList, permModule: "onboardingTasks" },
  { href: "/letters", label: "Letters", icon: FileText, permModule: "letters" },
  { href: "/announcements", label: "Announcements", icon: Megaphone, permModule: "announcements" },
  { href: "/reminders", label: "Reminders", icon: AlarmClock, permModule: "reminders" },
  { href: "/meetings", label: "Meeting Rooms", icon: CalendarDays, permModule: "meetings" },
  { href: "/office-keeping", label: "Office Keeping", icon: Sparkles, permModule: "officeKeeping" },
  // Always reachable: everyone can see/respond to Open Surveys; the Manage tab is gated inside the page.
  { href: "/surveys", label: "Surveys", icon: ListChecks, permModule: null },
  // Always reachable: everyone can raise/track their own tickets; the Manage tab is gated inside the page.
  // Ungated: taking a place on a staff program is self-service, so everybody
  // needs the link. The manage half of the page is gated inside it.
  { href: "/programs", label: "Programs", icon: GraduationCap, permModule: null },
  { href: "/helpdesk", label: "Helpdesk", icon: LifeBuoy, permModule: null },
  { href: "/reports", label: "Reports", icon: FileBarChart, permModule: "reports" },
  // Always reachable: everyone can view/manage their own appraisal; the Manage tab is gated inside the page.
  { href: "/performance", label: "Performance", icon: Target, permModule: null },
  { href: "/organizations", label: "Organizations", icon: Landmark, permModule: "organizations" },
  { href: "/users", label: "Users", icon: Users, permModule: "users" },
  { href: "/roles", label: "Roles & Permissions", icon: Shield, permModule: "roles" },
  { href: "/approval-workflows", label: "Approval Workflows", icon: GitBranch, permModule: "approvalWorkflows" },
  // Emails sent, changes made, "View as" (2026-12-10).
  { href: "/logs", label: "Logs", icon: ScrollText, permModule: "logs" },
  // Super Admin only, like Approvals — an archive is every collection at once.
  { href: "/backups", label: "Backups", icon: DatabaseBackup, permModule: null, superAdminOnly: true },
  { href: "/settings", label: "Settings", icon: Settings, permModule: null },
];

function NavLinks({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { hasPermission, user, isKioskOnly } = useAuth();
  // Only asked for by somebody who could act on it. A queue length shown to
  // whoever cannot open the queue is decoration — and Regularization is one of
  // the ungated menu items, so every employee sees the link and must not see
  // everybody else's backlog hanging off it.
  const { data: pendingLeave = 0 } = usePendingLeaveCount(!isKioskOnly && hasPermission("leave", "view"));
  const { data: pendingReg = 0 } = usePendingRegularizationCount(!isKioskOnly && hasPermission("regularization", "view"));
  // Asked of everybody, because a department head holds no permission that
  // would distinguish them here — the server answers with `canAccess` rather
  // than refusing, so this costs an ordinary cached request and no error.
  const { data: approvals } = useApprovalSummary(!isKioskOnly);
  // Same shape as the approvals summary above: asked of everybody so the
  // sidebar can tell a head from an ordinary employee without needing the
  // `departments` permission to ask the question. Empty for almost everyone.
  const { data: myDepartments = [] } = useMyDepartments();
  // Interviewers are mostly not hiring staff, so this is asked of everybody
  // too. Empty for almost everyone, and the link stays hidden.
  const { data: myInterviews = [] } = useMyInterviews(!isKioskOnly);
  // Same again: a joiner's guide, and the joiners a head or HR looks after.
  const { data: myFirstDays } = useMyFirstDays(!isKioskOnly);
  const { data: newJoiners = [] } = useTeamFirstDays(!isKioskOnly);
  // Visas employees sent in, waiting on whoever may approve them.
  const { data: visaPending = 0 } = useVisaPendingCount(!isKioskOnly && hasPermission("employees", "edit"));
  // Asked of everybody: whether DGO Points is open, and what this person may do there.
  const { data: dgoMe } = useDgoMe(!isKioskOnly);
  // Tasks: what needs this person's attention, plus what waits on their approval.
  const { data: myTasks } = useMyTaskSummary(!isKioskOnly);
  const { data: teamTasks } = useTaskSummary(!isKioskOnly && hasPermission("tasks", "approve") && hasPermission("tasks", "view"));
  /** What waits behind each link, for the badge. Absent means no badge. */
  // The approvals summary already counts every queue that waits on this
  // person, by module — so each section's link carries its own share of it.
  const mod = (m: string) => approvals?.byModule?.find((x) => x.module === m)?.count ?? 0;
  const waiting: Record<string, number> = {
    "/leave": pendingLeave,
    "/regularization": pendingReg,
    "/approvals": approvals?.total ?? 0,
    "/first-days": myFirstDays ? actionsFor(myFirstDays) : 0,
    "/first-days/team": newJoiners.reduce((n, v) => n + actionsFor(v), 0),
    // Sheets not yet submitted for interviews that have happened or are today.
    "/my-interviews": myInterviews.filter((iv) =>
      iv.sheet?.status !== "submitted" && iv.status !== "no_show" && new Date(iv.scheduledAt).getTime() < Date.now() + 86_400_000).length,
    "/hiring": mod("hiring") + mod("offer"),
    "/reimbursements": mod("reimbursement"),
    "/resignations": mod("resignation"),
    "/confirmations": mod("confirmation"),
    // Procurement lives under Assets: new requests waiting for HR.
    "/assets": mod("procurement"),
    "/documents": visaPending,
    "/tasks": (myTasks?.attention ?? 0) + (teamTasks?.waiting ?? 0),
  };
  const isSuperAdmin = !!user?.role?.isSystemRole && user.role.roleName === "Super Admin";
  const { data: adSpendAccess } = useAdSpendAccess();
  const activeNav = navItems
    .filter((n) => pathname === n.href || pathname.startsWith(n.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];
  // A hidden page (a tab of another) lights up the entry it belongs to.
  const activeHref = activeNav?.lightsUp ?? activeNav?.href;

  /**
   * The DGO Points links fold under their heading (2026-11-25 — "collapse option, the DGO points collapse and
   * uncollapse"). Remembered in this browser; folded by default (2026-11-25 — "default collapse"), and opened on
   * arriving at one of its pages, so the highlighted link is never hidden.
   */
  const DGO_FOLDED = "hrms_nav_dgo_folded";
  const [dgoFolded, setDgoFolded] = React.useState(true);
  React.useEffect(() => {
    // Folded unless this browser was last left with it open.
    try { setDgoFolded(localStorage.getItem(DGO_FOLDED) !== "0"); } catch { /* storage off */ }
  }, []);
  const onDgoPage = !!activeNav?.dgo;
  // Arriving on a Points page opens the group for this visit (not remembered), so its link is visible;
  // the heading can still fold it again from there.
  React.useEffect(() => { if (onDgoPage) setDgoFolded(false); }, [onDgoPage]);
  const dgoOpen = !dgoFolded;
  const toggleDgo = () => {
    const next = !dgoOpen;
    setDgoFolded(!next);
    try { localStorage.setItem(DGO_FOLDED, next ? "0" : "1"); } catch { /* storage off */ }
  };

  return (
    <nav className="flex-1 overflow-y-auto px-2 py-4 space-y-1">
      {navItems.map(({ href, label, icon: Icon, permModule, permAction, superAdminOnly, approvalsOnly, panelOnly, joinerOnly, newJoinersOnly, orHeadsADepartment, orAdSpendAccess, headLandsOnOwnDepartment, dgo, section, hidden }) => {
        if (hidden) return null;
        // The longest link that matches wins, so /hiring/ad-spend lights up
        // Ad Spend and not Hiring as well.
        const isActive = activeHref === href;
        const hasBasePermission = permModule !== null && hasPermission(permModule, permAction ?? "view");
        // A third of the menu is deliberately ungated — everyone can raise a
        // ticket or see their own payslip. That is right for a person and wrong
        // for a tablet by the door, which is nobody: it gets the kiosk alone.
        const allowed = isKioskOnly
          ? href === "/kiosk"
          : dgo
            ? dgoAllows(dgo, dgoMe)
          : superAdminOnly
            ? isSuperAdmin
            : approvalsOnly
              ? !!approvals?.canAccess
              : panelOnly
                ? myInterviews.length > 0
              : joinerOnly
                ? !!myFirstDays && (myFirstDays.redActive || !myFirstDays.complete)
              : newJoinersOnly
                ? newJoiners.length > 0
              : orHeadsADepartment
                ? hasBasePermission || myDepartments.length > 0
              : orAdSpendAccess
                ? hasBasePermission || !!adSpendAccess?.view
                : permModule === null ? true : hasBasePermission;
        if (!allowed) return null;

        // A head with no company-wide list access is sent straight to the one
        // department that is theirs, rather than to a list the server would
        // refuse them. Only meaningful while there is exactly one — a head of
        // several with no list access has no page here that could show them a
        // choice, so they land on the first and the rest stay reachable only
        // to whoever holds the real permission.
        const resolvedHref =
          headLandsOnOwnDepartment && !hasBasePermission && myDepartments.length > 0
            ? `${href}/${myDepartments[0]._id}`
            : href;

        const linkEl = (
          <Link
            href={resolvedHref}
            onClick={() => onNavigate?.()}
            className={cn(
              "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150",
              isActive
                ? "text-sidebar-primary-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
            )}
          >
            {isActive && (
              <motion.div
                layoutId="nav-active-pill"
                className="absolute inset-0 rounded-lg bg-sidebar-primary shadow-sm"
                transition={{ type: "spring", stiffness: 500, damping: 40, mass: 0.8 }}
              />
            )}
            <span className="relative z-10 shrink-0">
              <Icon className="h-5 w-5" />
              {/* On the icon when the labels are hidden, so a collapsed rail
                  still says there is something waiting. */}
              {collapsed && (waiting[href] ?? 0) > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                  {waiting[href]! > 99 ? "99+" : waiting[href]}
                </span>
              )}
            </span>
            <AnimatePresence>
              {!collapsed && (
                <motion.span
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.15 }}
                  className="relative z-10 flex-1 whitespace-nowrap overflow-hidden"
                >
                  {label}
                </motion.span>
              )}
            </AnimatePresence>
            {/* Beside the label when there is room. Amber rather than red: a
                queue is work waiting, not something going wrong. */}
            {!collapsed && (waiting[href] ?? 0) > 0 && (
              <span className={cn(
                "relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold",
                isActive ? "bg-white/25 text-white" : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
              )}>
                {waiting[href]! > 99 ? "99+" : waiting[href]}
              </span>
            )}
          </Link>
        );

        const tip = (
          <Tooltip key={href}>
            <TooltipTrigger asChild>{linkEl}</TooltipTrigger>
            {collapsed && <TooltipContent side="right">{label}</TooltipContent>}
          </Tooltip>
        );
        // The icon rail has no heading to click, so it always shows every link.
        const foldedAway = !collapsed && !!dgo && !dgoOpen;
        if (!section || collapsed) return foldedAway ? null : tip;
        return (
          <React.Fragment key={href}>
            <button
              type="button"
              onClick={toggleDgo}
              aria-expanded={dgoOpen}
              title={dgoOpen ? `Hide ${section}` : `Show ${section}`}
              className="flex w-full items-center justify-between rounded-md px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
            >
              {section}
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", !dgoOpen && "-rotate-90")} />
            </button>
            {!foldedAway && tip}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

function Logo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <div className="flex h-16 items-center gap-3 border-b border-sidebar-border/10 px-4 shrink-0">
      {collapsed ? (
        <LogoMark className="h-7 shrink-0" />
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.15 }}
            className="overflow-hidden"
          >
            {/* The lockup carries the name, so no wordmark text beside it. */}
            <BrandLogo className="h-6" />
            <p className="mt-0.5 whitespace-nowrap text-[10px] uppercase tracking-wider text-muted-foreground">Human Resources</p>
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}

function UserProfileSection({ collapsed = false }: { collapsed?: boolean }) {
  const { user } = useAuth();
  const { data: profile } = useMyProfile();
  const photo = profile?.photoUrl || "";
  const name = user?.name ?? "User";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  const initials = parts.map((p) => p[0]).join("").toUpperCase() || "U";
  const roleName = user?.role?.roleName ?? "User";

  return (
    <div className="border-t border-sidebar-border p-3 shrink-0">
      {collapsed ? (
        <div className="flex justify-center py-1">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt={name} className="h-9 w-9 rounded-full object-cover shadow-sm" />
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold shadow-sm">
              {initials}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-sidebar-border bg-sidebar-accent/40 p-3">
          <div className="flex items-center gap-3">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo} alt={name} className="h-10 w-10 shrink-0 rounded-full object-cover shadow-sm" />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-sm font-bold shadow-sm">
                {initials}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight text-sidebar-foreground">{name}</p>
              <p className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground">{roleName}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DesktopSidebar() {
  const { sidebarCollapsed } = useUiStore();
  return (
    <TooltipProvider delayDuration={0}>
      <motion.aside
        animate={{ width: sidebarCollapsed ? 72 : 260 }}
        transition={{ duration: 0.25, ease: "easeInOut" }}
        className="relative hidden h-full flex-col overflow-hidden rounded-r-3xl bg-sidebar shadow-[2px_0_30px_rgba(0,0,0,0.12)] dark:shadow-[4px_0_32px_rgba(0,0,0,0.45)] md:flex"
      >
        <Logo collapsed={sidebarCollapsed} />
        {!sidebarCollapsed && (
          <div className="pt-3">
            <OrgSwitcher />
          </div>
        )}
        <NavLinks collapsed={sidebarCollapsed} />
        <UserProfileSection collapsed={sidebarCollapsed} />
      </motion.aside>
    </TooltipProvider>
  );
}

function MobileDrawer() {
  const { mobileDrawerOpen, setMobileDrawerOpen } = useUiStore();
  return (
    <Drawer direction="left" open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
      <DrawerContent
        hideHandle
        className="inset-x-auto inset-y-0 left-0 right-auto mt-0 flex h-full w-72 flex-col rounded-none rounded-r-xl border-l-0 border-r border-sidebar-border bg-sidebar"
      >
        <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-4 shrink-0">
          <div className="flex items-center gap-3">
            <div>
              <BrandLogo className="h-6" />
              <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">Human Resources</p>
            </div>
          </div>
          <button
            onClick={() => setMobileDrawerOpen(false)}
            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="pt-3">
          <OrgSwitcher />
        </div>
        <TooltipProvider delayDuration={0}>
          <NavLinks onNavigate={() => setMobileDrawerOpen(false)} />
        </TooltipProvider>
        <UserProfileSection />
      </DrawerContent>
    </Drawer>
  );
}

export function Sidebar() {
  return (
    <>
      <DesktopSidebar />
      <MobileDrawer />
    </>
  );
}
