import { apiErrorMessage, type ApiErrorCode } from "@/api";

/**
 * Everything that can go wrong talking to the cloud engine, as one error with a code the editor
 * can act on and a message written for a person. Codes from the service keep their names; the
 * others are problems that happen before or around the service (no network, no answer in time,
 * an answer that isn't what the contract promises, or the person cancelling).
 */
export type CloudErrorCode =
  ApiErrorCode | "network" | "timed_out" | "aborted" | "prepare_failed" | "unexpected_response";

const REASSURANCE = /current edits remain safe/;
const REASSURANCE_SENTENCE = "Your current edits remain safe.";

const LOCAL_MESSAGES = {
  network:
    "Couldn't reach the cloud engine. Check your connection and try again. Your current edits remain safe.",
  timed_out:
    "The cloud engine took too long. Try again in a moment. Your current edits remain safe.",
  aborted: "Cancelled. Your current edits remain safe.",
  prepare_failed: "Pictoe couldn't prepare this photo to send. Your current edits remain safe.",
  unexpected_response:
    "The cloud engine sent something Pictoe couldn't understand. Try again later. Your current edits remain safe.",
} as const;

export class CloudError extends Error {
  readonly code: string;
  /** The HTTP status, when the error came from an answer. */
  readonly status: number | undefined;
  /** Seconds the service asked us to wait (`Retry-After`), when it did. */
  readonly retryAfterSecs: number | undefined;

  constructor(code: string, options: { status?: number; retryAfterSecs?: number } = {}) {
    super(CloudError.messageFor(code));
    this.name = "CloudError";
    this.code = code;
    this.status = options.status;
    this.retryAfterSecs = options.retryAfterSecs;
  }

  /**
   * A message for a person, never the server's own text, which the editor does not trust. Every
   * message says the person's edits are safe: whatever went wrong in the cloud, nothing they
   * have done is touched, and they should never wonder.
   */
  static messageFor(code: string): string {
    const message = Object.prototype.hasOwnProperty.call(LOCAL_MESSAGES, code)
      ? LOCAL_MESSAGES[code as keyof typeof LOCAL_MESSAGES]
      : apiErrorMessage(code);
    return REASSURANCE.test(message) ? message : `${message} ${REASSURANCE_SENTENCE}`;
  }

  get isCancellation(): boolean {
    return this.code === "aborted";
  }
}
