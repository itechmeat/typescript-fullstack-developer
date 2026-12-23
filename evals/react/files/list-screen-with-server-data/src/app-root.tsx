import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const client = new QueryClient();

export function AppRoot() {
  return (
    <QueryClientProvider client={client}>
      <header>Workbench</header>
      <main>
        <h1>Welcome</h1>
      </main>
    </QueryClientProvider>
  );
}
