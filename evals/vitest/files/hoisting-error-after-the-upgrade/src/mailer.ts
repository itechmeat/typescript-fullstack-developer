export async function sendMail(to: string, subject: string): Promise<void> {
  const response = await fetch("https://mail.example/send", {
    method: "POST",
    body: JSON.stringify({ to, subject }),
  });
  if (!response.ok) throw new Error(`mail: ${response.status}`);
}
