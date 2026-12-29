# Files and names from outside

Read this when a request names a file, uploads one or sends an archive.
Checked on Bun 1.5.0 and Hono 5.0.6.

## Contents

- Names
- The default
- Uploads
- Giving files out
- Archives
- Mistakes agents make

## Names

Each line was run:

1. `join("/srv/files", "../../etc/passwd")` is `/etc/passwd`, and
   `resolve("/srv/files", "/etc/passwd")` is too.
2. **Hono decodes a parameter:** `/files/..%2F..%2Fetc%2Fpasswd` gives
   `c.req.param("name")` the value `../../etc/passwd`. That a path has only
   one segment protects nothing.
3. **`path.startsWith(root)` accepts the neighbour:** `/srv/files-private/x`
   starts with `/srv/files`.
4. **No check of the text sees a symbolic link**, also not one to a file that
   does not exist yet: writing through it creates the file outside.

## The default

1. **The server makes the name.** Store the file under an id
   (`crypto.randomUUID()`), keep the name of the user as a column, and look
   the id up with the owner in the condition. Then no name from outside
   reaches the disk.
2. **Where a name must be used**, copy `templates/security/safe-path.ts`. It
   compares real paths, so it answers for `..`, absolute paths, neighbours and
   links. For reading take `fileInside`: it returns null for everything that is no
   regular file (missing, a folder, a name that is too long), and the caller answers 404. `pathInside` is for writing: it also returns the path of a folder or of a
   file that is not there yet.
3. Between the check and the use somebody could swap a folder for a link. In a
   folder where strangers can create links, names from outside have no place.

## Uploads

1. **Limit first:** size of the body (`references/hono/security.md`), number
   of files, sum per user.
2. **The type in the request is a claim.** Read the first bytes and accept a
   short list. For pictures, decode and encode again without the
   metadata, which names the place where a photo was taken: sharp and
   `Bun.Image` drop it, ImageMagick keeps it unless `-strip` is given (run).
3. **Store outside of the folder that is served**, or on another origin.
4. SVG and HTML are programs. Do not accept them, or give them out only as a
   download.
5. **An upload that goes straight to the storage** with a signed address passes no
   check of the server. The server chooses the key and signs for one key, a short
   time and one user. Afterwards it reads the real size and the first bytes from the
   storage, and only then marks the file as usable: until that moment nobody else gets
   its address. What the browser said about size and type stays a claim.

## Giving files out

`Content-Disposition: attachment`, the type from your list,
`X-Content-Type-Options: nosniff`. Build the file name of the header from the
id or encode it as `filename*=UTF-8''...`, with `encodeURIComponent` and `'`, `(`,
`)` and `*` encoded too; a line break or a quote in it breaks the header. Files that
belong to somebody need the policy of the topic `auth` on every request: an id
that is hard to guess is not a permission.

## Archives

1. **Entries have names from outside.** `Bun.Archive` wrote an entry
   `../esc.txt` inside the target folder (run with a tar file). Another
   library may not: test it with such an entry, or pass each name through
   `pathInside`.
2. **Take files and folders only.** An entry can also be a symbolic link, a
   hard link or a device. A link that the archive brings leads the next entry
   out of the folder, and the name of neither shows it. Refuse the whole
   archive with such an entry, before the first byte is written.
3. **A small archive can hold a huge file.** Count the bytes while unpacking
   and stop at a limit; the size in the header is a claim.
4. Unpack into a new folder and move the result when all of it is good.

## Mistakes agents make

1. `name.replaceAll("../", "")`. `....//` becomes `../`.
2. `basename(name)` as the whole answer. Two users with `report.pdf`
   overwrite each other.
3. A check with `existsSync` and then a write: use the flag `wx`, which fails
   when the file exists.
