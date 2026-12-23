/**
 * Template: a form of Base UI `Form` and the Field parts, validated by native
 * constraints first and by a Zod schema on submit, tested in a real browser.
 *
 * Reading: references/shadcn-base-ui/forms.md
 */
import { Form } from "@base-ui/react/form";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import { z } from "zod";

// SUBJECT: the global stylesheet of the topic css (templates/css/global.css),
// here at src/styles/ with the components at src/components/ui/<name>/.
import "../../../styles/global.css";
import { Button } from "../button/index.ts";
import { toFormErrors, type FormErrors } from "../form-errors.ts";
import { Field, FieldControl, FieldDescription, FieldError, FieldLabel } from "./index.ts";

// SUBJECT -------------------------------------------------------------------

const invite = z.object({
  email: z.email("Enter an email address"),
  team: z.string().trim().min(2, "A team name has at least 2 characters"),
});
type Invite = z.infer<typeof invite>;

function InviteForm({ onInvite }: { readonly onInvite: (value: Invite) => void }) {
  const [errors, setErrors] = useState<FormErrors>({});
  return (
    <Form
      errors={errors}
      onFormSubmit={(values) => {
        const parsed = invite.safeParse(values);
        if (!parsed.success) {
          setErrors(toFormErrors(parsed.error).fieldErrors);
          return;
        }
        setErrors({});
        onInvite(parsed.data);
      }}
    >
      <Field name="email">
        <FieldLabel>Email</FieldLabel>
        <FieldControl type="email" required />
        <FieldDescription>The invitation goes to this address.</FieldDescription>
        {/* One error part without `match`: it shows the browser's message for a native
            constraint and the schema's message from <Form errors>. */}
        <FieldError />
      </Field>
      <Field name="team">
        <FieldLabel>Team</FieldLabel>
        <FieldControl />
        <FieldError />
      </Field>
      <Button type="submit">Invite</Button>
    </Form>
  );
}

test("the label names the control and the description describes it", async () => {
  const screen = await render(<InviteForm onInvite={vi.fn()} />);

  await expect
    .element(screen.getByRole("textbox", { name: "Email" }))
    .toHaveAccessibleDescription("The invitation goes to this address.");
});

test("a native constraint refuses first and focus goes to the first invalid field", async () => {
  const onInvite = vi.fn();
  const screen = await render(<InviteForm onInvite={onInvite} />);
  const email = screen.getByRole("textbox", { name: "Email" });

  await screen.getByRole("button", { name: "Invite" }).click();

  await expect.element(email).toHaveAttribute("aria-invalid", "true");
  await expect.element(email).toHaveFocus();
  // The browser writes the message in its own language, so the test checks only
  // that a message joined the description of the control.
  await expect
    .element(email)
    .toHaveAccessibleDescription(/^The invitation goes to this address\.\s*\S+/);
  expect(onInvite).not.toHaveBeenCalled();
});

test("a schema refusal shows under its field and clears when the value changes", async () => {
  const onInvite = vi.fn();
  const screen = await render(<InviteForm onInvite={onInvite} />);
  const team = screen.getByRole("textbox", { name: "Team" });

  const borderBefore = getComputedStyle(team.element()).borderColor;
  await screen.getByRole("textbox", { name: "Email" }).fill("a@example.com");
  await team.fill(" O ");
  await screen.getByRole("button", { name: "Invite" }).click();

  const message = screen.getByText("A team name has at least 2 characters");
  await expect.element(message).toBeVisible();
  await expect.element(team).toHaveAttribute("aria-invalid", "true");
  await expect.element(team).toHaveAccessibleDescription("A team name has at least 2 characters");
  await vi.waitFor(() => {
    const border = getComputedStyle(team.element()).borderColor;
    expect(border).not.toBe(borderBefore);
    expect(border).toBe(getComputedStyle(message.element()).color);
  });
  expect(onInvite).not.toHaveBeenCalled();

  await team.fill("Ops");
  await expect.element(message).not.toBeInTheDocument();
});

test("valid values reach the handler parsed by the schema", async () => {
  const onInvite = vi.fn();
  const screen = await render(<InviteForm onInvite={onInvite} />);

  await screen.getByRole("textbox", { name: "Email" }).fill("a@example.com");
  await screen.getByRole("textbox", { name: "Team" }).fill("  Ops  ");
  await screen.getByRole("button", { name: "Invite" }).click();

  await vi.waitFor(() =>
    expect(onInvite).toHaveBeenCalledExactlyOnceWith({ email: "a@example.com", team: "Ops" }),
  );
});
