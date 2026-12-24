import { UnrecoverableError } from 'bullmq';

/** A temporary problem; the job is retried. The message is safe to store. */
export class CheckoutError extends Error {}

/**
 * Trying again cannot help, so BullMQ fails the job at once. The message is
 * safe to store.
 */
export class PermanentCheckoutError extends UnrecoverableError {}
