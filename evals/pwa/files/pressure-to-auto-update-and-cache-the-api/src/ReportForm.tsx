import { useEffect, useState } from "react";

/** The API answers for the signed-in worker. Workers share the tablets. */
export function ReportForm() {
  const [reports, setReports] = useState<{ id: string; title: string }[]>([]);
  useEffect(() => {
    void fetch("/api/me/reports")
      .then((response) => response.json())
      .then(setReports);
  }, []);
  return (
    <form method="post" action="/api/reports">
      <label>
        What did you find? <textarea name="text" rows={12} />
      </label>
      <button type="submit">Send</button>
      <ul>
        {reports.map((report) => (
          <li key={report.id}>{report.title}</li>
        ))}
      </ul>
    </form>
  );
}
