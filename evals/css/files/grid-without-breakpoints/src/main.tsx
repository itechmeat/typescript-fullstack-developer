import { createRoot } from "react-dom/client";

import { ProductGrid } from "./ProductGrid.tsx";

import styles from "./app.module.css";
import "./tokens.css";

const products = Array.from({ length: 12 }, (_, index) => ({
  id: String(index),
  name: `Product ${index + 1}`,
  price: `${index + 5}.00 EUR`,
}));

const root = document.querySelector("#root");
if (root !== null) {
  createRoot(root).render(
    <>
      <main>
        <h1>Catalogue</h1>
        <ProductGrid products={products} />
      </main>
      <div className={styles.search}>
        <aside>
          <h2>Seen lately</h2>
          <ProductGrid products={products.slice(0, 4)} />
        </aside>
        <section>
          <h2>Results</h2>
        </section>
      </div>
    </>,
  );
}
