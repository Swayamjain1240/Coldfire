"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, apiUpload } from "@/lib/client-api";
import FormField from "@/components/auth/FormField";

const MAX_RESUME_BYTES = 2 * 1024 * 1024;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProfileWizard({ profile }) {
  const router = useRouter();
  const fileInputRef = useRef(null);
  const [step, setStep] = useState(1);
  const [values, setValues] = useState({
    fullName: profile?.fullName ?? "",
    roleTitle: profile?.roleTitle ?? "",
    company: profile?.company ?? "",
    postalAddress: profile?.postalAddress ?? "",
    introText: profile?.introText ?? "",
    optOutLine: profile?.optOutLine ?? "Reply STOP to opt out.",
  });
  const [resume, setResume] = useState(profile?.resume ?? null);
  const [file, setFile] = useState(null);
  const [fields, setFields] = useState({});
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  function update(key) {
    return (event) => setValues((v) => ({ ...v, [key]: event.target.value }));
  }

  function handleFile(event) {
    const picked = event.target.files?.[0] ?? null;
    setFields((f) => ({ ...f, resume: undefined }));
    setNotice("");
    if (!picked) {
      setFile(null);
      return;
    }
    if (picked.type && picked.type !== "application/pdf") {
      setFile(null);
      setFields((f) => ({ ...f, resume: "Upload a PDF file." }));
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (picked.size > MAX_RESUME_BYTES) {
      setFile(null);
      setFields((f) => ({ ...f, resume: "Resume must be 2 MB or less." }));
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(picked);
  }

  async function handleSave() {
    if (busy) return;
    setBusy(true);
    setFields({});
    setFormError("");
    setNotice("");

    const saved = await apiRequest("/api/profile", { method: "PUT", body: values });
    if (!saved.ok) {
      const nextFields = saved.error?.fields ?? {};
      setFields(nextFields);
      setFormError(saved.error?.message ?? "Could not save the profile. Try again.");
      if (nextFields.fullName || nextFields.roleTitle || nextFields.company || nextFields.postalAddress) {
        setStep(1);
      }
      setBusy(false);
      return;
    }

    if (file) {
      const form = new FormData();
      form.append("resume", file);
      const uploaded = await apiUpload("/api/profile/resume", form);
      if (!uploaded.ok) {
        setFields({ resume: uploaded.error?.fields?.resume });
        setFormError(
          `Profile saved, but the resume did not upload: ${uploaded.error?.message ?? "Try again."}`,
        );
        setNotice("Profile saved.");
        setBusy(false);
        router.refresh();
        return;
      }
      setResume(uploaded.data.resume);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }

    setNotice("Profile saved.");
    setBusy(false);
    router.refresh();
  }

  async function handleRemoveResume() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setFormError("");
    const result = await apiRequest("/api/profile/resume", { method: "DELETE" });
    setBusy(false);
    if (!result.ok) {
      setFormError(result.error?.message ?? "Could not remove the resume. Try again.");
      return;
    }
    setResume(null);
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setNotice("Resume removed.");
    router.refresh();
  }

  return (
    <div className="mx-auto flex h-full max-w-2xl flex-col">
      <header className="shrink-0">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Sender profile</h1>
        <p className="mt-1 text-sm text-slate-400">
          The AI uses this to write each mail. Keep it short and true.
        </p>
      </header>

      <div className="mt-4 flex shrink-0 items-center gap-2 text-xs">
        <span className={step === 1 ? "font-semibold text-orange-400" : "text-slate-500"}>
          1. About you
        </span>
        <span className="h-px flex-1 bg-slate-800" aria-hidden="true" />
        <span className={step === 2 ? "font-semibold text-orange-400" : "text-slate-500"}>
          2. Intro, footer and resume
        </span>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (step === 1) setStep(2);
          else handleSave();
        }}
        noValidate
        className="mt-4 flex min-h-0 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        {formError ? (
          <p
            role="alert"
            className="mb-3 shrink-0 rounded-lg border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-300"
          >
            {formError}
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            className="mb-3 shrink-0 rounded-lg border border-emerald-900 bg-emerald-950/60 px-3 py-2 text-sm text-emerald-300"
          >
            {notice}
          </p>
        ) : null}

        {step === 1 ? (
          <div className="space-y-3">
            <FormField
              id="fullName"
              name="fullName"
              type="text"
              label="Full name"
              placeholder="Asha Rao"
              autoComplete="name"
              maxLength={80}
              required
              value={values.fullName}
              onChange={update("fullName")}
              error={fields.fullName}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField
                id="roleTitle"
                name="roleTitle"
                type="text"
                label="Role title (optional)"
                placeholder="Frontend Developer"
                maxLength={80}
                value={values.roleTitle}
                onChange={update("roleTitle")}
                error={fields.roleTitle}
              />
              <FormField
                id="company"
                name="company"
                type="text"
                label="Company (optional)"
                placeholder="Freelance"
                maxLength={80}
                value={values.company}
                onChange={update("company")}
                error={fields.company}
              />
            </div>
            <FormField
              id="postalAddress"
              name="postalAddress"
              type="text"
              label="Postal address"
              placeholder="12 MG Road, Pune 411001"
              maxLength={300}
              required
              value={values.postalAddress}
              onChange={update("postalAddress")}
              error={fields.postalAddress}
              hint="A real address is needed in the mail footer by law."
            />
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="introText" className="block text-sm font-medium text-slate-200">
                Short intro
              </label>
              <textarea
                id="introText"
                name="introText"
                rows={4}
                maxLength={2000}
                required
                value={values.introText}
                onChange={update("introText")}
                aria-invalid={fields.introText ? "true" : undefined}
                aria-describedby={fields.introText ? "introText-error" : "introText-hint"}
                placeholder="Who you are, what you build, and what role you want."
                className={`w-full resize-none rounded-lg border bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:ring-2 focus:ring-orange-500/60 ${
                  fields.introText ? "border-red-500" : "border-slate-700"
                }`}
              />
              {fields.introText ? (
                <p id="introText-error" role="alert" className="text-xs text-red-400">
                  {fields.introText}
                </p>
              ) : (
                <p id="introText-hint" className="text-xs text-slate-500">
                  Facts only. No links. Max 2000 characters.
                </p>
              )}
            </div>

            <FormField
              id="optOutLine"
              name="optOutLine"
              type="text"
              label="Opt-out line"
              maxLength={120}
              required
              value={values.optOutLine}
              onChange={update("optOutLine")}
              error={fields.optOutLine}
              hint="Added at the end of each mail."
            />

            <div className="space-y-1">
              <p className="block text-sm font-medium text-slate-200">Resume (PDF, max 2 MB)</p>
              {resume ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm">
                  <span className="truncate">
                    {resume.fileName}{" "}
                    <span className="text-xs text-slate-400">({formatSize(resume.sizeBytes)})</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleRemoveResume}
                    disabled={busy}
                    className="shrink-0 text-xs font-medium text-red-400 hover:text-red-300 disabled:opacity-60"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No resume uploaded yet.</p>
              )}
              <input
                ref={fileInputRef}
                id="resume"
                name="resume"
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFile}
                aria-describedby={fields.resume ? "resume-error" : undefined}
                className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-100 hover:file:bg-slate-700"
              />
              {fields.resume ? (
                <p id="resume-error" role="alert" className="text-xs text-red-400">
                  {fields.resume}
                </p>
              ) : null}
            </div>
          </div>
        )}

        <div className="mt-4 flex shrink-0 items-center justify-between gap-3">
          {step === 2 ? (
            <button
              type="button"
              onClick={() => setStep(1)}
              disabled={busy}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:border-slate-500 disabled:opacity-60"
            >
              Back
            </button>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {step === 1 ? "Next" : busy ? "Saving..." : "Save profile"}
          </button>
        </div>
      </form>
    </div>
  );
}
