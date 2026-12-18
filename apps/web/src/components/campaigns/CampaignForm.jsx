"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/client-api";
import FormField from "@/components/auth/FormField";

const NUMBER_FIELDS = [
  { key: "dailyLimit", label: "Daily limit", hint: "Mails per day. Max 50.", min: 1, max: 50 },
  { key: "gapMinSeconds", label: "Min gap (seconds)", hint: "Wait between mails. Min 60.", min: 60, max: 900 },
  { key: "gapMaxSeconds", label: "Max gap (seconds)", hint: "Max wait. Max 1800.", min: 60, max: 1800 },
  { key: "perDomainGapSeconds", label: "Same domain gap (seconds)", hint: "One mail per domain. Min 30.", min: 30, max: 900 },
];

export default function CampaignForm() {
  const router = useRouter();
  const [values, setValues] = useState({
    name: "",
    dailyLimit: "25",
    gapMinSeconds: "120",
    gapMaxSeconds: "300",
    perDomainGapSeconds: "60",
    warmup: true,
  });
  const [fields, setFields] = useState({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  function update(key) {
    return (event) =>
      setValues((v) => ({
        ...v,
        [key]: event.target.type === "checkbox" ? event.target.checked : event.target.value,
      }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFields({});
    setFormError("");

    const body = {
      name: values.name,
      dailyLimit: Number(values.dailyLimit),
      gapMinSeconds: Number(values.gapMinSeconds),
      gapMaxSeconds: Number(values.gapMaxSeconds),
      perDomainGapSeconds: Number(values.perDomainGapSeconds),
      warmup: values.warmup,
    };

    const result = await apiRequest("/api/campaigns", { method: "POST", body });
    if (!result.ok) {
      setBusy(false);
      setFields(result.error?.fields ?? {});
      setFormError(result.error?.message ?? "Could not create the campaign. Try again.");
      return;
    }

    router.replace(`/campaigns/${result.data.campaign.id}`);
    router.refresh();
  }

  return (
    <div className="mx-auto flex h-full max-w-2xl flex-col">
      <header className="shrink-0">
        <Link href="/campaigns" className="text-xs font-medium text-orange-400 hover:text-orange-300">
          &larr; Campaigns
        </Link>
        <h1 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">New campaign</h1>
        <p className="mt-1 text-sm text-slate-400">
          Safe defaults are filled in. Change them only if you know why.
        </p>
      </header>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="mt-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        {formError ? (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
          >
            {formError}
          </p>
        ) : null}

        <div className="space-y-3">
          <FormField
            id="name"
            name="name"
            type="text"
            label="Campaign name"
            placeholder="Frontend roles - January"
            maxLength={100}
            required
            value={values.name}
            onChange={update("name")}
            error={fields.name}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            {NUMBER_FIELDS.map((field) => (
              <FormField
                key={field.key}
                id={field.key}
                name={field.key}
                type="number"
                inputMode="numeric"
                label={field.label}
                min={field.min}
                max={field.max}
                required
                value={values[field.key]}
                onChange={update(field.key)}
                error={fields[field.key]}
                hint={field.hint}
              />
            ))}
          </div>

          <label className="flex items-start gap-2 text-sm text-slate-200">
            <input
              id="warmup"
              name="warmup"
              type="checkbox"
              checked={values.warmup}
              onChange={update("warmup")}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-950 accent-orange-500"
            />
            <span>
              Warm-up mode
              <span className="block text-xs text-slate-500">
                Starts at 10 per day, then adds 10 per day up to the daily limit. Keep it on for a new
                sender domain.
              </span>
            </span>
          </label>
        </div>

        <div className="mt-4 flex justify-end gap-3">
          <Link
            href="/campaigns"
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:border-slate-500"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Creating..." : "Create campaign"}
          </button>
        </div>
      </form>
    </div>
  );
}
