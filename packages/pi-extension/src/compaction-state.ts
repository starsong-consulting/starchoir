export class CompactionState {
  active = false;
  private signal?: AbortSignal;
  private abort = () => this.finish();
  request() { this.finish(); this.active = true; }
  begin(signal: AbortSignal) {
    this.finish(); if (signal.aborted) return;
    this.active = true; this.signal = signal; signal.addEventListener('abort', this.abort, { once: true });
  }
  finish() { this.signal?.removeEventListener('abort', this.abort); this.signal = undefined; this.active = false; }
}
