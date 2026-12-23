import { useState } from "react";

export function Settings() {
  const [emails, setEmails] = useState(false);
  const [language, setLanguage] = useState("en");

  return (
    <form>
      <label>
        <input
          type="checkbox"
          checked={emails}
          onChange={(event) => setEmails(event.target.checked)}
        />
        Send me emails
      </label>
      <label>
        Language
        <select value={language} onChange={(event) => setLanguage(event.target.value)}>
          <option value="en">English</option>
          <option value="de">Deutsch</option>
        </select>
      </label>
      <button type="submit">Save</button>
    </form>
  );
}
