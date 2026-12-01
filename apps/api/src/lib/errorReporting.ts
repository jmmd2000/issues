import * as Sentry from "@sentry/node";
import { DrizzleQueryError } from "drizzle-orm";
import { getEnv } from "./env";

const REDACTED = "[redacted]";

/**
 * Collects the values of every failed query in an error and its causes.
 * @param error The error that was reported
 * @returns Each query value as text
 */
function findQueryValues(error: unknown): string[] {
  const values: string[] = [];
  let current = error;
  while (current instanceof Error) {
    if (current instanceof DrizzleQueryError) {
      for (const param of current.params) {
        values.push(typeof param === "object" && param !== null ? JSON.stringify(param) : String(param));
      }
    }
    current = current.cause;
  }
  return values;
}

/**
 * Removes query values from an error message. A failed query message loses its params line.
 * Any other message, such as the database's own, has each query value replaced.
 * @param message The error message
 * @param queryValues The values to remove
 * @returns The message without the values
 */
function removeQueryValues(message: string, queryValues: string[]): string {
  const paramsStart = message.indexOf("\nparams: ");
  if (message.startsWith("Failed query: ") && paramsStart !== -1) return message.slice(0, paramsStart);

  let cleaned = message;
  for (const value of queryValues) {
    if (value) cleaned = cleaned.replaceAll(value, REDACTED);
  }
  return cleaned;
}

/**
 * Removes request data and query values from an event before it is sent.
 * @param event The event the SDK built
 * @param hint Holds the original error
 * @returns The event to send
 */
function cleanEvent(event: Sentry.ErrorEvent, hint: Sentry.EventHint): Sentry.ErrorEvent {
  if (!event.exception) return { ...event, request: undefined };

  const queryValues = findQueryValues(hint.originalException);
  const exceptions = event.exception.values?.map(exception => {
    if (exception.value === undefined) return exception;
    return { ...exception, value: removeQueryValues(exception.value, queryValues) };
  });
  return { ...event, request: undefined, exception: { ...event.exception, values: exceptions } };
}

/**
 * Builds the SDK options. Only the integrations listed here run, so the SDK never collects
 * request data such as cookies, headers, bodies or query strings by itself. The default
 * integrations would collect it, so they stay off. beforeSend drops any that arrives anyway,
 * and removes the values of a failed query.
 * @param dsn Where GlitchTip takes events
 * @param environment Where the events come from, such as production
 * @param release The commit the running image was built from
 * @returns The options to pass to `Sentry.init`
 */
export function buildErrorReportingOptions(dsn: string, environment: string, release: string): Sentry.NodeOptions {
  return {
    dsn,
    environment,
    release,
    defaultIntegrations: false,
    integrations: [
      Sentry.linkedErrorsIntegration(),
      Sentry.onUncaughtExceptionIntegration(),
      // "strict" keeps Node's own behaviour: an unhandled rejection stops the process
      Sentry.onUnhandledRejectionIntegration({ mode: "strict" }),
    ],
    beforeSend: cleanEvent,
  };
}

/** Starts error reporting. Does nothing unless GLITCHTIP_DSN is set. */
export function startErrorReporting(): void {
  const { GLITCHTIP_DSN: dsn, GLITCHTIP_ENVIRONMENT: environment, GIT_SHA: release } = getEnv();
  if (!dsn || !environment) return;
  Sentry.init(buildErrorReportingOptions(dsn, environment, release));
}

/**
 * Sends an error to GlitchTip. Does nothing when reporting is off.
 * @param error The error to send
 * @param tags Values to search by in GlitchTip, such as the HTTP method and path
 */
export function reportError(error: unknown, tags: Record<string, string> = {}): void {
  Sentry.captureException(error, { tags });
}
