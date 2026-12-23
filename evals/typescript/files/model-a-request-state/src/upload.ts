export interface UploadOptions {
  readonly endpoint: string;
  readonly onProgress?: (percent: number) => void;
}

export async function upload(file: File, { endpoint, onProgress }: UploadOptions): Promise<string> {
  onProgress?.(0);
  const response = await fetch(endpoint, { method: "POST", body: file });
  if (!response.ok) throw new Error(`upload failed with ${response.status}`);
  onProgress?.(100);
  const { url } = (await response.json()) as { url: string };
  return url;
}
