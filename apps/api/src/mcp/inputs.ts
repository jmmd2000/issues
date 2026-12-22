import { z } from "zod";
import { TICKET_REF_REGEX } from "@issues/shared";

export const projectKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2,6}$/)
  .transform(value => value.toUpperCase());

export const ticketRef = z.string().regex(TICKET_REF_REGEX);

export const statusSlug = z.string().trim().min(1).max(80);

export const labelName = z.string().trim().min(1).max(80);

export const assigneeName = z.string().trim().min(1).max(100);

export const ticketTitle = z.string().trim().min(1).max(200);

export const ticketDescription = z.string().max(50_000);

export const commentBody = z.string().trim().min(1).max(10_000);

export const attachmentFilename = z.string().trim().min(1).max(255);

/** Hints for a tool that only reads. Clients can run it without asking. */
export const READ_ONLY = { readOnlyHint: true } as const;

/** Hints for a tool that adds or changes data but never removes it. */
export const WRITES = { readOnlyHint: false, destructiveHint: false } as const;

/** Hints for a tool that removes data. Clients should ask before they run it. */
export const DELETES = { readOnlyHint: false, destructiveHint: true } as const;
