export interface ExportStore {
  readonly rows: () => Promise<readonly string[]>;
  readonly upload: (name: string, body: string) => Promise<void>;
}

export async function runExport(store: ExportStore, day: string): Promise<void> {
  const rows = await store.rows();
  await store.upload(`export-${day}.csv`, rows.join("\n"));
}
