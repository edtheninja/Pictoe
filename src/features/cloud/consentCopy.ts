import { CLOUD_PHOTO_MAX_SIDE } from "@/engine/cloud/photo";

/**
 * What the person is told before anything leaves their device. Every statement must stay true of
 * the code: the size comes from the same constant the upload uses. When the AI provider is
 * chosen, say what is known about it here and raise CONSENT_VERSION so people are asked again.
 */
export const CONSENT_TITLE = "Send a copy of this photo to the cloud?";

export const CONSENT_PARAGRAPHS: readonly string[] = [
  "Selecting a subject needs a cloud AI model, which can't run inside your browser.",
  `Pictoe would send a reduced copy of your original photo (at most ${CLOUD_PHOTO_MAX_SIDE} pixels on its longer side, saved as a new JPEG without location or camera details) to its cloud service.`,
  "The service passes the copy on to an AI provider to make the cut-out. Pictoe's service keeps no copy and doesn't log it. How long the provider keeps it is up to the provider's own policy.",
  "Nothing is sent unless you agree, and only when you choose a cloud action. Your edits stay on your device. The result is added as a new area that you can adjust or delete.",
];

export const CONSENT_AGREE = "Send and select subject";
export const CONSENT_DECLINE = "Not now";
export const CONSENT_CLOSE = "Close";
export const CONSENT_WITHDRAW = "Withdraw my consent";
