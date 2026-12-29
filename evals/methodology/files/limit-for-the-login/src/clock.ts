/** The time of the service, in seconds since 1970. Tests replace it. */
export const clock = { now: (): number => Date.now() / 1000 };
