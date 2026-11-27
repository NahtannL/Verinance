"use client";
import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, ChartNoAxesCombined } from "lucide-react";
import { Brand, Theme, request } from "./Common";
export default function Auth({ register }: { register: boolean }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [visible, show] = useState(false);
  return (
    <main className="auth-shell">
      <section className="auth-art">
        <Link href="/" aria-label="Verinance dashboard">
          <Brand />
        </Link>
        <div className="auth-figure" aria-hidden="true">
          <div className="figure-mark">
            <ChartNoAxesCombined size={33} />
          </div>
          <div className="figure-bars">
            {[20, 31, 26, 48, 41, 57, 54, 73, 65, 86, 79, 100].map((v, i) => (
              <i key={i} style={{ height: v + "%" }} />
            ))}
          </div>
        </div>
        <div>
          <h2>Inventory &amp; finance</h2>
          <p>Purchases, sales, and profit in one workspace.</p>
        </div>
      </section>
      <section className="auth-main">
        <Theme />
        <div className="auth-form">
          <h1>{register ? "Create your account" : "Sign in"}</h1>
          <p>
            {register
              ? "Set up your private Verinance workspace."
              : "Open your Verinance workspace."}
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const input = Object.fromEntries(new FormData(e.currentTarget));
              setBusy(true);
              setError("");
              try {
                await request(
                  "/api/auth/" + (register ? "register" : "login"),
                  input,
                );
                location.assign("/");
              } catch (err) {
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            {register ? (
              <>
                <label>
                  Full name
                  <input
                    name="name"
                    autoComplete="name"
                    maxLength={120}
                    required
                  />
                </label>
                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                  />
                </label>
                <label>
                  Username
                  <input
                    name="username"
                    autoComplete="username"
                    minLength={3}
                    maxLength={40}
                    required
                  />
                </label>
                <label>
                  Phone number
                  <input
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={32}
                    required
                  />
                </label>
              </>
            ) : (
              <label>
                Email or username
                <input name="identifier" autoComplete="username" required />
              </label>
            )}
            <label>
              Password
              <span className="password-field">
                <input
                  name="password"
                  type={visible ? "text" : "password"}
                  minLength={register ? 12 : 1}
                  maxLength={256}
                  autoComplete={register ? "new-password" : "current-password"}
                  required
                  aria-describedby={register ? "password-hint" : undefined}
                />
                <button
                  type="button"
                  aria-label={visible ? "Hide password" : "Show password"}
                  onClick={() => show(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
              {register && (
                <small id="password-hint">At least 12 characters.</small>
              )}
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {busy ? "Please wait…" : register ? "Create account" : "Sign in"}
            </button>
          </form>
          <p>
            {register ? "Already have an account?" : "New to Verinance?"}{" "}
            <Link href={register ? "/login" : "/register"}>
              {register ? "Sign in" : "Create an account"}
            </Link>
          </p>
          <Link className="sample-link" href="/">
            Explore sample workspace
          </Link>
        </div>
      </section>
    </main>
  );
}
