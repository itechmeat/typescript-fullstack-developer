# Authorization: roles, records and tenants

Read this when a route reads or changes something that belongs to somebody,
when adding a role, or when customers share one database. The laws and the
faults named here were run; the behaviour of the organization plugin was run
on Better Auth 1.7.32.

## Contents

- Roles are not enough
- One policy
- Where it is asked
- 404 or 403
- Tenants
- The active organization is not a right
- The organization plugin
- The policy on the page
- The laws
- Support staff and background jobs
- Mistakes agents make

## Roles are not enough

"Is this user an admin?" has no answer without "of what?". Every decision
has three parts: the actor, the action, the record. A check of the role
alone lets the admin of one customer edit the records of another. It is the
most common hole in applications (broken access control leads the OWASP
list), and no scanner finds it: the answer is a correct 200.

## One policy

`policy.ts` has one pure function:

```ts
can(actor, "document.update", { organizationId, authorId }): boolean
decisionOn(actor, "document.delete", target): "allowed" | "needs-second-factor" | "refused"
```

`can` is `decisionOn(...) === "allowed"`. The third answer is for actions in
`NEEDS_TWO_FACTORS`: the role allows it, and this session has shown one factor only
([passkeys-and-two-factor.md](passkeys-and-two-factor.md)). `actor.assurance` is an
input like the memberships, so the laws generate it.

1. **It refuses by default.** Not a member: no. Unknown role: no. The table
   has a cell for each action and role, and the compiler demands it, so a
   new action cannot be forgotten.
2. **The tenant is asked first and once.** No rule can leave it out.
3. **It imports nothing**, does no request and reads no clock. So it can be
   tested with thousands of generated cases and used by the page.
4. **Actions, not screens:** `document.delete`, not `canSeeTrashIcon`.
5. Add a condition (author, state of the record) as another field of
   `Target`. If the rules outgrow a table, keep the function and change what
   is inside it. A policy language or a service is for rules that people
   outside the code base must edit.

## Where it is asked

At the point of access, after the record was loaded and before anything is
done with it:

```ts
const document = store.get(organizationId, id);
if (document === undefined || !can(actor, "document.read", document))
  throw notFoundError("Document");
if (!can(actor, action, document)) throw new ApiError(403, "forbidden", "...");
```

An action in `NEEDS_TWO_FACTORS` asks `decisionOn` instead, so that a missing second
factor gets its own code ([passkeys-and-two-factor.md](passkeys-and-two-factor.md)).

1. A middleware for a group of routes cannot do it: it does not have the
   record.
2. The actor is read for each request (`actor.ts`). Rights inside a session
   or a token are as old as the sign-in: a removed member keeps them.
3. The author of a new record is `c.var.user.id`. A field `authorId` in the
   body is refused by the schema.
4. Lists are filtered in the query, never after it: a filter in the code
   breaks the paging and leaks the total.
5. A record found through another one is a record too. A comment, a file and
   an export each ask.

## 404 or 403

| The caller | Answer |
| --- | --- |
| May not know that the record exists | 404, the same body as for an id that never was |
| May read it, but not do this | 403 `forbidden` |
| May do it, but this session has shown only one factor | 403 `two_factor_required` |
| Is not signed in | 401 |

Otherwise ids can be tried until the answer changes from 404 to 403.

## Tenants

1. Every table with data of a customer has `organization_id`, not null, with
   an index that starts with it. Also the tables that could reach it by a
   join.
2. Every function of the store takes the organization as its first argument
   and has it in the `WHERE`. A route that forgets the policy then finds
   nothing, instead of the record of somebody else.
3. The organization is in the address:
   `/api/organizations/:organizationId/documents`. A shared link means the
   same for both people, and two tabs may show two customers.
4. A unique rule includes it: `unique(organization_id, slug)`. Without it an
   error "taken" tells about another customer.
5. Keys of caches, names of files and channels of messages carry it too.

Postgres can also enforce it in the database (row-level security). It is a
second wall and does not replace the policy. SQLite has no such thing.

## The active organization is not a right

The plugin keeps `activeOrganizationId` in the session. It is what the page
last chose. After the user was removed from that organization the value
**stays** (checked). A query that filters by it, without a look at the
membership, serves a former employee until the session ends. The audit
asks about each read of it, except one that is compared with the organization
of the membership table.

## The organization plugin

It brings the tables, invitations and endpoints for members. Checked:

1. The creator of an organization becomes its `owner`.
2. Somebody who is not a member gets 403 from its endpoints for members.
3. An invitation is bound to an address: another user cannot accept it. An
   unverified account with that address can, by default;
   `requireEmailVerificationOnInvitation: true` closes it.
4. Several roles of one member are one text, `"admin,member"`. `actor.ts`
   splits it and drops roles the policy does not know.
5. Nothing in the table stops two memberships of one user in one
   organization. The index is in [server-setup.md](server-setup.md).

The plugin has its own table of permissions for its own endpoints. Do not
write the rules of your records there: they would live in two places, and
its check needs a call to the database for what a pure function answers.

By default any user may create organizations. Where a customer is created by
a contract, set `allowUserToCreateOrganization` (read).

## The policy on the page

The page gets `memberships` with the session and asks the same function:

```tsx
const mayDelete = useCan("document.delete", document);
```

1. It hides what the user cannot use. It protects nothing. An action that only
   waits for the second factor stays visible: `useCan` hides what is `refused`,
   and the answer 403 `two_factor_required` leads to a new sign-in.
2. Copy `policy.ts` from the server, or better: put it into a package that
   both use. Two versions show a button that answers 403.
3. The page can be out of date. Handle the 403 where the button is.
4. `requirePermission` in `beforeLoad` keeps a user off a page that would
   only show refusals.

## The laws

`policy.test.ts` holds them for generated users, records and actions:

| Law | Says |
| --- | --- |
| Tenant | Who is no member of the organization of a record may do nothing with it |
| Independence | Memberships in other organizations change no answer |
| Read | Who may change a record may read it |
| Member | A plain member changes only what they wrote |
| Assurance | A session with one factor is never allowed an action of `NEEDS_TWO_FACTORS`, and a second factor never adds a right that the role does not give |

Each law also runs on a policy with a seeded fault and must reject it. A law
that never fails proves nothing: with three organizations and three users
the generated pairs meet often; with random ids they never would.

The policy can be right and a route forget to ask. So
`subject-document-routes.test.ts` sends each request of the resource as each
user for each record over HTTP and compares with the policy. It was seen to
fail with the check removed from the route, and with the organization
removed from the `WHERE`. For the second fault the caller must belong to
both organizations: otherwise the policy hides the fault of the store.

Add every new route to its table `REQUESTS`.

## Support staff and background jobs

1. Access of your own staff to a customer is an action of the policy with a
   reason and an end, and every use is an event in the log. Not a role that
   passes everything.
2. The admin plugin of the library can sign in as another user. If you use
   it, the session says so (`impersonatedBy`, read); show it on the page and
   refuse dangerous steps.
3. A job has no session. It carries the organization and the user who caused
   it, and calls the same store and the same policy.

## Mistakes agents make

1. `if (user.role === "admin")` in a route.
2. Loading by id alone, `where(eq(documents.id, id))`, because "the page
   only links to own records".
3. Taking `organizationId` from the body and never comparing it.
4. A check in the list and none in the detail, the export or the download.
5. Testing that the owner can, and never that a stranger cannot.
6. A UUID as protection. Ids are in links, logs and screenshots.
