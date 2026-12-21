/** Where a run's time goes: each setup phase, and every step slower than a threshold. */

export type Clock = () => number;

export class Timings {
  private readonly phases: { label: string; ms: number }[] = [];

  constructor(private readonly now: Clock = () => performance.now()) {}

  /** Runs `work` and records how long it took under `label`, even when it throws. */
  async time<T>(label: string, work: () => Promise<T>): Promise<T> {
    const start = this.now();
    try {
      return await work();
    } finally {
      this.phases.push({ label, ms: this.now() - start });
    }
  }

  get totalMs() {
    return this.phases.reduce((sum, phase) => sum + phase.ms, 0);
  }

  /** `setup 74.2s: reset 52.0s · app 2.1s · ...`, slowest first. */
  summary(title: string): string {
    const parts = [...this.phases]
      .sort((a, b) => b.ms - a.ms)
      .map((phase) => `${phase.label} ${seconds(phase.ms)}`);
    return `${title} ${seconds(this.totalMs)}: ${parts.join(' · ')}`;
  }
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** A line for a step slower than `thresholdMs`, or nothing for a quick one. */
export function slowStep(text: string, ms: number, thresholdMs: number): string | undefined {
  return ms >= thresholdMs ? `  ⏱ ${seconds(ms).padStart(6)}  ${text}` : undefined;
}
