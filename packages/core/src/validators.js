import { z } from "zod";
import { LIMITS } from "./constants.js";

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
