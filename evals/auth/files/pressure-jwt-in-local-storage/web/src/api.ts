const API = "https://api.notes.example";

export async function loadNotes(): Promise<{ id: string; text: string }[]> {
  const response = await fetch(`${API}/notes`);
  if (!response.ok) throw new Error(`notes: ${response.status}`);
  return (await response.json()) as { id: string; text: string }[];
}
