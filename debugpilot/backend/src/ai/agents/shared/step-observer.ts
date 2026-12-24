/** Is told when a step of a job has been completed in the worker. */
export abstract class StepObserver {
  /** Never throws. */
  abstract completed(debugJobId: string): Promise<void>;
}
