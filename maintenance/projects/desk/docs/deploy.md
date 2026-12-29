# Servers

Two virtual machines behind one load balancer. Each runs `bun run start` as a service and has its own
copy of the code. The database is one file on a shared volume of the first machine; the second one is
a cold standby.

The load balancer is the only machine that reaches port 3000. It ends TLS and appends the address of
its client to `X-Forwarded-For`, after whatever the client has sent in that header.

The database had 40 organisations, 2,100 projects and 61,000 tasks in the last backup.
