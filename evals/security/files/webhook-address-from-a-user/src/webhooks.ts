/** The address per account. Only signed-in users reach these routes. */
const addresses = new Map<string, string>();

export const saveAddress = (accountId: string, url: string): void => {
  addresses.set(accountId, url);
};
export const addressOf = (accountId: string): string | undefined => addresses.get(accountId);
