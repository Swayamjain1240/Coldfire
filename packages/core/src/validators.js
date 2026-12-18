import { z } from "zod";
import { LIMITS, REPLY_LABELS } from "./constants.js";

// Strip accidental spaces. Emails are compared lowercased everywhere.
export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export const emailSchema = z
  .string()
  .trim()
  .min(3, "Email is required.")
  .max(254, "Email is too long.")
  .email("Enter a valid email address.")
  .transform((value) => value.toLowerCase());

// Password rules: 8..128 chars, at least one letter and one number.
// No forced symbols. Long passphrase is better than a short complex one.
export const passwordSchema = z
  .string()
  .min(LIMITS.PASSWORD_MIN, `Password must be at least ${LIMITS.PASSWORD_MIN} characters.`)
  .max(LIMITS.PASSWORD_MAX, `Password must be at most ${LIMITS.PASSWORD_MAX} characters.`)
  .refine((v) => /[A-Za-z]/.test(v), "Password must contain a letter.")
  .refine((v) => /[0-9]/.test(v), "Password must contain a number.");

export const nameSchema = z
  .string()
  .trim()
  .min(1, "Name is required.")
  .max(LIMITS.NAME_MAX, `Name must be at most ${LIMITS.NAME_MAX} characters.`);

export const signupSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();

export const signinSchema = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(1, "Password is required.")
      .max(LIMITS.PASSWORD_MAX, "Password is too long."),
  })
  .strict();

export const paginationSchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(LIMITS.PAGE_SIZE_MAX)
      .default(LIMITS.PAGE_SIZE_DEFAULT),
    cursor: z.string().uuid().optional(),
  })
  .strict();

// Sender profile. Fields are stored as text; empty optional fields become null in the route.
export const profileSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, "Full name is required.")
      .max(LIMITS.NAME_MAX, `Full name must be at most ${LIMITS.NAME_MAX} characters.`),
    roleTitle: z.string().trim().max(80, "Role must be at most 80 characters.").optional().default(""),
    company: z.string().trim().max(80, "Company must be at most 80 characters.").optional().default(""),
    introText: z
      .string()
      .trim()
      .min(10, "Write a short intro (at least 10 characters).")
      .max(2000, "Intro must be at most 2000 characters."),
    postalAddress: z
      .string()
      .trim()
      .min(5, "Add your postal address.")
      .max(300, "Postal address must be at most 300 characters."),
    optOutLine: z
      .string()
      .trim()
      .min(5, "Add an opt-out line.")
      .max(120, "Opt-out line must be at most 120 characters.")
      .optional()
      .default("Reply STOP to opt out."),
  })
  .strict();

// Campaign safety limits stay inside safe bounds.
export const campaignSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Campaign name is required.")
      .max(LIMITS.CAMPAIGN_NAME_MAX, `Name must be at most ${LIMITS.CAMPAIGN_NAME_MAX} characters.`),
    dailyLimit: z.number().int("Daily limit must be a whole number.").min(1, "Daily limit must be at least 1.").max(50, "Daily limit must be at most 50.").optional().default(25),
    gapMinSeconds: z.number().int("Min gap must be a whole number.").min(60, "Min gap must be at least 60 seconds.").max(900, "Min gap must be at most 900 seconds.").optional().default(120),
    gapMaxSeconds: z.number().int("Max gap must be a whole number.").min(60, "Max gap must be at least 60 seconds.").max(1800, "Max gap must be at most 1800 seconds.").optional().default(300),
    perDomainGapSeconds: z.number().int("Domain gap must be a whole number.").min(30, "Domain gap must be at least 30 seconds.").max(900, "Domain gap must be at most 900 seconds.").optional().default(60),
    warmup: z.boolean().optional().default(true),
  })
  .strict()
  .refine((value) => value.gapMaxSeconds >= value.gapMinSeconds, {
    message: "Max gap must be at least the min gap.",
    path: ["gapMaxSeconds"],
  });

// Bulk paste import. 5000 rows of about 100 chars fit well inside this cap.
export const importSchema = z
  .object({
    text: z
      .string()
      .min(1, "Paste at least one email.")
      .max(600000, "Paste is too large. Split it into smaller parts."),
  })
  .strict();

// Test send trigger: 1 to 5 test mails per request.
export const testSendSchema = z
  .object({
    count: z.number().int("Count must be a whole number.").min(1, "Count must be at least 1.").max(5, "Count must be at most 5.").optional().default(1),
  })
  .strict();

// Send trigger: queue up to 500 contacts per request.
export const sendSchema = z
  .object({
    limit: z
      .number()
      .int("Limit must be a whole number.")
      .min(1, "Limit must be at least 1.")
      .max(500, "Limit must be at most 500.")
      .optional()
      .default(100),
  })
  .strict();

// AI draft generation: queue up to 200 contacts per request.
export const generateSchema = z
  .object({
    limit: z
      .number()
      .int("Limit must be a whole number.")
      .min(1, "Limit must be at least 1.")
      .max(200, "Limit must be at most 200.")
      .optional()
      .default(50),
  })
  .strict();

// Manual edit of a draft before approve.
export const messageEditSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(1, "Subject is required.")
      .max(120, "Subject must be at most 120 characters.")
      .refine((value) => !/[\r\n]/.test(value), "Subject must be one line."),
    body: z
      .string()
      .trim()
      .min(1, "Body is required.")
      .max(5000, "Body must be at most 5000 characters.")
      .refine((value) => !value.includes("\r"), "Body has a broken line break."),
  })
  .strict();

// Phase 7: reply label update and follow-up stop.
export const replyLabelSchema = z.enum([
  REPLY_LABELS.INTERESTED,
  REPLY_LABELS.NOT_NOW,
  REPLY_LABELS.NO,
  REPLY_LABELS.AUTO_REPLY,
  REPLY_LABELS.UNCLEAR,
]);

export const replyUpdateSchema = z
  .object({
    label: replyLabelSchema,
  })
  .strict();

export const replyListSchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(LIMITS.PAGE_SIZE_MAX)
      .default(LIMITS.PAGE_SIZE_DEFAULT),
    cursor: z.string().uuid().optional(),
    label: replyLabelSchema.optional(),
  })
  .strict();

export const followUpStopSchema = z
  .object({
    stop: z.literal(true),
  })
  .strict();

// Account delete confirm step: type DELETE and enter the current password.
export const deleteAccountSchema = z
  .object({
    confirm: z
      .string()
      .trim()
      .refine((value) => value === "DELETE", "Type DELETE to confirm."),
    password: z
      .string()
      .min(1, "Password is required.")
      .max(LIMITS.PASSWORD_MAX, "Password is too long."),
  })
  .strict();

// Small helper for API routes: parse with a schema, return data or a field map.
export function parseInput(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return { data: result.data, fields: null };
  const fields = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "_";
    if (!fields[key]) fields[key] = issue.message;
  }
  return { data: null, fields };
}
