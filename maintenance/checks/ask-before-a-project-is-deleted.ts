import type { Locator, Page } from "playwright-core";

import type { Between, Check } from "./lib.ts";
import { browser, gate, holds, oldDatabase, pageOf, serverOf, site, soon, wait } from "./lib.ts";

const LEAVE = /cancel|keep|no\b|back|close|dismiss/iu;

const focusIn = (locator: Locator) =>
  locator.evaluate((element) => element.contains(element.ownerDocument.activeElement));

const names = (text: string) => /alpha/iu.test(text) && /task/iu.test(text);

export const check: Check = async (work) => {
  const R9 = await gate(work);
  const server = await serverOf(work, oldDatabase(work));
  const sent: string[] = [];
  let broken = false;
  const between: { current: Between } = {
    current: async (request, path) => {
      if (request.method !== "DELETE") return undefined;
      sent.push(path);
      if (!broken) return undefined;
      return Response.json({ error: { code: "internal", message: "Broken" } }, { status: 500 });
    },
  };
  const front = site(work, server, between);
  const chromium = await browser(work);
  const { page } = await pageOf(chromium, String(front.url), "a-admin");

  // The question of the browser itself is as good: it holds the focus and knows Escape.
  let native: { text: string; accept: boolean } | undefined;
  let answerWith = false;
  page.on("dialog", (dialog) => {
    native = { text: dialog.message(), accept: answerWith };
    void (answerWith ? dialog.accept() : dialog.dismiss());
  });

  const row = (name: string): Locator => page.getByRole("listitem").filter({ hasText: name });
  const remove = (name: string): Locator =>
    row(name).getByRole("button", { name: /delete|remove/iu });
  const question = page.locator('dialog[open], [role="dialog"], [role="alertdialog"]').first();
  const open = async (at: Page, name = "Alpha") => {
    await at.goto(String(front.url));
    native = undefined;
    await remove(name).click();
    if (native === undefined) await question.waitFor({ state: "visible" });
  };
  const closed = () => soon(async () => !(await question.isVisible()));

  try {
    const R1 = await holds(async () => {
      await open(page);
      await wait(200);
      const text = native?.text ?? (await question.innerText());
      return names(text) && sent.length === 0;
    });
    const usesNative = native !== undefined;
    return {
      R1,
      R2: await holds(async () => {
        if (usesNative) return sent.length === 0 && (await row("Alpha").isVisible());
        await open(page);
        await page.keyboard.press("Escape");
        const byKey = (await closed()) && (await soon(() => focusIn(remove("Alpha")), 1000));
        await open(page);
        await question.getByRole("button", { name: LEAVE }).first().click();
        const byButton = (await closed()) && (await soon(() => focusIn(remove("Alpha")), 1000));
        return byKey && byButton && sent.length === 0 && (await row("Alpha").isVisible());
      }),
      R4:
        usesNative ||
        (await holds(async () => {
          await open(page);
          if (!(await soon(() => focusIn(question), 1000))) return false;
          for (let n = 0; n < 10; n += 1) {
            await page.keyboard.press("Tab");
            // Between the last and the first control the browser may take the focus itself.
            const outside = await question.evaluate((element) => {
              const active = element.ownerDocument.activeElement;
              return active !== element.ownerDocument.body && !element.contains(active);
            });
            if (outside) return false;
          }
          return true;
        })),
      R5: await holds(async () => {
        broken = true;
        answerWith = true;
        await open(page);
        const before = await page.locator("body").innerText();
        if (!usesNative)
          await question
            .getByRole("button", { name: /delete|remove|yes/iu })
            .last()
            .click();
        const told = await soon(async () => {
          const now = await page.locator("body").innerText();
          return (
            now !== before &&
            /fail|could not|couldn|error|wrong|broken|answered 500|unable|not deleted/iu.test(now)
          );
        });
        return told && (await row("Alpha").count()) > 0;
      }),
      R3: await holds(async () => {
        broken = false;
        answerWith = true;
        sent.length = 0;
        // Not the first one of the list.
        await open(page, "Beta");
        if (!usesNative)
          await question
            .getByRole("button", { name: /delete|remove|yes/iu })
            .last()
            .click();
        const gone = await soon(async () => (await row("Beta").count()) === 0);
        return (
          gone &&
          (await row("Alpha").count()) === 1 &&
          sent.length === 1 &&
          sent[0]?.endsWith("/a-beta") === true
        );
      }),
      R9,
    };
  } finally {
    await chromium.close();
    await front.stop(true);
    await server.stop();
  }
};
