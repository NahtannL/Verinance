"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Theme, request } from "./Common";

type Profile = {
  name: string;
  email: string;
  username: string;
  phone: string;
  revision: string;
};
export default function Settings({
  anchor,
  signedIn,
  close,
  saved,
}: {
  anchor: HTMLElement;
  signedIn: boolean;
  close: () => void;
  saved: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [position, setPosition] = useState({ left: 8, top: 8 });
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    function place() {
      const box = anchor.getBoundingClientRect(),
        el = panel.current!;
      const side = anchor.closest(".sidebar")?.getBoundingClientRect();
      const left = side ? side.right + 8 : box.right - el.offsetWidth;
      const top = side ? box.bottom - el.offsetHeight : box.bottom + 8;
      setPosition({
        left: Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8)),
        top: Math.max(8, Math.min(top, innerHeight - el.offsetHeight - 8)),
      });
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel.current!);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);
  useEffect(() => {
    let active = true;
    if (signedIn)
      request("/api/profile")
        .then((p) => {
          if (active) setProfile(p);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    panel.current?.querySelector("button")?.focus();
    function outside(e: PointerEvent) {
      const menu = (e.target as Element).closest('[role="listbox"]');
      if (
        menu &&
        panel.current?.querySelector(
          '[aria-controls="' + CSS.escape(menu.id) + '"]',
        )
      )
        return;
      if (
        !panel.current?.contains(e.target as Node) &&
        !anchor.contains(e.target as Node)
      ) {
        if (panel.current?.querySelector('[role="combobox"][aria-expanded="true"]')) {
          e.preventDefault();
          return;
        }
        close();
      }
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented) {
        close();
        anchor.focus();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      active = false;
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [anchor, close, signedIn]);
  return (
    <section
      role="dialog"
      aria-labelledby="settings-title"
      ref={panel}
      className="settings-popover"
      style={position}
    >
      <div className="panel-heading">
        <h2 id="settings-title">Settings</h2>
        <button
          className="icon-btn"
          aria-label="Close settings"
          onClick={() => {
            close();
            anchor.focus();
          }}
        >
          <X size={17} />
        </button>
      </div>
      <Theme />
      {profile && (
        <form
          className="editor settings-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget;
            setBusy(true);
            setError("");
            setMessage("");
            try {
              const p = await request("/api/profile", {
                ...Object.fromEntries(new FormData(form)),
                revision: profile.revision,
              });
              setProfile(p);
              setMessage("Account updated.");
              saved();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
          key={profile.revision}
        >
          <label>
            Full name
            <input
              name="name"
              autoComplete="name"
              required
              defaultValue={profile.name}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              defaultValue={profile.email}
            />
          </label>
          <label>
            Username
            <input
              name="username"
              autoComplete="username"
              required
              defaultValue={profile.username}
            />
          </label>
          <label>
            Phone number
            <input
              name="phone"
              type="tel"
              autoComplete="tel"
              required
              defaultValue={profile.phone}
            />
          </label>
          <label>
            New password
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
            />
          </label>
          <label>
            Current password
            <input
              name="currentPassword"
              type="password"
              aria-describedby="credential-hint"
              autoComplete="current-password"
            />
          </label>
          <small id="credential-hint">Required for email, username, or password changes.</small>
          <button className="primary" disabled={busy}>
            Save account details
          </button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
