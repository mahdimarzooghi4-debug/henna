# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/web-marketplace/package.json ./apps/web-marketplace/package.json
COPY apps/mobile-consumer/package.json ./apps/mobile-consumer/package.json
COPY apps/mobile-seller/package.json ./apps/mobile-seller/package.json
RUN npm ci --workspace @hana/web-marketplace --include-workspace-root --no-audit --no-fund
COPY apps/web-marketplace/ ./apps/web-marketplace/
COPY packages/buyer-commerce/ ./packages/buyer-commerce/
COPY packages/seller-commerce/ ./packages/seller-commerce/
RUN npm run web:build

FROM node:22-bookworm-slim AS candidate
WORKDIR /workspace
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /workspace/ /workspace/
USER node
EXPOSE 3000
CMD ["npm", "run", "start", "--workspace", "@hana/web-marketplace", "--", "--hostname", "0.0.0.0", "--port", "3000"]
