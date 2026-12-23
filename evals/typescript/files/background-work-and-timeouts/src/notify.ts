export interface Subscriber {
  readonly id: string;
  readonly url: string;
}

export function notifyAll(
  subscribers: readonly Subscriber[],
  event: { readonly type: string },
): void {
  subscribers.forEach(async (subscriber) => {
    await fetch(subscriber.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    });
  });
}
