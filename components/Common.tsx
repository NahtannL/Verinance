"use client";
import Dropdown from "./Dropdown";
import { useEffect, useRef, useState } from "react";
import { Monitor, Moon, Sun, X } from "lucide-react";
import type { Workspace, Order } from "../lib/model";
export const rewardsChangedKey = "verinance-rewards-updated";

export function Brand() {
  return (
    <span className="brand">
      <img src="/icon.svg" width="35" height="35" alt="" />
      Verinance
    </span>
  );
}
export function Theme() {
  const [theme, set] = useState("system");
  useEffect(() => {
    function sync() {
      try {
        const saved = localStorage.getItem("verinance-theme") || "system";
        document.documentElement.dataset.theme = saved;
        set(saved);
      } catch {}
    }
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("verinance-theme", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("verinance-theme", sync);
    };
  }, []);
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  return (
    <label className="theme-control">
      <Icon size={17} />
      <span>Appearance</span>
      <Dropdown
        label="Appearance"
        searchable={false}
        value={theme}
        choices={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
          { value: "system", label: "System" },
        ]}
        onChange={(t) => {
          set(t);
          document.documentElement.dataset.theme = t;
          try {
            localStorage.setItem("verinance-theme", t);
            window.dispatchEvent(new Event("verinance-theme"));
          } catch {}
        }}
      />
    </label>
  );
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dismissingDropdown = useRef(false);
  useEffect(() => {
    const d = ref.current;
    const target = document.activeElement as HTMLElement | null;
    d?.showModal();
    return () => {
      d?.close();
      target?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDownCapture={(e) => {
        // The dropdown closes on pointerdown, before the backdrop receives its click.
        dismissingDropdown.current =
          e.target === e.currentTarget &&
          !!e.currentTarget.querySelector(
            '[role="combobox"][aria-expanded="true"]',
          );
        if (dismissingDropdown.current) e.preventDefault();
      }}
      onClick={(e) => {
        if (dismissingDropdown.current) {
          dismissingDropdown.current = false;
          return;
        }
        if (e.target === ref.current) {
          const b = ref.current!.getBoundingClientRect();
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          )
            onClose();
        }
      }}
    >
      <div className="modal-head">
        <h2 id="dialog-title">{title}</h2>
        <button
          className="icon-btn"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function partyName(data: Workspace, o: Order) {
  return (
    (o.kind === "purchase" ? data.suppliers : data.customers).find(
      (p) => p.id === o.party,
    )?.name || ""
  );
}
export function Status({ text }: { text: string }) {
  return <span className={"status " + text.toLowerCase()}>{text}</span>;
}
export async function request(path: string, input?: Record<string, unknown>) {
  const resp = await fetch(
    path,
    input
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      : { cache: "no-store" },
  );
  const result = await resp.json();
  if (!resp.ok)
    throw Object.assign(new Error(result.error || "Please try again."), {
      status: resp.status,
    });
  if (input && path === "/api/workspace" && input.action !== "delete-preview") {
    try {
      localStorage.setItem(rewardsChangedKey, crypto.randomUUID());
    } catch {}
  }
  return result;
}
