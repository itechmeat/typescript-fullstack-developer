# Template: container image for a Bun server built with templates/bun/build.ts.
#
#   docker build -t app .
#   docker run --init -p 3000:3000 -e HOST=0.0.0.0 app
#
# - The image tag pins the Bun version of production. Keep it equal to .bun-version.
# - `bun ci` fails when bun.lock does not match package.json.
# - `--init` (or `init: true` in Compose) plus the SIGTERM handler of server.ts
#   make `docker stop` drain requests, up to the deadline in server.ts.
# - The built server reads its pages relative to the working directory, so the
#   last WORKDIR is the output folder.
#
# SUBJECT: in a monorepo, copy every workspace package.json before `bun ci`;
# copy .npmrc too when it configures a registry. Add runtime dependencies
# (externals, native addons) with `bun ci --production` in the release stage.
#
# Reading: references/bun/delivery.md, references/bun/fullstack.md

FROM oven/bun:1.5.0-slim AS base
WORKDIR /usr/src/app

FROM base AS build
COPY package.json bun.lock bunfig.toml ./
RUN bun ci
COPY . .
RUN bun run typecheck && bun run test
ENV NODE_ENV=production
# .env files are not in the context: declare every PUBLIC_ variable of the front
# end here (ARG PUBLIC_X) and pass it with --build-arg.
RUN bun build.ts

FROM base AS release
ENV NODE_ENV=production
COPY --from=build /usr/src/app/dist ./dist
WORKDIR /usr/src/app/dist
USER bun
EXPOSE 3000/tcp
CMD ["bun", "server.js"]
