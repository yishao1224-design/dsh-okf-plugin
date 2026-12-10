# The team wiki MCP server (lib/wiki-mcp.js: one file, Node built-ins only).
# deploy.sh copies lib/wiki-mcp.js next to this file and builds it with
# `gcloud run deploy --source`.
FROM node:22-slim
WORKDIR /app
COPY wiki-mcp.js ./
ENV NODE_ENV=production \
    WIKI_DIR=/wiki \
    WIKI_REFRESH_SECONDS=30
USER node
EXPOSE 8080
CMD ["node", "wiki-mcp.js"]
