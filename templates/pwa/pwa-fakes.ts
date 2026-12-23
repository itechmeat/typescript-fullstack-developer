/**
 * Template: typed fakes of the browser objects the PWA templates take as
 * arguments, for the unit tests that run on Node. Place it at
 * src/test/pwa-fakes.ts (tsconfig.test.json checks it, the app program
 * leaves it out).
 *
 * Each fake is a real value of its DOM type, built by a class that
 * implements the interface, so a test needs no cast. A member a test does
 * not set throws when it is read: the code under test then fails loudly
 * instead of running on a made-up value.
 *
 * SUBJECT: add the members the project's own code reads.
 * Reading: references/pwa/testing-and-quality.md
 */

const unused = (name: string): never => {
  throw new Error(`the fake does not provide ${name}`);
};

/** The `beforeinstallprompt` event of Chromium, with its prompt counted. */
export class FakeInstallPromptEvent extends Event implements BeforeInstallPromptEvent {
  readonly platforms: readonly string[] = ["web"];
  readonly userChoice: BeforeInstallPromptEvent["userChoice"];
  prompts = 0;

  constructor(outcome: "accepted" | "dismissed") {
    super("beforeinstallprompt", { cancelable: true });
    this.userChoice = Promise.resolve({ outcome, platform: "web" });
  }

  async prompt(): Promise<void> {
    this.prompts += 1;
  }
}

/** A push subscription whose endpoint and keys the test chooses. */
export class FakePushSubscription implements PushSubscription {
  readonly endpoint: string;
  readonly expirationTime = null;
  readonly #keys: Readonly<Record<string, string>>;
  readonly #serverKey: ArrayBuffer | null;
  unsubscribed = false;

  constructor(
    endpoint: string,
    keys: Readonly<Record<string, string>> = { p256dh: "p", auth: "a" },
    serverKey: ArrayBuffer | null = null,
  ) {
    this.endpoint = endpoint;
    this.#serverKey = serverKey;
    this.#keys = keys;
  }

  get options(): PushSubscriptionOptions {
    return { applicationServerKey: this.#serverKey, userVisibleOnly: true };
  }

  getKey(): ArrayBuffer | null {
    return unused("PushSubscription.getKey");
  }

  toJSON(): PushSubscriptionJSON {
    return { endpoint: this.endpoint, expirationTime: null, keys: { ...this.#keys } };
  }

  async unsubscribe(): Promise<boolean> {
    this.unsubscribed = true;
    return true;
  }
}

/** A PushManager that holds at most one subscription and records subscribe(). */
export class FakePushManager implements PushManager {
  readonly subscribeCalls: PushSubscriptionOptionsInit[] = [];
  #current: PushSubscription | null;
  readonly #next: PushSubscription;

  /** `current` is the subscription that exists already; `next` is what subscribe() makes. */
  constructor(current: PushSubscription | null, next: PushSubscription) {
    this.#current = current;
    this.#next = next;
  }

  async getSubscription(): Promise<PushSubscription | null> {
    return this.#current;
  }

  async permissionState(): Promise<PermissionState> {
    return unused("PushManager.permissionState");
  }

  async subscribe(options: PushSubscriptionOptionsInit = {}): Promise<PushSubscription> {
    this.subscribeCalls.push(options);
    this.#current = this.#next;
    return this.#next;
  }
}

/** Background Sync: the tags registered so far. */
export class FakeSyncManager implements SyncManager {
  readonly tags: string[] = [];

  async register(tag: string): Promise<void> {
    this.tags.push(tag);
  }

  async getTags(): Promise<string[]> {
    return [...this.tags];
  }
}

/** A service worker of a registration; only its presence is read. */
export class FakeServiceWorker extends EventTarget implements ServiceWorker {
  onstatechange: ServiceWorker["onstatechange"] = null;
  onerror: ServiceWorker["onerror"] = null;
  readonly scriptURL: string;
  readonly state: ServiceWorkerState;

  constructor(scriptURL = "/sw.js", state: ServiceWorkerState = "installing") {
    super();
    this.scriptURL = scriptURL;
    this.state = state;
  }

  postMessage(): void {
    unused("ServiceWorker.postMessage");
  }
}

export interface FakeRegistrationParts {
  readonly installing?: ServiceWorker | null;
  readonly pushManager?: PushManager;
  readonly sync?: SyncManager;
}

/**
 * A service worker registration. update() is counted; pushManager and sync
 * are present only when the test passes them (sync is missing outside
 * Chromium, so leaving it out is the other browsers).
 */
export class FakeRegistration extends EventTarget implements ServiceWorkerRegistration {
  readonly active: ServiceWorker | null = null;
  readonly waiting: ServiceWorker | null = null;
  readonly installing: ServiceWorker | null;
  readonly scope = "/";
  readonly updateViaCache: ServiceWorkerUpdateViaCache = "imports";
  readonly sync?: SyncManager;
  onupdatefound: ServiceWorkerRegistration["onupdatefound"] = null;
  updates = 0;
  readonly #pushManager: PushManager | undefined;

  constructor(parts: FakeRegistrationParts = {}) {
    super();
    this.installing = parts.installing ?? null;
    this.#pushManager = parts.pushManager;
    if (parts.sync !== undefined) this.sync = parts.sync;
  }

  get pushManager(): PushManager {
    return this.#pushManager ?? unused("ServiceWorkerRegistration.pushManager");
  }

  get cookies(): CookieStoreManager {
    return unused("ServiceWorkerRegistration.cookies");
  }

  get navigationPreload(): NavigationPreloadManager {
    return unused("ServiceWorkerRegistration.navigationPreload");
  }

  async getNotifications(): Promise<Notification[]> {
    return unused("ServiceWorkerRegistration.getNotifications");
  }

  async showNotification(): Promise<void> {
    unused("ServiceWorkerRegistration.showNotification");
  }

  async unregister(): Promise<boolean> {
    return unused("ServiceWorkerRegistration.unregister");
  }

  async update(): Promise<ServiceWorkerRegistration> {
    this.updates += 1;
    return this;
  }
}
