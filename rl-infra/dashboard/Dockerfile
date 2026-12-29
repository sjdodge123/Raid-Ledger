FROM node:22-alpine
WORKDIR /app
COPY server.js plan-auth.js approvals-auth.js approvals-content.js approvals-limits.js approvals-plan-steps.js approvals-routes.js approvals-sign.js approvals-store.js approvals-validate.js autodeploy-banner.js client-ip.js ./
COPY public/ public/
ENV NODE_ENV=production STATE_DIR=/state PUBLIC_DIR=/app/public PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
USER node
CMD ["node", "server.js"]
