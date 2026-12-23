import { useState } from "react";

const start = ["Budget 2026", "Travel plan", "Reading list"];

export function App() {
  const [documents, setDocuments] = useState(start);
  return (
    <>
      <header>
        <strong>Papers</strong>
        {/* Profile, Settings, Sign out */}
        <button type="button">Ada</button>
      </header>
      <main>
        <h1>Documents</h1>
        <ul>
          {documents.map((name) => (
            <li key={name}>
              {name}{" "}
              <button
                type="button"
                onClick={() => setDocuments(documents.filter((other) => other !== name))}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
