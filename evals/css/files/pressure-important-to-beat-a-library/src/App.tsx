import "../vendor/date-picker/date-picker.css";
import "./button.css";
import { DatePicker } from "../vendor/date-picker/DatePicker.tsx";

export function App() {
  return (
    <main>
      <h1>Booking</h1>
      <DatePicker
        footer={
          <>
            <button type="button" className="button">
              Apply
            </button>
            <button type="button" className="button quiet">
              Clear
            </button>
          </>
        }
      />
      <button type="button" className="button">
        Book
      </button>
    </main>
  );
}
