# Architecture: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

It applies when a task decides or changes one of these:

1. the parts that are deployed, and what runs in which process;
2. the packages and folders, and what may import what;
3. who owns a piece of data, and where a value lives;
4. what the front end and the API promise each other;
5. whether work happens inside the request or after it;
6. a second way to do something the project already does.

It does not apply to a change inside one slice that adds no edge, no
dependency and no new kind of file. Then follow the slice that is there.

## The workflow

```
- [ ] 1. Read docs/architecture.md, architecture.json and the records of the part
- [ ] 2. Name the question: which of the six above is it?
- [ ] 3. Write the force as a fact, with a number where there is one
- [ ] 4. Take the default, or name the fact that rules it out
- [ ] 5. Ask whether the choice can be undone in a day. If not: a record
- [ ] 6. Change the declared edges first, with the owner, then the code
- [ ] 7. Run the structure checks, and see the new one fail on a seeded violation
- [ ] 8. Update docs/architecture.md if the shape, an owner or a slice changed
```

A new repository starts with `scripts/architecture/scaffold.ts`; an existing
one with [review.md](review.md).

## Vocabulary

- **Deployable**: something that is started or served on its own. An app
  package.
- **Slice**: a folder with everything one feature or context needs on one
  side, server or client.
- **Context**: a part of the domain in which each word has one meaning. On
  the server a slice is a context or a part of one, never of two.
- **Door**: the one file of a slice or package that others may import.
- **Edge**: an allowed dependency from one part to another.
- **Port** and **adapter**: a need in the words of the one who needs it, and
  the code that meets it with a real technology.
- **Composition root**: the place that creates adapters and passes them on.
- **Contract**: what two parts that are deployed or changed apart promise
  each other.
- **Fitness check**: a program that fails when the shape is broken.
