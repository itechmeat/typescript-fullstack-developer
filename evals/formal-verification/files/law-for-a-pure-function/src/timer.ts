export interface Timer {
  readonly label: string;
  readonly milliseconds: number;
}

export function startTimer(timer: Timer, done: (label: string) => void): () => void {
  const handle = setTimeout(() => done(timer.label), timer.milliseconds);
  return () => clearTimeout(handle);
}
