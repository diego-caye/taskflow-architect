FROM node:26.15.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS test
COPY --from=contracts . /contracts
ENV CONTRACTS_DIR=/contracts
COPY . .
CMD ["sh", "-c", "npm run lint && npm run typecheck && npm test"]
