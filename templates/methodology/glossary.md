<!--
Template: the words of one context. One file per context, next to its
code. Delete this comment and the example rows.
Reading: references/methodology/domain-modeling.md
-->

# Glossary: <context>

<One sentence: what this context is responsible for.>

| Word         | Means                                                                                          | Is not                                                                           | In code      |
| ------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------ |
| Order        | A customer's request to buy the listed lines, from its opening to its delivery or cancellation | A cart (nothing is promised yet), an invoice (a document issued after placement) | `Order`      |
| Line         | One product with a quantity and the unit price agreed when it was added                        | A product (the catalogue owns that word)                                         | `OrderLine`  |
| Place (verb) | The customer confirms the order. From this moment the lines cannot change                      | Pay, ship                                                                        | `placeOrder` |
| Refusal      | The reason an operation was not carried out, from a fixed list                                 | An error (a defect of the system)                                                | `Refusal`    |

## Rules for this file

- A new concept gets a row here before it gets a name in code.
- One word per concept. When two words are in use, pick the one the
  people who own the problem use, and rename the other in code.
- When a word means something else in another context, say so in the
  column "Is not" and name that context.
