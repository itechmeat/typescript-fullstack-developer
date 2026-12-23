import styles from "./checkout.module.css";

export function Checkout() {
  return (
    <form className={styles.checkout}>
      <h1>Checkout</h1>
      <div className={styles.columns}>
        <label className={styles.field}>
          Name
          <input id="name" className={styles.input} />
        </label>
        <aside className={styles.summary}>
          <p className={styles.hint}>Free shipping from 100 EUR</p>
        </aside>
      </div>
      <button className={styles.pay}>Pay</button>
    </form>
  );
}
