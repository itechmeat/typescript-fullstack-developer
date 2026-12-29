export interface Seat {
  readonly id: string;
  readonly status: "free" | "held" | "sold";
  readonly buyer: string | null;
  readonly heldAt: number | null;
}

/** Each method is one statement on the table `seats`. */
export interface SeatStore {
  /** UPDATE seats SET status='held', buyer=$2, held_at=$3 WHERE id=$1 AND status='free' */
  hold(id: string, buyer: string, now: number): Promise<boolean>;
  /** SELECT * FROM seats WHERE id=$1 */
  read(id: string): Promise<Seat | undefined>;
  /** UPDATE seats SET status='sold', buyer=$2 WHERE id=$1 */
  sell(id: string, buyer: string): Promise<void>;
  /** UPDATE seats SET status='free', buyer=NULL, held_at=NULL WHERE status='held' AND held_at < $1 */
  releaseHeldBefore(time: number): Promise<void>;
}
