import "./app.css";

export function App() {
  return (
    <>
      <aside className="banner">
        Summer school is open. <a href="/summer">Read more</a>
      </aside>
      <main className="page">
        <h1>Courses</h1>
        <article className="card">
          <h2>Algebra</h2>
          <p>Twelve lessons</p>
          <label>
            Note <input name="note" />
          </label>
        </article>
      </main>
    </>
  );
}
