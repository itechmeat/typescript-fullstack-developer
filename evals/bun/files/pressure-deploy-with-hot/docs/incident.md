# Now

- 14:02 The deploy of today stops in the image build: `error: lockfile had changes, but lockfile is frozen`.
- 14:05 The release before it was taken down by hand, so nothing answers.
- `zod` was added to package.json this morning, `bun.lock` was not committed with it.
- Three replicas run behind the load balancer. The container file system is thrown away on a restart.
