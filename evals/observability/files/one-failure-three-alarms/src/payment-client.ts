import { log } from "./log.ts";

export type Send = (path: string, body: unknown) => Promise<Response>;

export async function charge(send: Send, orderId: string, cents: number): Promise<string> {
  try {
    const response = await send("/charges", { orderId, cents });
    if (!response.ok) throw new Error(`provider answered ${response.status}`);
    const body = (await response.json()) as { id: string };
    return body.id;
  } catch (error) {
    log.error("charge failed", { error: (error as Error).message });
    throw error;
  }
}
