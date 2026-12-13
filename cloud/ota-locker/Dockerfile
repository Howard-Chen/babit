# 置物櫃的 Cloud Run 映像（node／記憶體版，入口 src/server.js）。沒有相依套件，不用 npm install
FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production
USER node
CMD ["node", "src/server.js"]
