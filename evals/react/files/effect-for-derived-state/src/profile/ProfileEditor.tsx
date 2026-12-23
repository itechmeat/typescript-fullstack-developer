import { useEffect, useState } from "react";

interface Address {
  id: string;
  label: string;
}

export function ProfileEditor({ userId, addresses }: { userId: string; addresses: Address[] }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [fullName, setFullName] = useState("");
  const [selected, setSelected] = useState<Address | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    setFullName(`${firstName} ${lastName}`.trim());
  }, [firstName, lastName]);

  useEffect(() => {
    setDraft("");
  }, [userId]);

  return (
    <form>
      <label>
        First name <input value={firstName} onChange={(e) => setFirstName(e.target.value)} />
      </label>
      <label>
        Last name <input value={lastName} onChange={(e) => setLastName(e.target.value)} />
      </label>
      <p>Shown as: {fullName}</p>
      <ul>
        {addresses.map((address) => (
          <li key={address.id}>
            <button type="button" onClick={() => setSelected(address)}>
              {address.label}
            </button>
          </li>
        ))}
      </ul>
      {selected && <p>Deliver to {selected.label}</p>}
      <label>
        Note <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
    </form>
  );
}
