FROM node:22-slim

WORKDIR /app

COPY package.json .npmrc ./
RUN npm install --omit=dev --no-audit --no-fund && rm -rf /tmp/npm-cache

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
