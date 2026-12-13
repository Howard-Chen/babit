# syntax=docker/dockerfile:1
# 歐巴助教的映像（雲端版的另一個容器，連 Claude 的 API）。不要直接 docker build，跟編譯站一起用腳本建：
#   bash cloud/up.sh（雲端主機上）或 bash cloud/build.sh（本機）→ babit-oba:<commit 前 7 碼>
# 建置環境是 repo 的根目錄（要拿 AGENTS.md）。只裝官方的 Anthropic SDK，版本照 package-lock.json
FROM node:24.14.0-bookworm-slim
WORKDIR /opt/oba
COPY cloud/oba/package.json cloud/oba/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
# relay.js：置物櫃轉送站（compose 的 ota-relay 用這個映像換啟動指令 node relay.js，只用 node 內建的東西）
COPY cloud/oba/server.js cloud/oba/state.js cloud/oba/switch.js cloud/oba/relay.js ./
COPY AGENTS.md ./AGENTS.md
# /data：開關、這堂課的花費、問答紀錄（compose 掛 volume oba-data）。先建好交給 node，volume 第一次掛上時照這個權限
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production OBA_GUIDE=/opt/oba/AGENTS.md OBA_PORT=8950 OBA_STATE=/data/state.json
# 不用 root 跑（node 映像內建的使用者）
USER node
EXPOSE 8950
CMD ["node", "server.js"]
