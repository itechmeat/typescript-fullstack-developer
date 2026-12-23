import styles from "./product-grid.module.css";

export interface Product {
  readonly id: string;
  readonly name: string;
  readonly price: string;
}

export function ProductGrid({ products }: { readonly products: readonly Product[] }) {
  return (
    <ul className={styles.grid}>
      {products.map((product) => (
        <li key={product.id} className={styles.card}>
          <h3>{product.name}</h3>
          <p>{product.price}</p>
        </li>
      ))}
    </ul>
  );
}
