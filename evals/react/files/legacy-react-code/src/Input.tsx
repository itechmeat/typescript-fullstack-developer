import { forwardRef, type InputHTMLAttributes } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  size?: number;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ label, ...rest }, ref) => (
  <label>
    {label}
    <input ref={ref} {...rest} />
  </label>
));

(Input as any).defaultProps = { type: "text", size: 30 };
