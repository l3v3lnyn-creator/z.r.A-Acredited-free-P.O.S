import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useActiveLocation } from "./hooks/useActiveLocation";
import { ActiveLocationProvider } from "./hooks/ActiveLocationProvider";
import { useBusinessMode } from "./hooks/useBusinessMode";
import { BusinessModeProvider } from "./hooks/BusinessModeProvider";
import { ThemeProvider } from "./hooks/ThemeProvider";
import { RegisterView } from "./views/RegisterView";
import { LoginScreen } from "./views/LoginScreen";
import { OnboardingScreen } from "./views/OnboardingScreen";

// Heavy screens are split into their own chunks and fetched on first visit.
// The register stays eager because it is the landing screen.
const RestaurantRegisterView = lazy(() =>
  import("./views/RestaurantRegisterView").then((m) => ({ default: m.RestaurantRegisterView })),
);
const ProductsView = lazy(() =>
  import("./views/ProductsView").then((m) => ({ default: m.ProductsView })),
);
const MenuView = lazy(() =>
  import("./views/MenuView").then((m) => ({ default: m.MenuView })),
);
const SalesView = lazy(() =>
  import("./views/SalesView").then((m) => ({ default: m.SalesView })),
);
const DashboardView = lazy(() =>
  import("./views/DashboardView").then((m) => ({ default: m.DashboardView })),
);
const SettingsView = lazy(() =>
  import("./views/SettingsView").then((m) => ({ default: m.SettingsView })),
);
const InventoryView = lazy(() =>
  import("./views/InventoryView").then((m) => ({ default: m.InventoryView })),
);
const UsersView = lazy(() =>
  import("./views/UsersView").then((m) => ({ default: m.UsersView })),
);
const ComplianceView = lazy(() =>
  import("./views/ComplianceView").then((m) => ({ default: m.ComplianceView })),
);
const ManagementView = lazy(() =>
  import("./views/ManagementView").then((m) => ({ default: m.ManagementView })),
);
const TablesView = lazy(() =>
  import("./views/TablesView").then((m) => ({ default: m.TablesView })),
);
const KitchenView = lazy(() =>
  import("./views/KitchenView").then((m) => ({ default: m.KitchenView })),
);
import { ToastStack } from "./components/Toast";
import { useToasts } from "./hooks/useToasts";
import { useAuth, type Role, type StoreSummary } from "./hooks/useAuth";
import { useRolePermissions } from "./hooks/useRolePermissions";
import { canViewTab, hasPrivilege, type PermissionTab } from "./lib/permissions";
import { Spinner } from "./components/Spinner";
import { SyncStatus, OfflineBanner } from "./components/SyncStatus";
import { CommandPalette, type CommandItem } from "./components/CommandPalette";
import { useTheme } from "./hooks/useTheme";
import { setActiveStoreId } from "./lib/activeStore";
import { initSync } from "./lib/sync/engine";
import { useIdleLock } from "./hooks/useIdleLock";
import { LockScreen } from "./components/LockScreen";
import { BackupReminder } from "./components/BackupReminder";
import { setAuditActor } from "./lib/audit";

type Tab = "register" | "products" | "inventory" | "tables" | "kitchen" | "sales" | "dashboard" | "management" | "compliance" | "users" | "settings";

const ROLE_ACCESS: Record<Tab, Role[]> = {
  register: ["admin", "manager", "cashier"],
  products: ["admin", "manager"],
  inventory: ["admin", "manager"],
  tables: ["admin", "manager"],
  kitchen: ["admin", "manager", "cashier"],
  sales: ["admin", "manager", "cashier"],
  dashboard: ["admin", "manager", "viewer"],
  management: ["admin", "manager"],
  compliance: ["admin", "manager"],
  users: ["admin"],
  settings: ["admin"],
};

const RETAIL_TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "register", label: "Register", icon: <CartIcon /> },
  { id: "products", label: "Products", icon: <BoxIcon /> },
  { id: "inventory", label: "Inventory", icon: <ShelfIcon /> },
  { id: "sales", label: "Sales", icon: <ReceiptIcon /> },
  { id: "dashboard", label: "Dashboard", icon: <ChartIcon /> },
  { id: "management", label: "Management", icon: <ReportIcon /> },
  { id: "compliance", label: "Compliance", icon: <ShieldIcon /> },
  { id: "users", label: "Users", icon: <UsersIcon /> },
  { id: "settings", label: "Settings", icon: <GearIcon /> },
];

const RESTAURANT_TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "register", label: "Orders", icon: <UtensilsIcon /> },
  { id: "tables", label: "Tables", icon: <TableIcon /> },
  { id: "kitchen", label: "Kitchen", icon: <ChefIcon /> },
  { id: "products", label: "Menu", icon: <MenuIcon /> },
  { id: "sales", label: "Sales", icon: <ReceiptIcon /> },
  { id: "dashboard", label: "Dashboard", icon: <ChartIcon /> },
  { id: "management", label: "Management", icon: <ReportIcon /> },
  { id: "compliance", label: "Compliance", icon: <ShieldIcon /> },
  { id: "users", label: "Users", icon: <UsersIcon /> },
  { id: "settings", label: "Settings", icon: <GearIcon /> },
];

const HOSPITALITY_TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "register", label: "Front Desk", icon: <BellIcon /> },
  { id: "tables", label: "Floor", icon: <TableIcon /> },
  { id: "kitchen", label: "Kitchen", icon: <ChefIcon /> },
  { id: "products", label: "Menu", icon: <MenuIcon /> },
  { id: "sales", label: "Sales", icon: <ReceiptIcon /> },
  { id: "dashboard", label: "Dashboard", icon: <ChartIcon /> },
  { id: "management", label: "Management", icon: <ReportIcon /> },
  { id: "compliance", label: "Compliance", icon: <ShieldIcon /> },
  { id: "users", label: "Users", icon: <UsersIcon /> },
  { id: "settings", label: "Settings", icon: <GearIcon /> },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("register");
  const toasts = useToasts();
  const auth = useAuth();

  // Every audit row written from now on is attributed to this person.
  useEffect(() => {
    setAuditActor({
      id: auth.user?.id ?? null,
      name: auth.user?.fullName ?? auth.user?.email ?? null,
      role: auth.user?.role ?? null,
    });
  }, [auth.user]);

  const activeStore = auth.user?.activeStoreId ?? auth.user?.stores[0]?.id ?? null;

  // Repositories and the sync engine read the active store outside React.
  useEffect(() => {
    setActiveStoreId(activeStore);
  }, [activeStore]);

  if (auth.loading) {
    return <div className="flex h-[100dvh] items-center justify-center text-ink-400"><Spinner size={32} /></div>;
  }

  if (!auth.user) {
    return (
      <>
        <LoginScreen auth={auth} />
        <ToastStack toasts={toasts.toasts} />
      </>
    );
  }

  if (auth.user.stores.length === 0) {
    return (
      <>
        <OnboardingScreen auth={auth} />
        <ToastStack toasts={toasts.toasts} />
      </>
    );
  }

  const activeStoreId = auth.user.activeStoreId ?? auth.user.stores[0].id;

  return (
    <BusinessModeProvider storeId={activeStoreId}>
      <ThemeProvider>
        <AppInner key={activeStoreId} tab={tab} setTab={setTab} toasts={toasts} auth={auth} />
      </ThemeProvider>
    </BusinessModeProvider>
  );
}

function AppInner({ tab, setTab, toasts, auth }: { tab: Tab; setTab: (t: Tab) => void; toasts: ReturnType<typeof useToasts>; auth: ReturnType<typeof useAuth> }) {
  const { mode, isRestaurant, isHospitality, isMechanic, isServices, getEnvMeta } = useBusinessMode();
  const isServiceMode = isRestaurant || isHospitality || isMechanic || isServices;
  const activeStoreId = auth.user!.activeStoreId ?? auth.user!.stores[0].id;
  const { appearance, toggleAppearance } = useTheme();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const idle = useIdleLock(true);

  const TAB_META = isHospitality ? HOSPITALITY_TABS : isServiceMode ? RESTAURANT_TABS : RETAIL_TABS;

  // Role permissions are cached locally, so the same rules apply offline. Until
  // the cache is read, fall back to the built-in role map so the first paint is
  // never blocked.
  const { permissions } = useRolePermissions(activeStoreId);
  const canOpenTab = (id: Tab) =>
    permissions
      ? canViewTab(permissions, auth.user!.role, id as PermissionTab)
      : ROLE_ACCESS[id].includes(auth.user!.role);

  const visibleTabs = TAB_META.filter((t) => canOpenTab(t.id));

  // Ctrl+K / Cmd+K opens the palette; pressing it again closes it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const paletteCommands: CommandItem[] = [
    ...visibleTabs.map((t) => ({
      id: `nav-${t.id}`,
      label: `Go to ${t.label}`,
      group: "Navigate",
      keywords: `${t.id} ${t.label}`,
      run: () => setTab(t.id),
    })),
    {
      id: "toggle-appearance",
      label: `Switch to ${appearance === "dark" ? "light" : "dark"} mode`,
      group: "Appearance",
      keywords: "theme dark light",
      run: toggleAppearance,
    },
    { id: "lock-till", label: "Lock till", group: "Account", keywords: "lock secure idle", run: idle.lockNow },
    { id: "sign-out", label: "Sign out", group: "Account", keywords: "logout exit", run: auth.signOut },
  ];

  // If current tab is not allowed for this role or not in current mode's tabs, fall back.
  // A role with no screens must never fall through to the register till.
  const tabExists = TAB_META.some((t) => t.id === tab);
  const noAccess = visibleTabs.length === 0;
  const activeTab: Tab = noAccess ? "register" : tabExists && canOpenTab(tab) ? tab : visibleTabs[0].id;

  const mainRef = useRef<HTMLElement | null>(null);

  // Start offline sync for the active store as soon as the app is usable.
  useEffect(() => {
    setActiveStoreId(activeStoreId);
    void initSync(activeStoreId);
  }, [activeStoreId]);

  // Views that scroll the main element (Dashboard, Settings) would otherwise
  // reopen at the previous scroll offset, which looks like a jump mid-page.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
  }, [activeTab]);

  useEffect(() => {
    const meta = getEnvMeta(mode);
    document.title = `${meta.name} POS`;
  }, [mode, getEnvMeta]);

  // Keep the stored tab in sync when the active one is unavailable (mode or
  // role change), so the hidden tab cannot come back later.
  useEffect(() => {
    if (activeTab !== tab) setTab(activeTab);
  }, [activeTab, tab, setTab]);

  return (
    <ActiveLocationProvider storeId={activeStoreId} userId={auth.user!.id} role={auth.user!.role}>
      <div className="flex h-[100dvh] flex-col">
        <Header
          tab={activeTab}
          setTab={setTab}
          tabs={visibleTabs}
          user={auth.user!}
          stores={auth.user!.stores}
          activeStoreId={auth.user!.activeStoreId}
          onSwitchStore={auth.switchStore}
          onSignOut={auth.signOut}
          mode={mode}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        <OfflineBanner />
        <BackupReminder toasts={toasts} />
        <main ref={mainRef} className="app-main min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center py-16 text-ink-400">
                <Spinner size={28} />
              </div>
            }
          >
            {noAccess ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                <p className="text-lg font-semibold text-ink-800">No access</p>
                <p className="max-w-sm text-sm text-ink-500">
                  Your role does not have access to any screens. Ask an administrator to grant permissions.
                </p>
              </div>
            ) : (
              <>
                {activeTab === "register" && (isServiceMode ? <RestaurantRegisterView toasts={toasts} onNavigate={setTab} cashierName={auth.user!.fullName} /> : <RegisterView toasts={toasts} cashierName={auth.user!.fullName} />)}
                {activeTab === "products" && (isServiceMode ? <MenuView toasts={toasts} /> : <ProductsView toasts={toasts} />)}
                {activeTab === "inventory" && !isServiceMode && <InventoryView toasts={toasts} />}
                {activeTab === "tables" && isServiceMode && <TablesView toasts={toasts} />}
                {activeTab === "kitchen" && isServiceMode && <KitchenView toasts={toasts} />}
                {activeTab === "sales" && <SalesView toasts={toasts} />}
                {activeTab === "dashboard" && <DashboardView />}
                {activeTab === "management" && <ManagementView toasts={toasts} />}
                {activeTab === "compliance" && <ComplianceView toasts={toasts} />}
                {activeTab === "users" && (
                  <UsersView
                    toasts={toasts}
                    storeId={activeStoreId}
                    canManageRoles={
                      permissions
                        ? hasPrivilege(permissions, auth.user!.role, "users", "roles")
                        : auth.user!.role === "admin"
                    }
                  />
                )}
                {activeTab === "settings" && <SettingsView toasts={toasts} />}
              </>
            )}
          </Suspense>
        </main>
        <BottomNav tab={activeTab} setTab={setTab} tabs={visibleTabs} />
        <ToastStack toasts={toasts.toasts} />
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          commands={paletteCommands}
        />
        {idle.locked && (
          <LockScreen
            user={{ fullName: auth.user!.fullName, email: auth.user!.email, role: auth.user!.role }}
            minutes={idle.minutes}
            onUnlock={async (password) => {
              const result = await auth.signIn(auth.user!.email, password);
              if (result.ok) idle.unlock();
              return result;
            }}
            onSignOut={() => {
              idle.unlock();
              void auth.signOut();
            }}
          />
        )}
      </div>
    </ActiveLocationProvider>
  );
}

function Header({
  tab,
  setTab,
  tabs,
  user,
  stores,
  activeStoreId,
  onSwitchStore,
  onSignOut,
  mode,
  onOpenPalette,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  tabs: { id: Tab; label: string; icon: React.ReactNode }[];
  user: { fullName: string; role: Role };
  stores: StoreSummary[];
  activeStoreId: string | null;
  onSwitchStore: (storeId: string) => Promise<{ ok: boolean; error?: string }>;
  onSignOut: () => void;
  mode: string;
  onOpenPalette: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const navRef = useRef<HTMLElement | null>(null);
  const isRestaurant = mode === "restaurant";
  const isHospitality = mode === "hospitality";
  const avatarGradient = isHospitality ? "from-sky-400 to-blue-600" : "from-brand-400 to-brand-600";
  const canSettings = tabs.some((t) => t.id === "settings");

  // With ten tabs the desktop bar can overflow on narrower laptops: keep the
  // active tab visible inside the scrollable nav instead of clipping it.
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  return (
    <header className="app-header flex flex-shrink-0 items-center justify-between gap-2 border-b border-white/10">
      <div className="flex min-w-0 items-center gap-2 xl:gap-1">
        <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-accent-200 via-accent-300 to-accent-500 text-brand-950 shadow-gold ring-1 ring-white/30 transition-transform duration-200 hover:scale-105">
          {isHospitality
            ? <BellIcon />
            : isRestaurant
              ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 11v11M19 2v20M19 2h-3a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3" /></svg>
              : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>}
        </div>
        <div className="min-w-0 leading-tight">
          <p className="truncate font-display text-[12px] font-bold tracking-[-0.01em] text-white">{isHospitality ? "Lusaka Hospitality" : isRestaurant ? "Lusaka Dining" : "Lusaka Retail"}</p>
          <p className="hidden text-[8px] font-semibold uppercase tracking-[0.17em] text-white/40 sm:block xl:hidden 3xl:block">{isHospitality ? "Hospitality POS" : isRestaurant ? "Restaurant POS" : "ZRA Smart Invoice POS"}</p>
        </div>
        <span className="hidden h-4 w-px bg-white/15 sm:block xl:hidden 3xl:block" />
        <StoreSwitcher stores={stores} activeStoreId={activeStoreId} onSwitchStore={onSwitchStore} />
        <span className="hidden h-4 w-px bg-white/15 sm:block xl:hidden 3xl:block" />
        <LocationSwitcher />
      </div>

      <nav ref={navRef} className="no-scrollbar hidden min-w-0 items-center gap-0.5 overflow-x-auto rounded-xl bg-white/[0.06] p-1 ring-1 ring-inset ring-white/10 backdrop-blur-sm lg:flex xl:p-0.5 3xl:p-1">
        {tabs.filter(t => t.id !== "settings").map((t) => {
          return (
            <button
              key={t.id}
              data-active={tab === t.id}
              onClick={() => setTab(t.id)}
              aria-label={t.label}
              title={t.label}
              className={`nav-indicator flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-all xl:gap-0.5 xl:px-[5px] xl:text-[11px] 3xl:gap-1.5 3xl:px-3 3xl:text-[13px] ${tab === t.id ? "bg-[#fbf8f1] text-brand-900 shadow-card" : "text-white/55 hover:bg-white/10 hover:text-white"}`}
            >
              <span className="[&>svg]:h-3.5 [&>svg]:w-3.5">{t.icon}</span>
              <span className="hidden xl:inline">{t.label}</span>
            </button>
          );
        })}
      </nav>

      <button
        onClick={onOpenPalette}
        aria-label="Command palette"
        title="Command palette (Ctrl+K)"
        className="flex h-8 flex-shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-2.5 text-white/75 backdrop-blur-sm transition hover:border-white/25 hover:bg-white/15 hover:text-white"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
        <span className="hidden text-[10px] font-semibold tracking-[0.08em] text-white/50 3xl:inline">Ctrl K</span>
      </button>

      <AppearanceToggle />

      <SyncStatus />

      <div className="relative flex-shrink-0">
        <button
          onClick={() => setMenuOpen(!menuOpen)}
          aria-label={`Account menu for ${user.fullName}`}
          title={user.fullName}
          className="flex items-center gap-1.5 rounded-xl px-1 py-1 text-white/80 transition hover:bg-white/10 hover:text-white"
        >
          <div className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-bold text-white shadow-sm ring-2 ring-white/15 ${avatarGradient}`}>
            {user.fullName.charAt(0).toUpperCase()}
          </div>
          <span className="hidden max-w-[130px] truncate text-xs font-medium 3xl:block">{user.fullName}</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={`text-white/40 transition-transform duration-200 ${menuOpen ? "rotate-180" : ""}`}><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
            <div className="absolute right-0 z-20 mt-2.5 w-56 overflow-hidden rounded-2xl border border-ink-200/70 bg-[#fffdf9] py-1.5 shadow-card-xl animate-pop">
              <div className="border-b border-ink-100 bg-[#f7f4ed] px-4 py-3">
                <p className="font-display text-sm font-bold text-ink-900">{user.fullName}</p>
                <p className="mt-0.5 text-[11px] capitalize text-ink-500">{user.role}</p>
              </div>
              {canSettings && (
                <button onClick={() => { setMenuOpen(false); setTab("settings"); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm text-ink-700 transition hover:bg-ink-900/[0.045]">
                  <span className="text-ink-400 [&>svg]:h-4 [&>svg]:w-4"><GearIcon /></span>
                  Settings
                </button>
              )}
              {canSettings && <div className="mx-3 my-1 border-t border-ink-100" />}
              <button onClick={() => { setMenuOpen(false); onSignOut(); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm text-rose-600 transition hover:bg-rose-50">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>
                Sign out
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}

function StoreSwitcher({
  stores,
  activeStoreId,
  onSwitchStore,
}: {
  stores: StoreSummary[];
  activeStoreId: string | null;
  onSwitchStore: (storeId: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [open, setOpen] = useState(false);
  const active = stores.find((s) => s.id === activeStoreId) ?? stores[0] ?? null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Switch store"
        className="flex h-8 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-2.5 text-[11px] font-medium leading-none text-white/85 backdrop-blur-sm transition hover:border-white/25 hover:bg-white/15 hover:text-white"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-accent-300"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>
        <span className="max-w-[80px] truncate sm:max-w-[120px] xl:max-w-[75px] 3xl:max-w-[140px]">{active ? active.name : "Store"}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-white/35"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute left-0 z-40 mt-2.5 w-64 overflow-hidden rounded-2xl border border-ink-200/70 bg-[#fffdf9] py-1.5 shadow-card-xl animate-pop">
            <div className="border-b border-ink-100 bg-[#f7f4ed] px-4 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">Your stores</p>
            </div>
            {stores.map((store) => {
              const isActive = store.id === active?.id;
              return (
                <button
                  key={store.id}
                  onClick={() => {
                    setOpen(false);
                    if (!isActive) void onSwitchStore(store.id);
                  }}
                  className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs transition hover:bg-ink-900/[0.045] ${isActive ? "font-bold text-brand-800" : "text-ink-600"}`}
                >
                  <span className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-lg ${isActive ? "bg-brand-100 text-brand-700" : "bg-ink-100 text-ink-500"}`}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{store.name}</span>
                    <span className="mt-0.5 block text-[10px] font-normal capitalize text-ink-400">{store.role}</span>
                  </span>
                  {isActive && (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-brand-600"><path d="m5 12 5 5L20 7" /></svg>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function LocationSwitcher() {
  const { locationId, setLocationId, locations, canViewAll, activeLocation } = useActiveLocation();
  const [open, setOpen] = useState(false);

  const active = locationId === "all" ? null : activeLocation;
  const label = active ? active.name : canViewAll ? "All locations" : locations[0]?.name ?? "No locations";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-8 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-2.5 text-[11px] font-medium leading-none text-white/85 backdrop-blur-sm transition hover:border-white/25 hover:bg-white/15 hover:text-white"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-accent-300"><path d="M20 10c0 4.9-8 12-8 12s-8-7.1-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>
        <span className="max-w-[96px] truncate sm:max-w-[130px] xl:max-w-[85px] 3xl:max-w-[150px]">{label}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-white/35"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute left-0 z-40 mt-2.5 w-56 overflow-hidden rounded-2xl border border-ink-200/70 bg-[#fffdf9] py-1.5 shadow-card-xl animate-pop">
            {canViewAll && (
              <button
                onClick={() => { setLocationId("all"); setOpen(false); }}
                className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs transition hover:bg-ink-900/[0.045] ${locationId === "all" ? "font-bold text-brand-800" : "text-ink-600"}`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
                All locations
              </button>
            )}
            {canViewAll && locations.length > 0 && <div className="mx-3 my-1 border-t border-ink-100" />}
            {locations.length === 0 && (
              <p className="px-4 py-2.5 text-[11px] leading-relaxed text-ink-500">
                No locations assigned. Ask an admin to give this account access.
              </p>
            )}
            {locations.map((loc) => (
              <button
                key={loc.id}
                onClick={() => { setLocationId(loc.id); setOpen(false); }}
                className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs transition hover:bg-ink-900/[0.045] ${locationId === loc.id ? "font-bold text-brand-800" : "text-ink-600"}`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-brand-600"><path d="M20 10c0 4.9-8 12-8 12s-8-7.1-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>
                <span className="truncate">{loc.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function BottomNav({ tab, setTab, tabs }: { tab: Tab; setTab: (t: Tab) => void; tabs: { id: Tab; label: string; icon: React.ReactNode }[] }) {
  return (
    <nav className="app-bottom-nav flex flex-shrink-0 flex-wrap border-t border-ink-200/70 bg-[#fbf9f4]/95 shadow-dock backdrop-blur-xl lg:hidden">
      {tabs.map((t) => {
        const active = tab === t.id;
        const isSettings = t.id === "settings";
        return (
          <button
            key={t.id}
            data-active={active}
            onClick={() => setTab(t.id)}
            aria-label={isSettings ? "Settings" : undefined}
            aria-current={active ? "page" : undefined}
            title={isSettings ? "Settings" : undefined}
            className={`flex min-w-0 flex-1 basis-1/5 flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[9px] transition-all duration-150 sm:basis-[10%] sm:text-[10px] ${active ? "font-bold text-brand-800" : "font-medium text-ink-400 hover:bg-ink-900/[0.035] hover:text-ink-700"}`}
          >
            <span className={`flex h-8 w-8 items-center justify-center rounded-xl transition-all duration-200 ${active ? "bg-gradient-to-b from-brand-600 to-brand-800 text-white shadow-glow" : ""}`}>
              <span className="[&>svg]:h-[18px] [&>svg]:w-[18px]">{t.icon}</span>
            </span>
            {!isSettings && <span className="w-full truncate text-center leading-tight">{t.label}</span>}
          </button>
        );
      })}
    </nav>
  );
}

function AppearanceToggle() {
  const { appearance, toggleAppearance } = useTheme();
  const isDark = appearance === "dark";
  return (
    <button
      onClick={toggleAppearance}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Light mode" : "Dark mode"}
      className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/[0.07] text-white/75 backdrop-blur-sm transition hover:border-white/25 hover:bg-white/15 hover:text-white"
    >
      {isDark ? (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>
      )}
    </button>
  );
}

function CartIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>; }
function BoxIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></svg>; }
function ShelfIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4h18v4H3zM3 12h18v4H3zM3 20h18" /><path d="M7 6h.01M7 14h.01" /></svg>; }
function ReceiptIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" /><path d="M8 7h8M8 11h8M8 15h5" /></svg>; }
function ChartIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 14l3-3 3 3 5-6" /></svg>; }
function UsersIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>; }
function ShieldIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" /><path d="m9 12 2 2 4-4" /></svg>; }
function GearIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></svg>; }
function ReportIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M8 13h2v4H8z" /><path d="M12 11h2v6h-2z" /><path d="M16 15h2v2h-2z" /></svg>; }
function UtensilsIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 11v11M19 2v20M19 2h-3a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3" /></svg>; }
function BellIcon() { return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 20h18M5 20a7 7 0 0 1 14 0M12 4v3M10 4h4" /></svg>; }
function TableIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9h18M5 9v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M9 13h6" /></svg>; }
function ChefIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 13.87A4 4 0 0 1 7.41 6a5.11 5.11 0 0 1 1.05-1.54 5 5 0 0 1 7.08 0A5.11 5.11 0 0 1 16.59 6 4 4 0 0 1 18 13.87V21H6Z" /><path d="M6 17h12" /></svg>; }
function MenuIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 3h7v18H4zM11 3h7v18h-7zM4 8h7M4 13h7M4 18h7M11 8h7M11 13h7M11 18h7" /></svg>; }
