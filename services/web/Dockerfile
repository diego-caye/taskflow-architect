FROM node:26.15.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM deps AS test
COPY . .
CMD ["sh", "-c", "npm run lint && npm run typecheck && npm test"]

FROM deps AS build
COPY . .
RUN npm run build

FROM nginx:1.30.9-alpine AS runtime
COPY --from=nginx-config --chmod=0644 nginx.conf security-headers.conf /etc/nginx/
COPY --from=build /app/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080
