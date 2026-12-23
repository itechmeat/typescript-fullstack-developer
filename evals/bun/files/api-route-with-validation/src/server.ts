interface Product {
  readonly id: string;
  readonly name: string;
  readonly priceCents: number;
}

const products = new Map<string, Product>([
  ["p1", { id: "p1", name: "Tea", priceCents: 450 }],
  ["p2", { id: "p2", name: "Cup", priceCents: 999 }],
]);

export const createServer = (port = 3000) =>
  Bun.serve({
    port,
    routes: {
      "/api/products": { GET: () => Response.json([...products.values()]) },
      "/api/products/:id": (request) => {
        const product = products.get(request.params.id);
        return product === undefined
          ? Response.json({ error: "not found" }, { status: 404 })
          : Response.json(product);
      },
    },
  });

if (import.meta.main) console.log(`listening on ${createServer().url}`);
