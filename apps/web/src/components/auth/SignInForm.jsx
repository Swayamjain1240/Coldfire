"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/client-api";
import FormField from "./FormField";

export default function SignInForm() {
  const router = useRouter();
  const [values, setValues] = useState({ email: "", password: "" });
  const [fields, setFields] = useState({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  function update(key) {
    return (event) => setValues((v) => ({ ...v, [key]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFields({});
    setFormError("");

    const result = await apiRequest("/api/auth/signin", {
      method: "POST",
      body: values,
    });

    if (result.ok) {
      router.replace("/dashboard");
      router.refresh();
      return;
    }

    setBusy(false);
    setFields(result.error?.fields ?? {});
    setFormError(result.error?.message ?? "Could not sign in. Try again.");
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {formError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
        >
          {formError}
        </p>
      ) : null}
      <FormField
        id="email"
        name="email"
        type="email"
        label="Email"
        placeholder="you@example.com"
        autoComplete="email"
        maxLength={254}
        required
        value={values.email}
        onChange={update("email")}
        error={fields.email}
      />
      <FormField
        id="password"
        name="password"
        type="password"
        label="Password"
        autoComplete="current-password"
        maxLength={128}
        required
        value={values.password}
        onChange={update("password")}
        error={fields.password}
      />
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}
