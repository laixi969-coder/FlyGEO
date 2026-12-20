FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM dependencies AS product-build
COPY tsconfig.json next.config.mjs postcss.config.mjs ./
COPY public ./public
COPY src ./src
RUN npm run build:product

FROM dependencies AS admin-build
COPY tsconfig.json ./
COPY postcss.config.mjs ./
COPY src ./src
COPY apps/admin ./apps/admin
RUN npm run build:admin

FROM node:24-bookworm-slim AS product
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 FLYGEO_BUSINESS_DB=/data/business/workspace.sqlite FLYGEO_REPORT_DIR=/data/reports FLYGEO_REFERRAL_FILE=/data/referrals.json FLYGEO_BUSINESS_TZ=Asia/Shanghai
COPY --from=product-build --chown=node:node /app/.next/standalone ./
COPY --from=product-build --chown=node:node /app/.next/static ./.next/static
COPY --from=product-build --chown=node:node /app/public ./public
RUN mkdir -p /data && chown node:node /data
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node","server.js"]

FROM node:24-bookworm-slim AS admin
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3101 FLYGEO_BUSINESS_TZ=Asia/Shanghai
COPY --from=admin-build --chown=node:node /app/apps/admin/.next/standalone ./
COPY --from=admin-build --chown=node:node /app/apps/admin/.next/static ./apps/admin/.next/static
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3101) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node","apps/admin/server.js"]
