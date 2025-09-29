# Frontend image serving Argon-themed static UI
FROM node:20-alpine

ENV NODE_ENV=production

WORKDIR /usr/src/app

COPY frontend/package.json ./

RUN npm install --omit=dev

COPY frontend/public ./public
COPY frontend/server.js ./server.js

ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
