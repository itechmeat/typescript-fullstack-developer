# Domain modelling

Read this when naming things, deciding where a module ends, designing the
types of a business rule, or when the same concept shows up under two
names.

The TypeScript patterns used here (unions with a tag, branded types,
closed sets, readonly data) are described in
[../typescript/type-design.md](../typescript/type-design.md) and
[../formal-verification/type-level.md](../formal-verification/type-level.md).
This file says what to model; those say how to write it.

## Contents

- One language
- Contexts and their borders
- The building blocks
- Invariants live in operations
- States and lifecycles
- Pure core, effects at the edge
- Drafts and committed data
- Between contexts
- How much modelling a task needs
- Mistakes

## One language

The people who own the problem use certain words. Those words, with the
meanings they give them, are the names in the specification, in the
types, in the functions, in the database and in the messages. This is the
single most useful thing the method does: a model described in clear,
consistent words is half built, and an agent given those words stops
inventing its own.

- Keep a glossary per context: `templates/methodology/glossary.md`. A
  word, one sentence of meaning, what it is not, the name it has in code.
- A new concept gets its word in the glossary before it gets a type.
- One word per concept, one concept per word. When the code says
  `customer`, `client` and `account` for one thing, pick the word of the
  domain and rename. When one word means two things, there are two
  concepts, or two contexts.
- No technical word stands in for a domain word: not `data`, `item`,
  `record`, `manager`, `info`, `payload`.
- Verbs matter as much as nouns. An order is "placed", not "set to status
  2". The operation is called `placeOrder`.

## Contexts and their borders

A context is a part of the domain inside which every word has exactly one
meaning. "Product" in the catalogue (description, images) and "product"
in the warehouse (weight, shelf) are different models that share an
identifier.

- A context is a module with a door: a folder or a package with a public
  entry, its own types and its own glossary. Module rules:
  [../typescript/modules.md](../typescript/modules.md).
- Nothing reaches into the inside of another context. Contexts talk
  through the public entry: functions, and data shaped for the receiver.
- Do not share one large type between contexts to "avoid duplication".
  Each context keeps the fields it needs under its own meaning. Two small
  types that happen to look alike are cheaper than one type that two
  teams of rules pull in different directions.
- Find the borders by the language: where a word changes meaning, where
  a different group of people decides the rules, where data changes for
  different reasons.
- Start with few contexts. A border drawn too early in the wrong place
  costs more than a module that is split later.

## The building blocks

| Block | What it is | In TypeScript |
| --- | --- | --- |
| Value | Defined by its content, never changes, has no identity: money, a date range, an email address | A readonly type, often branded, with one parser that enforces its rule |
| Entity | Has an identity that stays while its content changes | A type with an id of a branded type |
| Aggregate | A cluster that changes as one unit and keeps its invariants: an order with its lines | A union of states, and functions that take a state and return the next state or a refusal |
| Domain event | A fact that happened, named in the past tense: `OrderPlaced` | A readonly type with a tag; a union for all events of an aggregate |
| Service | A rule that belongs to no single aggregate | A pure function over the values it needs |
| Repository | Loading and saving an aggregate as a whole | An interface declared by the domain, implemented at the edge |

- Values carry the small rules. Once `EmailAddress` or `Cents` exists as
  a type with a parser, every function that takes it is freed from
  checking. A `number` for money and a `string` for an id are where
  mix-ups come from.
- An aggregate is loaded and saved whole and is changed only through its
  own operations. Other code holds its id, not a reference into its
  inside.
- Keep aggregates small. An aggregate is the boundary of what must be
  consistent at every moment, not everything that is related.
- No classes are needed. Plain readonly data and functions model all of
  this, compose better and are easier to check with generated inputs.
  The full shape: `templates/methodology/aggregate.ts`.

## Invariants live in operations

An invariant is a rule that holds in every state: "the total equals the
sum of the lines". It is enforced in one place, the operations of the
aggregate. The types do not stop another module from building a state that
breaks it, so every change goes through an operation.

- An operation takes the current state and the input, and returns the
  next state or a refusal with a reason from a closed set. It does not
  throw for a business refusal.
- No setter, no public mutable field, no "update with a partial object".
  Each way of changing the aggregate is a named operation with its own
  rule.
- Write the invariants as one function over a state that returns the
  broken ones. The law in the test calls it after every generated step, and
  production code calls it on a state that comes from outside, such as a
  stored row.
- Invariants say that a state is legal, not that the operation did its job:
  one that loses a line can leave a legal state. So the law also compares
  each step with a simple model of its effect. Then it covers what would
  otherwise be a test per operation and case.
- List the invariants at the top of the module in a few numbered lines.
  They are the contract of the aggregate and the first thing a reader or
  an agent must see.

## States and lifecycles

A thing with a lifecycle is a union of states, each with exactly its own
data, and the transitions are the operations.

- An operation that is legal only in some states says so in its
  parameter type where that is practical, and returns a refusal
  otherwise.
- Draw the lifecycle as a table of state, operation, next state before
  writing it. A cell that nobody can fill is an open question for the
  specification.
- When several actors drive one lifecycle, or it must survive a crash, a
  retry or a duplicate message, types are not enough. That is a protocol
  and it gets a model:
  [../formal-verification/protocol-models.md](../formal-verification/protocol-models.md).

## Pure core, effects at the edge

The domain is pure functions over data. It does not read the clock,
generate identifiers, call the network or touch the database. Those enter
as parameters or through an interface the domain declares.

The shape of a use case is always the same three steps, kept apart:

1. Load what is needed (effect).
2. Decide: call the operations of the domain (pure).
3. Save and publish the result (effect).

This is what makes the domain checkable. A pure function can be run a
thousand times with generated inputs in milliseconds, and needs no mock.
Logic that is woven into I/O can only be tested through it, slowly, one
example at a time, and that is where large suites of example tests come
from.

## Drafts and committed data

Making illegal states unrepresentable applies to committed data, the
states the system promises to be in. Work in progress is different: a
form that a person is filling in is legitimately incomplete, and an
algorithm may pass through states that the final result may not have.

- Model the draft as its own type, loose where the work in progress is
  loose (`OrderDraft` with optional fields and text as typed).
- One function turns a draft into the committed type or into a list of
  problems. That function is the parser of this border.
- Do not force the strict type onto the draft, and do not loosen the
  strict type to fit the form.

## Between contexts

- Data that crosses from one context into another is translated at the
  border into the receiver's own types. The receiver does not adopt the
  sender's model.
- The same holds for every outside system: a payment provider, a legacy
  database, an API. A thin adapter turns its shapes and its vocabulary
  into the model, in one place, so the foreign words do not spread.
- A contract between contexts (the shape of an event, the signature of a
  call) is stated explicitly and changed additively.

## How much modelling a task needs

The vocabulary and the three-step shape of a use case pay off in every
project. The rest is for where the rules are: pricing, permissions,
scheduling, money, lifecycles.

A part of the system that only stores and returns what it is given has no
invariants to protect. Model it plainly: a schema at the border, a table,
no aggregates and no events. Building the full machinery around a form
that saves five fields is the speculative generality this skill warns
about.

## Mistakes

- Types named after tables or screens instead of after the concepts.
- An "anemic" model: types with only fields, and the rules scattered
  over handlers and services that each check a little.
- One model for everything: the same type for the database row, the API
  response, the form and the domain.
- Invariants checked in the handler "before saving", so that the next
  handler forgets them.
- A generic `update(id, partial)` that bypasses every rule.
- A formal-looking model of the wrong thing. A model is checked against
  the people who own the problem and the specification, not only against
  the compiler.
