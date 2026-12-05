"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Errors, DeleteRecord } from "./Recovery";
import Settings from "./Settings";
import { pacificZone, hasErrors, type Order } from "../lib/model";
import {
  LayoutDashboard,
  Wallet,
  Box,
  Boxes,
  Users,
  Store,
  CircleAlert,
  ChevronRight,
  Plus,
  Menu,
  PanelLeft,
  CalendarDays,
  LogOut,
  UserRound,
  LogIn,
  BookOpen,
} from "lucide-react";
import { sections, type Section } from "../lib/sections";
import type { Workspace } from "../lib/model";
import Dashboard from "./Dashboard";
import Forms, { type FormMode } from "./Forms";
import { Records, RecordDetail, type Detail } from "./Records";
import { Brand, Theme, request, Modal, rewardsChangedKey } from "./Common";
const icons = {
  dashboard: LayoutDashboard,
  financials: Wallet,
  payouts: Wallet,
  products: Box,
  inventory: Boxes,
  purchasers: Users,
  suppliers: Store,
  errors: CircleAlert,
};
const titles = {
  product: "Add product",
  purchaser: "Add purchaser",
  price: "Update price",
  supplier: "Add supplier",
  reward: "Cashback rewards",
  finance: "Financial record",
  sale: "New purchaser order",
  purchase: "New supplier order",
  delete: "Confirm deletion",
  loss: "Mark inventory as lost",
};
type View = { form: FormMode } | { detail: Detail } | "sign-in" | "menu" | null;
export default function Shell({
  section,
  initialData,
  linked,
  name,
  year,
}: {
  section: Section;
  initialData: Workspace;
  linked?: string;
  name: string | null;
  year: number;
}) {
  const [data, setData] = useState(initialData),
    [view, setView] = useState<View>(
      linked
        ? {
            detail: {
              type: section === "inventory" ? "stock" : "order",
              id: linked,
            },
          }
        : null,
    ),
    [error, setError] = useState("");
  useEffect(() => {
    setData(initialData);
  }, [initialData]);
  const [settingsAnchor, setSettingsAnchor] = useState<HTMLElement | null>(
    null,
  );
  const closeSettings = useCallback(() => setSettingsAnchor(null), []);
  const toggleSettings = (el: HTMLElement) =>
    setSettingsAnchor((prev) => (prev === el ? null : el));
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++revision.current;
    const latest = await request("/api/workspace");
    if (revision.current === version) setData(latest);
  }, []);
  useEffect(() => {
    if (!name) return;
    const sync = () => {
      void refresh().catch(() => {});
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === rewardsChangedKey) sync();
    };
    const onRestore = (event: PageTransitionEvent) => {
      if (event.persisted) sync();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onRestore);
    return () => {
      revision.current++;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onRestore);
    };
  }, [name, refresh]);
  const router = useRouter();
  const issues = hasErrors(data);
  useEffect(() => {
    if (section === "errors" && !issues) router.replace("/financials");
  }, [section, issues, router]);
  const onStatus = async (o: Order, status: string) => {
    if (!name) {
      setView("sign-in");
      return;
    }
    setError("");
    try {
      await request("/api/workspace", {
        action: "status",
        id: o.id,
        version: o.version,
        status,
      });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      await refresh().catch(() => {});
    }
  };
  const edit = (mode: FormMode) => setView(name ? { form: mode } : "sign-in");
  const open = (detail: Detail) => setView({ detail });
  const close = () => {
    setView(null);
    if (linked && window.location.search)
      window.history.replaceState(null, "", window.location.pathname);
  };
  function nav(ids: Section[]) {
    return ids.map((id) => {
      const Icon = icons[id];
      return (
        <Link
          aria-current={section === id ? "page" : undefined}
          className={"nav-link " + (id === section ? "selected" : "")}
          key={id}
          href={id === "dashboard" ? "/" : "/" + id}
          onClick={close}
        >
          <Icon size={19} />
          {sections[id]}
        </Link>
      );
    });
  }
  const navBody = (
    <>
      <div className="nav-group">
        <p>Workspace</p>
        {nav(
          issues
            ? ["dashboard", "financials", "payouts", "errors"]
            : ["dashboard", "financials", "payouts"],
        )}
      </div>
      <div className="nav-group">
        <p>Operations</p>
        {nav(["inventory", "products", "suppliers", "purchasers"])}
      </div>
    </>
  );
  const profile = (
    <button
      className="profile profile-trigger"
      aria-label="Open profile settings"
      aria-haspopup="dialog"
      aria-expanded={!!settingsAnchor}
      onClick={(e) => toggleSettings(e.currentTarget)}
    >
      <div className="avatar">
        {name ? name[0].toUpperCase() : <BookOpen size={18} />}
      </div>
      <div>
        <strong>{name || "Sample workspace"}</strong>
        <small>{name ? "Private account" : "Read-only preview"}</small>
      </div>
    </button>
  );
  const footer = (
    <>
      {profile}
      {name ? (
        <button
          className="sign-link"
          onClick={async () => {
            try {
              await request("/api/auth/logout", {});
              location.assign("/login");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <LogOut size={15} />
          Sign out
        </button>
      ) : (
        <Link className="sign-link" href="/login">
          <LogIn size={15} />
          Sign in
        </Link>
      )}
    </>
  );
  const action =
    section === "products"
      ? "Add product"
      : section === "purchasers"
        ? "Add purchaser"
        : section === "suppliers"
          ? "Add supplier"
          : "";
  const title = sections[section];
  const detail =
    view && typeof view === "object" && "detail" in view ? view.detail : null;
  const detailTitle =
    detail?.type === "order"
      ? data.orders.find((o) => o.id === detail.id)?.reference
      : detail?.type === "purchaser"
        ? data.customers.find((c) => c.id === detail.id)?.name
        : detail?.type === "card"
          ? data.finances.find((f) => f.id === detail.id)?.name
          : detail?.type === "product" || detail?.type === "stock"
            ? data.products.find((p) => p.id === detail.id)?.name
            : data.suppliers.find((s) => s.id === detail?.id)?.name;
  return (
    <div className="app-frame">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link href="/" aria-label="Verinance home">
          <Brand />
        </Link>
        <nav aria-label="Main navigation">{navBody}</nav>
        <div className="sidebar-foot">{footer}</div>
      </aside>
      <div className="page">
        <header className="topbar">
          <div className="crumb">
            <button
              className="mobile-nav icon-btn"
              aria-label="Open navigation"
              onClick={() => setView("menu")}
            >
              <Menu size={20} />
            </button>
            <PanelLeft size={18} className="desktop-glyph" />
            <span>Workspace</span>
            <ChevronRight size={14} />
            <b>{title}</b>
          </div>
          <div className="top-account">
            {name ? (
              <button
                className="profile-trigger top-profile"
                aria-label="Open settings"
                aria-haspopup="dialog"
                aria-expanded={!!settingsAnchor}
                onClick={(e) => toggleSettings(e.currentTarget)}
              >
                <UserRound size={15} />
                <span>{name}</span>
              </button>
            ) : (
              <>
                <button
                  className="profile-trigger sample-label"
                  aria-label="Open settings"
                  aria-haspopup="dialog"
                  onClick={(e) => toggleSettings(e.currentTarget)}
                >
                  <i />
                  Sample data
                </button>
                <Link href="/login">Sign in</Link>
              </>
            )}
          </div>
        </header>
        <main id="main" className="content">
          <div className="page-heading">
            <div>
              <div className="date">
                <CalendarDays size={14} />
                <time suppressHydrationWarning>
                  {new Date().toLocaleDateString("en-US", {
                    timeZone: pacificZone,
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                </time>
              </div>
              <h1>{title}</h1>
            </div>
            {action && (
              <div className="detail-actions heading-actions">
                <button
                  className={section === "products" ? "primary" : "secondary"}
                  onClick={() =>
                    edit({
                      type:
                        section === "products"
                          ? "product"
                          : section === "suppliers"
                            ? "supplier"
                            : "purchaser",
                    })
                  }
                >
                  <Plus size={16} />
                  {action}
                </button>
                {(section === "suppliers" || section === "purchasers") && (
                  <button
                    className="primary"
                    onClick={() =>
                      edit({
                        type: section === "suppliers" ? "purchase" : "sale",
                      })
                    }
                  >
                    <Plus size={16} />
                    {section === "suppliers"
                      ? "New supplier order"
                      : "New purchaser order"}
                  </button>
                )}
              </div>
            )}
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {section === "dashboard" ? (
            <Dashboard
              data={data}
              year={year}
              onOpen={(o) => open({ type: "order", id: o.id })}
            />
          ) : section === "errors" ? (
            <Errors data={data} refresh={refresh} />
          ) : (
            <Records
              refresh={refresh}
              onStatus={onStatus}
              key={section}
              section={section}
              data={data}
              edit={edit}
              open={open}
            />
          )}
        </main>
      </div>
      {settingsAnchor && (
        <Settings
          anchor={settingsAnchor}
          signedIn={!!name}
          close={closeSettings}
          saved={() => router.refresh()}
        />
      )}
      {view === "menu" && (
        <Modal title="Navigation" onClose={close}>
          <nav aria-label="Mobile navigation">{navBody}</nav>
          <div className="menu-footer">
            {name ? (
              <button
                className="sign-link"
                onClick={async () => {
                  await request("/api/auth/logout", {});
                  location.assign("/login");
                }}
              >
                Sign out
              </button>
            ) : (
              <Link href="/login">Sign in</Link>
            )}
          </div>
        </Modal>
      )}
      {view === "sign-in" && (
        <Modal title="Open your workspace" onClose={close}>
          <p>
            This workspace contains sample records. Sign in or create an account
            to manage your own inventory and finances.
          </p>
          <div className="form-actions">
            <Link className="secondary" href="/login">
              Sign in
            </Link>
            <Link className="primary" href="/register">
              Create account
            </Link>
          </div>
        </Modal>
      )}
      {view && typeof view === "object" && "form" in view && (
        <Modal
          title={
            view.form.id &&
            ["product", "supplier", "purchaser", "purchase", "sale"].includes(
              view.form.type,
            )
              ? "Edit " +
                (
                  {
                    product: "product",
                    supplier: "supplier",
                    purchaser: "purchaser",
                    purchase: "supplier order",
                    sale: "purchaser order",
                  } as Record<string, string>
                )[view.form.type]
              : view.form.kind === "payout"
                ? data.finances.find((f) => f.id === view.form.id)?.name ?? "New payout"
                : titles[view.form.type]
          }
          onClose={close}
        >
          {view.form.type === "delete" ? (
            <DeleteRecord
              kind={view.form.target!}
              id={view.form.id!}
              done={close}
              refresh={refresh}
            />
          ) : (
            <Forms
              edit={edit}
              key={view.form.type + view.form.id}
              mode={view.form}
              data={data}
              refresh={refresh}
              done={close}
            />
          )}
        </Modal>
      )}
      {detail && detailTitle && (
        <Modal title={detailTitle || "Details"} onClose={close}>
          <RecordDetail detail={detail} data={data} edit={edit} />
        </Modal>
      )}
    </div>
  );
}
