export function Loading({ what }: { what: string }) {
  return <p role="status">Loading {what}</p>;
}

export function Failed({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div role="alert">
      <p>{error.message}</p>
      <button type="button" className="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}
