FROM node:26.15.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Install scripts are not needed: argon2 ships prebuilt binaries.
RUN npm ci --ignore-scripts

FROM deps AS test
COPY --from=contracts . /contracts
ENV CONTRACTS_DIR=/contracts
COPY . .
CMD ["sh", "-c", "npm run lint && npm run typecheck && npm test && npm run test:integration"]

FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:26.15.1-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Explicit mode: a restrictive umask in the checkout must not make the files unreadable here.
COPY --chmod=0755 migrations ./migrations
# Only used on AWS, to verify the identity of RDS.
COPY --from=certs --chmod=0644 rds-global-bundle.pem /etc/ssl/certs/
USER node
EXPOSE 3000
# Without npm in between, so that SIGTERM reaches the process and it can shut down cleanly.
CMD ["node", "dist/main.js"]
